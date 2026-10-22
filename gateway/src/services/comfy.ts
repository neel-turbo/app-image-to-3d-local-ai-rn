import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import {FAMILY_LABEL, profileCheckpoint, type CheckpointProfile} from './checkpoints';
import type {Fetch} from './ollama';

/** ComfyUI "API format" workflow: node id -> {class_type, inputs, _meta?} */
export type ApiWorkflow = Record<string, {class_type: string; inputs: Record<string, unknown>; _meta?: {title?: string}}>;

/** The four views of a multi-view build, in Hunyuan3D-2mv's names (camera on that side of the object). */
export const MV_VIEWS = ['front', 'left', 'back', 'right'] as const;
export type MvView = (typeof MV_VIEWS)[number];

export interface PrepareOptions {
  /** Single-view: the uploaded image. Multi-view: unused (see `images`). */
  imageName: string;
  /** Multi-view: uploaded image per view, filled into LoadImage nodes titled THREED_INPUT_FRONT/LEFT/BACK/RIGHT. */
  images?: Partial<Record<MvView, string>>;
  seed: number;
  filenamePrefix: string;
  checkpoint?: string | null;
  /** Latent tokens for EmptyLatentHunyuan3Dv2 (512 mini, 3072 v2, 4096 v2.1 — from the checkpoint). */
  latents?: number | null;
  /** Memory/quality knobs (COMFYUI_OCTREE / COMFYUI_STEPS / COMFYUI_CFG). */
  octreeResolution?: number | null;
  steps?: number | null;
  cfg?: number | null;
}

/**
 * Patches a workflow exported from ComfyUI ("Save (API Format)") so any
 * image->3D graph works: we look nodes up by class_type (or by a `_meta.title`
 * of THREED_INPUT / THREED_OUTPUT if you prefer explicit markers).
 */
export function prepareWorkflow(template: ApiWorkflow, opts: PrepareOptions): {workflow: ApiWorkflow; outputNodeId: string} {
  const workflow: ApiWorkflow = JSON.parse(JSON.stringify(template));
  const entries = Object.entries(workflow);
  const byTitle = (title: string) => entries.find(([, n]) => n._meta?.title === title);
  const byClass = (cls: string) => entries.filter(([, n]) => n.class_type === cls);

  if (opts.images) {
    for (const view of MV_VIEWS) {
      const node = byTitle(`THREED_INPUT_${view.toUpperCase()}`);
      if (!node) throw new Error(`Multi-view workflow has no LoadImage node titled THREED_INPUT_${view.toUpperCase()}`);
      const image = opts.images[view];
      if (!image) throw new Error(`Missing the ${view} photo for the multi-view build`);
      node[1].inputs.image = image;
    }
  } else {
    const input = byTitle('THREED_INPUT') ?? byClass('LoadImage')[0];
    if (!input) throw new Error('Workflow has no LoadImage node');
    input[1].inputs.image = opts.imageName;
  }

  const output = byTitle('THREED_OUTPUT') ?? byClass('SaveGLB')[0];
  if (!output) throw new Error('Workflow has no SaveGLB node');
  output[1].inputs.filename_prefix = opts.filenamePrefix;

  for (const [, node] of byClass('KSampler')) {
    node.inputs.seed = opts.seed;
    if (opts.steps) node.inputs.steps = opts.steps;
    if (opts.cfg) node.inputs.cfg = opts.cfg;
  }
  if (opts.latents) for (const [, node] of byClass('EmptyLatentHunyuan3Dv2')) node.inputs.resolution = opts.latents;
  if (opts.octreeResolution) for (const [, node] of byClass('VAEDecodeHunyuan3D')) node.inputs.octree_resolution = opts.octreeResolution;
  if (opts.checkpoint) for (const [, node] of byClass('ImageOnlyCheckpointLoader')) node.inputs.ckpt_name = opts.checkpoint;

  return {workflow, outputNodeId: output[0]};
}

export interface ComfyOutputFile {
  filename: string;
  subfolder: string;
  type: string;
}

export type WebSocketFactory = (url: string) => Pick<WebSocket, 'on' | 'close'>;

const HUNYUAN = /hunyuan[-_ ]?3d|hy3d/i;
const MULTI_VIEW = /(^|[-_ ./])mv([-_ ./]|$)/i;
const V2_1 = /v?2[._]1/i;
/** tencent's Hugging Face downloads are all called model.fp16.safetensors (one per subfolder). */
const TENCENT_DOWNLOAD = /(^|\/)model(\.fp16)?\.(safetensors|ckpt)$/i;

