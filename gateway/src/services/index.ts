import fs from 'node:fs/promises';
import path from 'node:path';
import type {AssistContext, AssistResponse, ServiceState} from '@threed/contracts';
import type {GatewayConfig} from '../config';
import {createCubeGlb} from '../util/glb';
import {readJson} from '../util/fsx';
import {AR_MAX_TEXTURE, sipsResizer, shrinkGlbTexturesFile} from '../util/glbTextures';
import {paintGlbFileFromPhoto, paintGlbFileFromPhotos} from '../util/glbVertexColors';
import {cleanupGlbFile} from '../util/meshCleanup';
import {FAMILY_LABEL} from './checkpoints';
import {ComfyClient, comfyDownMessage, MV_VIEWS, prepareWorkflow, type ApiWorkflow, type MvView} from './comfy';
import {objToGlb} from './convert';
import {ObjectCaptureRunner} from './objectCapture';
import {normaliseAssist} from './assistPrompt';
import {OllamaClient} from './ollama';

export type Progress = (fraction: number, stage: string) => void;

/** Steps for step-distilled (turbo) Hunyuan3D models: upstream uses 5; a few more costs little. */
const TURBO_STEPS = 8;

/** Failures a second try at high sensitivity can fix (not cancels, crashes for lack of disk, or a missing tool). */
export function isRetryableCaptureError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return !/cancel|killed|GB free|Cannot start|not configured|produced no OBJ/i.test(msg);
}

/** The three local AI/vision engines behind one interface each (real or mock). */
export interface Engines {
  assistant: {
    model: string;
    state(): Promise<ServiceState>;
    describe(imageBase64: string, context: AssistContext): Promise<AssistResponse>;
    unload(): Promise<void>;
  };
  imageTo3d: {
    state(): Promise<ServiceState>;
    generate(photo: string, workDir: string, onProgress: Progress, signal: AbortSignal): Promise<{glb: string}>;
    /** Four photos in Hunyuan3D-2mv's views (camera on that side of the object). */
    generateMultiView(views: Record<MvView, string>, workDir: string, onProgress: Progress, signal: AbortSignal): Promise<{glb: string}>;
    free(): Promise<void>;
  };
  photogrammetry: {
    state(): Promise<ServiceState>;
    reconstruct(photosDir: string, workDir: string, onProgress: Progress, signal: AbortSignal): Promise<{glb: string; arGlb?: string; usdz?: string}>;
  };
}

export function createRealEngines(cfg: GatewayConfig): Engines {
  const ollama = new OllamaClient(cfg.ollama);
  const comfy = new ComfyClient(cfg.comfy);
  const capture = new ObjectCaptureRunner(cfg.objectCapture);

  /** Hunyuan3D in ComfyUI from one photo or four (front/left/back/right), then clean-up and colouring on the Mac. */
  async function runHunyuan(
    input: {kind: 'single'; photo: string} | {kind: 'multi'; views: Record<MvView, string>},
    workDir: string,
    onProgress: Progress,
    signal: AbortSignal,
  ): Promise<{glb: string}> {
    const multi = input.kind === 'multi';
    const name = multi ? cfg.comfy.mvWorkflow : cfg.comfy.workflow;
    const file = path.join(cfg.workflowsDir, name);
    const template = await readJson<ApiWorkflow | null>(file, null);
    if (!template) throw new Error(`ComfyUI workflow file not found: ${file}. Restore gateway/workflows/ or set ${multi ? 'COMFYUI_MV_WORKFLOW' : 'COMFYUI_WORKFLOW'}.`);
    onProgress(0.01, 'Checking ComfyUI');
    if (!(await comfy.locate())) throw new Error(comfyDownMessage(cfg.comfy));
    const {workflow: checked, checkpoint, notes} = await comfy.preflight(template, {
      explicitCheckpoint: multi ? cfg.comfy.mvCheckpoint : cfg.comfy.checkpoint,
      preferSmall: cfg.comfy.preferMini ?? undefined,
      multiView: multi,
    });
    for (const note of notes) console.log(`[comfyui] ${note}`);
    if (signal.aborted) throw new Error('Cancelled');
    const label = checkpoint ? ` · ${FAMILY_LABEL[checkpoint.family]}${multi ? ' multi-view' : ''}` : '';
    onProgress(0.02, multi ? `Uploading 4 photos${label}` : `Uploading photo${label}`);
    let imageName = '';
    let images: Partial<Record<MvView, string>> | undefined;
    if (input.kind === 'multi') {
      images = {};
      for (const view of MV_VIEWS) images[view] = await comfy.uploadImage(input.views[view]);
    } else {
      imageName = await comfy.uploadImage(input.photo);
    }
    // Step-distilled ("turbo") models are made for a handful of steps; more only costs time.
    const turbo = !!checkpoint && /turbo/i.test(checkpoint.name);
    const {workflow, outputNodeId} = prepareWorkflow(checked, {
      imageName,
      images,
      seed: Math.floor(Math.random() * 2 ** 31),
      filenamePrefix: `threed/${path.basename(workDir)}`,
      latents: checkpoint?.latents,
      octreeResolution: cfg.comfy.octreeResolution,
      steps: turbo ? Math.min(cfg.comfy.steps ?? TURBO_STEPS, TURBO_STEPS) : cfg.comfy.steps,
      // Guidance-distilled weights have CFG baked in: cfg 1 is right and twice as fast.
      cfg: cfg.comfy.cfg ?? (checkpoint?.guidanceDistilled ? 1 : null),
    });
    const files = await comfy.run(workflow, outputNodeId, onProgress, signal, multi ? cfg.comfy.mvTimeoutMs : cfg.comfy.timeoutMs);
    const glb = path.join(workDir, 'model.glb');
    await comfy.download(files[0]!, glb);
    // Hunyuan3D's raw mesh is dense, faceted and may carry floating bits: clean it first.
    onProgress(0.97, 'Cleaning up the mesh');
    const report = await cleanupGlbFile(glb, {targetTriangles: cfg.quality.meshTriangles});
    if (report) console.log(`[mesh] ${report.trianglesBefore} → ${report.trianglesAfter} triangles, ${report.floatersRemoved} floating triangles removed, ${report.holesFilled} holes filled`);
    // Hunyuan3D makes shape only (flat grey): colour it from the photos.
    onProgress(0.98, multi ? 'Colouring from 4 photos' : 'Colouring from photo');
    if (input.kind === 'multi') {
      // Hunyuan3D-2mv's "left" photo is taken from the object's left: 90° round to the right from the front.
      await paintGlbFileFromPhotos(glb, MV_VIEWS.map((view, i) => ({path: input.views[view], yaw: i * 90})));
    } else {
      await paintGlbFileFromPhoto(glb, input.photo);
    }
    return {glb};
  }

  return {
    assistant: {
      model: cfg.ollama.model,
      state: async () => ((await ollama.isUp()) ? 'up' : 'down'),
      describe: (b64, ctx) => ollama.describe(b64, ctx),
      unload: () => ollama.unload(),
    },
    imageTo3d: {
      state: async () => ((await comfy.isUp()) ? 'up' : 'down'),
      generate: (photo, workDir, onProgress, signal) => runHunyuan({kind: 'single', photo}, workDir, onProgress, signal),
      generateMultiView: (views, workDir, onProgress, signal) => runHunyuan({kind: 'multi', views}, workDir, onProgress, signal),
      free: () => comfy.free(),
    },
    photogrammetry: {
      state: async () => (capture.available() ? 'up' : 'disabled'),
      async reconstruct(photosDir, workDir, onProgress, signal) {
        let result;
        try {
          result = await capture.run(photosDir, workDir, onProgress, signal);
        } catch (e) {
          // Plain, low-texture objects often fail to align at normal sensitivity: retry once at high.
          if (signal.aborted || !isRetryableCaptureError(e)) throw e;
          console.warn(`[object-capture] ${(e as Error).message} — retrying with high sensitivity`);
          onProgress(0.05, 'Retrying with high sensitivity for plain surfaces');
          result = await capture.run(photosDir, workDir, onProgress, signal, undefined, {highSensitivity: true});
        }
        const glb = path.join(workDir, 'model.glb');
        if (!result.obj) throw new Error('Object Capture produced no OBJ to convert');
        onProgress(0.97, 'Converting to GLB');
        await objToGlb(result.obj, glb);
        // The viewer keeps up to textureMax (4K on 16 GB+ Macs, as JPEG). Android Scene
        // Viewer shows big textures grey, so AR gets its own ≤ 2048 px copy when needed.
        const textureMax = cfg.objectCapture.textureMax;
        await shrinkGlbTexturesFile(glb, sipsResizer, textureMax);
        if (textureMax <= AR_MAX_TEXTURE) return {glb, usdz: result.usdz};
        const arGlb = path.join(workDir, 'model-ar.glb');
        await fs.copyFile(glb, arGlb);
        const shrunk = await shrinkGlbTexturesFile(arGlb, sipsResizer, AR_MAX_TEXTURE);
        return {glb, usdz: result.usdz, ...(shrunk ? {arGlb} : {})};
      },
    },
  };
}