/**
 * Orders the checkpoints ComfyUI lists by how well they fit our single-view
 * Hunyuan3D-2 workflow, best first. Multi-view (mv) models need four views and
 * a different conditioning node, and 2D models (SD 1.5, SDXL, Flux…) can't make
 * meshes, so neither is offered. A file still called model.fp16.safetensors is
 * almost always a tencent Hunyuan3D download that wasn't renamed, so it's used
 * after the clearly named ones. Mini is preferred on Macs with <= 16 GB.
 */
export function rankHunyuanCheckpoints(available: string[], preferSmall: boolean): string[] {
  const score = (n: string) =>
    (HUNYUAN.test(n) ? 0 : 10) + // named Hunyuan3D first, then plain tencent downloads
    (V2_1.test(n) ? 5 : 0) + // 2.1 is 7.4 GB: last resort
    (/mini/i.test(n) === preferSmall ? 0 : 2) +
    (/turbo|fast/i.test(n) ? 1 : 0); // distilled: tuned for ~5 steps, not our 20
  return available
    .filter(n => (HUNYUAN.test(n) || TENCENT_DOWNLOAD.test(n)) && !MULTI_VIEW.test(n))
    .sort((a, b) => score(a) - score(b) || a.localeCompare(b));
}

/**
 * Multi-view checkpoints, best first. Turbo (step-distilled, ~5–10 steps) is far
 * quicker for the same memory, so it leads on <= 16 GB Macs; the full mv model on bigger ones.
 */
export function rankMultiViewCheckpoints(available: string[], preferSmall: boolean): string[] {
  const score = (n: string) => (HUNYUAN.test(n) ? 0 : 10) + (/turbo/i.test(n) === preferSmall ? 0 : 1);
  return available.filter(n => MULTI_VIEW.test(n)).sort((a, b) => score(a) - score(b) || a.localeCompare(b));
}

const MV_MODEL_URL = 'https://huggingface.co/Comfy-Org/hunyuan3D_2.0_repackaged/blob/main/split_files/hunyuan3d-dit-v2-mv-turbo_fp16.safetensors';
export const MV_MODEL_HELP =
  `Download the Hunyuan3D-2 multi-view model (${MV_MODEL_URL}, 4.9 GB) into ComfyUI/models/checkpoints, keep its name, ` +
  'restart ComfyUI and build again. It needs about 7 GB of memory: on an 8 GB Mac close every other app first.';

const MODEL_URL = 'https://huggingface.co/tencent/Hunyuan3D-2mini/blob/main/hunyuan3d-dit-v2-mini/model.fp16.safetensors';
const MODEL_HELP =
  `Download the Hunyuan3D-2 mini model (${MODEL_URL}) into ComfyUI/models/checkpoints and rename it to ` +
  'hunyuan3d-dit-v2-mini_fp16.safetensors (16 GB+ Macs can use the full hunyuan3d-dit-v2_fp16.safetensors from ' +
  'huggingface.co/Comfy-Org/hunyuan3D_2.0_repackaged instead), then build again.';

const list = (names: string[]) => (names.length ? names.join(', ') : 'nothing');

/** Combo input options: [[...options]] (classic nodes) or ['COMBO', {options}] (V3 nodes). */
function comboOptions(spec: unknown[] | undefined): string[] {
  if (!spec) return [];
  if (Array.isArray(spec[0])) return spec[0] as string[];
  const opts = (spec[1] as {options?: unknown} | undefined)?.options;
  return Array.isArray(opts) ? (opts as string[]) : [];
}

type NodeErrors = Record<string, {class_type?: string; errors?: Array<{type?: string; message?: string; details?: string}>}>;