/** Fake engines: realistic timing/progress, real GLB output, zero GPU. */
export function createMockEngines({stepMs = 150}: {stepMs?: number} = {}): Engines {
  const steps = async (onProgress: Progress, signal: AbortSignal, stages: string[]) => {
    for (let i = 0; i < stages.length; i++) {
      if (signal.aborted) throw new Error('Cancelled');
      onProgress((i + 1) / (stages.length + 1), stages[i]!);
      await new Promise(r => setTimeout(r, stepMs));
    }
  };
  const writeCube = async (workDir: string) => {
    const glb = path.join(workDir, 'model.glb');
    await fs.writeFile(glb, createCubeGlb());
    return glb;
  };
  return {
    assistant: {
      model: 'mock-vision',
      state: async () => 'up',
      // Mode-specific canned answers, run through the same validation as real ones.
      describe: async (_b64, ctx) => ({
        ...normaliseAssist(
          JSON.stringify(
            ctx.mode === 'single-image'
              ? {
                  objectName: 'ceramic mug',
                  tags: ['mug', 'ceramic', 'kitchen'],
                  viewAngle: 'three-quarter',
                  issues: ['reflective'],
                  suitability: 'good',
                  tips: ['Turn the mug so the handle points to the right', 'Use soft light to calm the glossy glaze'],
                  reason: 'One solid object seen from a three-quarter angle',
                }
              : {
                  objectName: 'ceramic mug',
                  tags: ['mug', 'ceramic', 'kitchen'],
                  issues: ['reflective', 'plain-surface'],
                  suitability: 'fair',
                  tips: ['Lay a patterned cloth under the mug', 'Avoid the glaze reflecting windows', 'Crouch on ring 3 so the base edge is visible'],
                  reason: 'Matte texture helps, the glossy glaze may leave holes',
                },
          ),
          ctx,
        ),
        model: 'mock-vision',
      }),
      unload: async () => {},
    },
    imageTo3d: {
      state: async () => 'up',
      async generate(_photo, workDir, onProgress, signal) {
        await steps(onProgress, signal, ['Encoding image', 'Sampling shape', 'Decoding voxels', 'Meshing']);
        return {glb: await writeCube(workDir)};
      },
      async generateMultiView(_views, workDir, onProgress, signal) {
        await steps(onProgress, signal, ['Encoding 4 views', 'Sampling shape', 'Decoding voxels', 'Meshing']);
        return {glb: await writeCube(workDir)};
      },
      free: async () => {},
    },
    photogrammetry: {
      state: async () => 'up',
      async reconstruct(_dir, workDir, onProgress, signal) {
        await steps(onProgress, signal, ['Detecting features', 'Matching', 'Reconstructing', 'Meshing', 'Texturing']);
        return {glb: await writeCube(workDir)};
      },
    },
  };
}