/** Turns ComfyUI's /prompt validation JSON into one readable sentence (+ the fix). */
export function describeComfyRejection(body: {error?: {message?: string; type?: string} | string; node_errors?: NodeErrors}): string {
  const nodes = Object.values(body.node_errors ?? {});
  const problems = nodes.flatMap(n => (n.errors ?? []).map(e => `${n.class_type ?? 'node'}: ${e.details || e.message || e.type}`));
  const top = typeof body.error === 'string' ? body.error : body.error?.message;
  let text = `ComfyUI rejected the workflow — ${problems.length ? problems.join('; ') : (top ?? 'unknown error')}`;
  if (problems.some(p => p.includes('ckpt_name'))) text += `. ${MODEL_HELP}`;
  else if (nodes.some(n => n.class_type === 'LoadImage')) text += '. ComfyUI could not open the uploaded photo — check that ComfyUI/input is writable and build again.';
  else if (top && /does not exist|not found/i.test(top)) text += '. Update ComfyUI to get the Hunyuan3D nodes.';
  return text;
}

/** Adds the likely fix to a ComfyUI execution error. */
export function explainComfyFailure(nodeType: string, message: string): string {
  const base = `ComfyUI error in ${nodeType}: ${message}`;
  if (/out of memory|OutOfMemory|MPSNDArray|Invalid buffer size/i.test(message)) {
    return (
      `${base} — your Mac ran out of memory. Close other apps (browsers, Xcode, simulators) and build again. ` +
      'If it still fails, lower the detail: start the gateway with COMFYUI_OCTREE=192 (or 128), or use the mini model.'
    );
  }
  if (/clip.?vision|clip_vision|NoneType.*encode_image/i.test(message)) {
    return `${base} — the checkpoint isn't an image-to-3D model. ${MODEL_HELP}`;
  }
  return base;
}

/** What to say when no ComfyUI answers on the configured URL(s). */
export function comfyDownMessage(cfg: {url: string; urls?: string[]}): string {
  const where = [cfg.url, ...(cfg.urls ?? [])].join(' or ');
  return (
    `ComfyUI isn't running (tried ${where}). Start ComfyUI on this Mac — Desktop app, or: python main.py --listen 127.0.0.1 --port 8188 — ` +
    "then build again. Running it elsewhere? Set COMFYUI_URL."
  );
}

/** Turns low-level network errors into what the user should do. */
export function explainComfyConnection(err: unknown, url: string): Error {
  const e = err as {message?: string; code?: string; cause?: {code?: string}};
  const code = e?.code ?? e?.cause?.code;
  if (e?.message === 'fetch failed' || code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'UND_ERR_SOCKET' || /ECONNREFUSED|socket hang up/.test(e?.message ?? '')) {
    return new Error(
      `Lost the connection to ComfyUI at ${url}. If ComfyUI's window shows a crash, it most likely ran out of memory — ` +
        'close other apps, then restart ComfyUI and build again (or set COMFYUI_OCTREE=192).',
    );
  }
  return err instanceof Error ? err : new Error(String(err));
}

/** Minimal ComfyUI HTTP + WebSocket client (local server: :8188, or :8000 for ComfyUI Desktop). */
export class ComfyClient {
  private base: string;

  constructor(
    private readonly cfg: {url: string; urls?: string[]; timeoutMs: number},
    private readonly fetchImpl: Fetch = fetch,
    private readonly createSocket: WebSocketFactory = url => new WebSocket(url),
  ) {
    this.base = cfg.url;
  }

  /** The URL in use (after locate()). */
  get url(): string {
    return this.base;
  }

  /**
   * Finds a running ComfyUI: the configured URL first, then the other usual
   * local ports (ComfyUI Desktop listens on 8000, a git install on 8188).
   */
  async locate(): Promise<string | null> {
    const candidates = [...new Set([this.base, this.cfg.url, ...(this.cfg.urls ?? [])])];
    for (const url of candidates) {
      try {
        if ((await this.fetchImpl(`${url}/system_stats`, {signal: AbortSignal.timeout(1500)})).ok) {
          this.base = url;
          return url;
        }
      } catch {
        // try the next one
      }
    }
    return null;
  }

  async isUp(): Promise<boolean> {
    return (await this.locate()) != null;
  }

  /** /object_info/<class> (V1 shape), or null when the node isn't installed. */
  async objectInfo(nodeClass: string): Promise<{input?: {required?: Record<string, unknown[]>}} | null> {
    const res = await this.fetchImpl(`${this.base}/object_info/${encodeURIComponent(nodeClass)}`, {signal: AbortSignal.timeout(5000)}).catch(err => {
      throw explainComfyConnection(err, this.base);
    });
    if (!res.ok) return null;
    const body = (await res.json()) as Record<string, {input?: {required?: Record<string, unknown[]>}}>;
    return body[nodeClass] ?? null;
  }

  /** The checkpoint names ComfyUI offers to ImageOnlyCheckpointLoader. */
  async checkpoints(): Promise<string[] | null> {
    const info = await this.objectInfo('ImageOnlyCheckpointLoader');
    return info ? comboOptions(info.input?.required?.ckpt_name) : null;
  }

  /** ComfyUI's model folders on disk (GET /internal/folder_paths), e.g. checkpoints -> [~/Documents/ComfyUI/models/checkpoints]. */
  async folderPaths(kind = 'checkpoints'): Promise<string[]> {
    try {
      const res = await this.fetchImpl(`${this.base}/internal/folder_paths`, {signal: AbortSignal.timeout(3000)});
      if (!res.ok) return [];
      const dirs = ((await res.json()) as Record<string, unknown>)[kind];
      return Array.isArray(dirs) ? dirs.filter((d): d is string => typeof d === 'string') : [];
    } catch {
      return [];
    }
  }

  /**
   * Checks the workflow against this ComfyUI before anything is uploaded or
   * queued: every node type must exist and a Hunyuan3D shape model must be
   * installed. Each candidate checkpoint is identified from its safetensors
   * header (so an unrenamed model.fp16.safetensors works, and a 2D model such
   * as SD 1.5 is never picked):
   *  - COMFYUI_CHECKPOINT (explicit) must exist and be a Hunyuan3D model.
   *  - Otherwise the workflow's checkpoint if installed, else the best installed
   *    one: mini on Macs with <= 16 GB, the full model above that.
   * Throws an error that says how to fix the setup.
   */
  async preflight(
    template: ApiWorkflow,
    {
      explicitCheckpoint = null,
      preferSmall = os.totalmem() <= 16 * 2 ** 30,
      multiView = false,
    }: {explicitCheckpoint?: string | null; preferSmall?: boolean; multiView?: boolean} = {},
  ): Promise<{workflow: ApiWorkflow; checkpoint: CheckpointProfile | null; notes: string[]}> {
    const workflow: ApiWorkflow = JSON.parse(JSON.stringify(template));
    const classes = [...new Set(Object.values(workflow).map(n => n.class_type))];
    const infos = new Map(await Promise.all(classes.map(async c => [c, await this.objectInfo(c)] as const)));
    const missing = classes.filter(c => !infos.get(c)).sort();
    if (missing.length) {
      throw new Error(
        `Your ComfyUI is too old or incomplete: it has no ${missing.join(', ')} node${missing.length > 1 ? 's' : ''}. ` +
          'Update ComfyUI (Desktop app: restart it and accept the update; git install: git pull && pip install -r requirements.txt), restart it and build again.',
      );
    }
    const loaders = Object.values(workflow).filter(n => n.class_type === 'ImageOnlyCheckpointLoader');
    if (!loaders.length) return {workflow, checkpoint: null, notes: []};

    const notes: string[] = [];
    const available = comboOptions(infos.get('ImageOnlyCheckpointLoader')?.input?.required?.ckpt_name);
    const dirs = await this.folderPaths('checkpoints');
    const isShapeModel = (p: CheckpointProfile) => p.family.startsWith('hunyuan3d');
    let chosen: CheckpointProfile | undefined;

    if (explicitCheckpoint) {
      if (!available.includes(explicitCheckpoint)) {
        throw new Error(
          `COMFYUI_CHECKPOINT=${explicitCheckpoint} isn't in ComfyUI's checkpoints folder (it has: ${list(available)}). ` +
            'Fix the name, or unset COMFYUI_CHECKPOINT so the gateway picks one.',
        );
      }
      chosen = await profileCheckpoint(explicitCheckpoint, dirs);
      if (chosen.family === 'not-3d') {
        throw new Error(`COMFYUI_CHECKPOINT=${explicitCheckpoint} is a 2D image model, not Hunyuan3D. ${MODEL_HELP}`);
      }
    } else if (multiView) {
      // Multi-view models are only recognised by name (-mv): their weights look like full v2.
      const ranked = rankMultiViewCheckpoints(available, preferSmall);
      if (!ranked.length) throw new Error(`No Hunyuan3D multi-view model in ComfyUI's checkpoints folder (it has: ${list(available)}). ${MV_MODEL_HELP}`);
      const profile = await profileCheckpoint(ranked[0]!, dirs);
      if (profile.family === 'not-3d') throw new Error(`${ranked[0]} is not a Hunyuan3D model. ${MV_MODEL_HELP}`);
      // Header says v2 (or unknown): multi-view always uses v2's 3072 latents.
      chosen = {...profile, family: 'hunyuan3d-2', latents: 3072, guidanceDistilled: profile.guidanceDistilled || /turbo|fast/i.test(profile.name)};
      notes.push(`multi-view model: ${chosen.name}`);
    } else {
      const wanted = String(loaders[0]!.inputs.ckpt_name ?? '');
      const byName = rankHunyuanCheckpoints(available, preferSmall);
      // With the folder readable, also look inside files with any other name.
      const others = dirs.length ? available.filter(n => n.endsWith('.safetensors') && !byName.includes(n) && !MULTI_VIEW.test(n)) : [];
      const profiles = await Promise.all([...new Set([...byName, ...others])].map(n => profileCheckpoint(n, dirs)));
      const usable = profiles.filter(p => isShapeModel(p) && (p.source === 'header' || byName.includes(p.name)));
      const pref = (p: CheckpointProfile) =>
        (p.family === 'hunyuan3d-2.1' ? 4 : (p.family === 'hunyuan3d-2-mini') === preferSmall ? 0 : 2) +
        (p.guidanceDistilled || /turbo/i.test(p.name) ? 1 : 0) +
        (byName.includes(p.name) ? byName.indexOf(p.name) / 1000 : 0.9);
      chosen = usable.find(p => p.name === wanted) ?? usable.sort((a, b) => pref(a) - pref(b))[0];
      if (!chosen) {
        const described = available.map(n => {
          const p = profiles.find(x => x.name === n);
          return p?.source === 'header' ? `${n} (${FAMILY_LABEL[p.family]})` : n;
        });
        throw new Error(`No Hunyuan3D model in ComfyUI's checkpoints folder (it has: ${list(described)}). ${MODEL_HELP}`);
      }
      if (chosen.name !== wanted) notes.push(`using ${chosen.name} (${FAMILY_LABEL[chosen.family]}${chosen.source === 'name' ? ', guessed from the name' : ''})`);
      if (/(^|\/)model(\.fp16)?\.safetensors$/.test(chosen.name)) {
        const suggested = {'hunyuan3d-2-mini': 'hunyuan3d-dit-v2-mini', 'hunyuan3d-2.1': 'hunyuan3d-dit-v2-1'}[chosen.family as string] ?? 'hunyuan3d-dit-v2';
        notes.push(`tip: rename ${chosen.name} to ${suggested}${chosen.guidanceDistilled ? '-fast' : ''}_fp16.safetensors so it's clear which model it is`);
      }
    }
    for (const node of loaders) node.inputs.ckpt_name = chosen.name;
    return {workflow, checkpoint: chosen, notes};
  }

  async uploadImage(file: string): Promise<string> {
    const form = new FormData();
    form.append('image', new Blob([await fs.readFile(file)], {type: 'image/jpeg'}), `threed_${randomUUID().slice(0, 8)}${path.extname(file) || '.jpg'}`);
    form.append('overwrite', 'true');
    const res = await this.fetchImpl(`${this.base}/upload/image`, {method: 'POST', body: form}).catch(err => {
      throw explainComfyConnection(err, this.base);
    });
    if (!res.ok) throw new Error(`ComfyUI didn't accept the photo upload (HTTP ${res.status})`);
    const body = (await res.json()) as {name: string; subfolder?: string};
    return body.subfolder ? `${body.subfolder}/${body.name}` : body.name;
  }

  /**
   * Queues the prompt and resolves with the output files of `outputNodeId`.
   * Progress comes from ComfyUI's websocket (`progress`, `executing`).
   */
  async run(
    workflow: ApiWorkflow,
    outputNodeId: string,
    onProgress: (fraction: number, stage: string) => void,
    signal?: AbortSignal,
    timeoutMs = this.cfg.timeoutMs,
  ): Promise<ComfyOutputFile[]> {
    const clientId = randomUUID();
    const wsUrl = `${this.base.replace(/^http/, 'ws')}/ws?clientId=${clientId}`;
    const socket = this.createSocket(wsUrl);
    const nodeCount = Object.keys(workflow).length;
    const executed = new Set<string>();

    try {
      const opened = new Promise<void>((resolve, reject) => {
        socket.on('open', () => resolve());
        socket.on('error', err => reject(err));
      });
      await opened;

      const res = await this.fetchImpl(`${this.base}/prompt`, {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({prompt: workflow, client_id: clientId}),
      });
      const queued = (await res.json().catch(() => ({}))) as {prompt_id?: string; error?: {message?: string}; node_errors?: NodeErrors};
      if (!res.ok || !queued.prompt_id) {
        throw new Error(queued.error || queued.node_errors ? describeComfyRejection(queued) : `ComfyUI rejected the workflow (HTTP ${res.status})`);
      }
      const promptId = queued.prompt_id;

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () =>
            reject(
              new Error(
                `ComfyUI took longer than ${Math.round(timeoutMs / 60000)} minutes. It may still finish in ComfyUI; ` +
                  'next time close other apps first (on an 8 GB Mac a 4-photo build takes about 35 minutes) or raise COMFYUI_TIMEOUT_MS / COMFYUI_MV_TIMEOUT_MS.',
              ),
            ),
          timeoutMs,
        );
        const finish = (fn: () => void) => {
          clearTimeout(timer);
          fn();
        };
        signal?.addEventListener('abort', () => {
          void this.fetchImpl(`${this.base}/interrupt`, {method: 'POST'}).catch(() => {});
          finish(() => reject(new Error('Cancelled')));
        });
        // ComfyUI crashing mid-run (often out of memory) closes the socket without an error event.
        socket.on('close', () => finish(() => reject(explainComfyConnection(Object.assign(new Error('socket hang up'), {code: 'ECONNRESET'}), this.base))));
        socket.on('message', (raw: unknown) => {
          let msg: {type?: string; data?: any};
          try {
            msg = JSON.parse(String(raw));
          } catch {
            return; // binary preview frames
          }
          const data = msg.data ?? {};
          if (data.prompt_id && data.prompt_id !== promptId) return;
          switch (msg.type) {
            case 'executing':
              if (data.node === null) return finish(resolve);
              executed.add(String(data.node));
              onProgress(Math.min(0.95, executed.size / nodeCount), `Running ${workflow[data.node]?.class_type ?? 'node'}`);
              break;
            case 'progress':
              if (Number.isFinite(data.value) && Number.isFinite(data.max) && data.max > 0) onProgress(Math.min(0.95, (executed.size - 1 + data.value / data.max) / nodeCount), `Sampling ${data.value}/${data.max}`);
              break;
            case 'execution_success':
              return finish(resolve);
            case 'execution_error':
              return finish(() => reject(new Error(explainComfyFailure(data.node_type ?? 'node', data.exception_message ?? 'unknown'))));
            case 'execution_interrupted':
              return finish(() => reject(new Error('ComfyUI run was interrupted')));
          }
        });
      });

      const history = (await (await this.fetchImpl(`${this.base}/history/${promptId}`)).json()) as Record<string, {outputs?: Record<string, any>}>;
      const outputs = history[promptId]?.outputs?.[outputNodeId];
      const files = (outputs?.['3d'] ?? outputs?.gltf ?? outputs?.mesh ?? []) as ComfyOutputFile[];
      if (!files.length) {
        throw new Error(
          'ComfyUI finished but the mesh was empty. Use a photo where the object fills most of the frame on a plain background ' +
            '(the app sends the cut-out), or lower VoxelToMesh threshold in the workflow.',
        );
      }
      return files;
    } catch (err) {
      throw explainComfyConnection(err, this.base);
    } finally {
      socket.close();
    }
  }

  async download(file: ComfyOutputFile, dest: string): Promise<void> {
    const q = new URLSearchParams({filename: file.filename, subfolder: file.subfolder ?? '', type: file.type ?? 'output'});
    const res = await this.fetchImpl(`${this.base}/view?${q}`).catch(err => {
      throw explainComfyConnection(err, this.base);
    });
    if (!res.ok) throw new Error(`Couldn't download the 3D file from ComfyUI (HTTP ${res.status})`);
    await fs.writeFile(dest, Buffer.from(await res.arrayBuffer()));
  }

  /** Ask ComfyUI to unload models and free (V)RAM after a job. */
  async free(): Promise<void> {
    await this.fetchImpl(`${this.base}/free`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({unload_models: true, free_memory: true}),
    }).catch(() => undefined);
  }
}
