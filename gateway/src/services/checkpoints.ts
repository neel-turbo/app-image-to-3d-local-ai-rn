import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Which Hunyuan3D shape model a checkpoint file holds, worked out from the
 * tensor names in its safetensors header (the same signals ComfyUI's
 * model_detection.py uses), so a file still called `model.fp16.safetensors`
 * gets the right settings. The gateway and ComfyUI run on the same Mac, so we
 * can read the header straight from ComfyUI's checkpoints folder.
 */
export type CheckpointFamily = 'hunyuan3d-2' | 'hunyuan3d-2-mini' | 'hunyuan3d-2.1' | 'not-3d' | 'unknown';

export interface CheckpointProfile {
  name: string;
  family: CheckpointFamily;
  /** 'header' = read from the file, 'name' = guessed from the file name. */
  source: 'header' | 'name';
  /** Guidance-distilled ("fast"/"turbo") weights: classifier-free guidance is baked in, so cfg 1. */
  guidanceDistilled: boolean;
  /** Latent tokens the model was trained with (EmptyLatentHunyuan3Dv2 resolution). */
  latents: number | null;
  sizeBytes?: number;
}

/** num_latents of each model's ShapeVAE (tencent configs: v2 3072, mini 512, 2.1 4096). */
export const FAMILY_LATENTS: Record<CheckpointFamily, number | null> = {
  'hunyuan3d-2': 3072,
  'hunyuan3d-2-mini': 512,
  'hunyuan3d-2.1': 4096,
  'not-3d': null,
  unknown: null,
};

export const FAMILY_LABEL: Record<CheckpointFamily, string> = {
  'hunyuan3d-2': 'Hunyuan3D-2',
  'hunyuan3d-2-mini': 'Hunyuan3D-2 mini',
  'hunyuan3d-2.1': 'Hunyuan3D-2.1',
  'not-3d': 'not an image-to-3D model',
  unknown: 'unknown model',
};

const MAX_HEADER_BYTES = 64 * 1024 * 1024;

/** Tensor names of a .safetensors file (reads only the JSON header), or null. */
export async function readSafetensorsKeys(file: string): Promise<string[] | null> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, 'r');
    const lenBuf = Buffer.alloc(8);
    if ((await handle.read(lenBuf, 0, 8, 0)).bytesRead !== 8) return null;
    const len = Number(lenBuf.readBigUInt64LE(0));
    if (!Number.isFinite(len) || len <= 2 || len > MAX_HEADER_BYTES) return null;
    const header = Buffer.alloc(len);
    if ((await handle.read(header, 0, len, 8)).bytesRead !== len) return null;
    const json = JSON.parse(header.toString('utf8')) as Record<string, unknown>;
    return Object.keys(json).filter(k => k !== '__metadata__');
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

const countBlocks = (keys: string[], prefix: string) => {
  const ids = new Set<number>();
  for (const k of keys) {
    if (!k.startsWith(prefix)) continue;
    const n = Number.parseInt(k.slice(prefix.length), 10);
    if (Number.isFinite(n)) ids.add(n);
  }
  return ids.size;
};

/** Classifies a checkpoint from its tensor names. */
export function classifyKeys(keys: string[]): {family: CheckpointFamily; guidanceDistilled: boolean} {
  const latentIn = keys.find(k => k.endsWith('latent_in.weight'));
  if (latentIn) {
    // Hunyuan3D-2 DiT (Flux-style double/single blocks). mini has depth 8, full 16.
    const prefix = latentIn.slice(0, -'latent_in.weight'.length);
    const depth = countBlocks(keys, `${prefix}double_blocks.`);
    return {
      family: depth > 0 && depth <= 8 ? 'hunyuan3d-2-mini' : 'hunyuan3d-2',
      guidanceDistilled: keys.some(k => k.startsWith(`${prefix}guidance_in.`)),
    };
  }
  if (keys.some(k => k.endsWith('t_embedder.mlp.2.weight')) && keys.some(k => k.endsWith('blocks.0.attn1.k_norm.weight'))) {
    return {family: 'hunyuan3d-2.1', guidanceDistilled: false};
  }
  return {family: keys.length ? 'not-3d' : 'unknown', guidanceDistilled: false};
}

/** Best guess when the file can't be read (ComfyUI on another machine, permissions). */
export function profileFromName(name: string): CheckpointProfile {
  let family: CheckpointFamily = 'unknown';
  if (/hunyuan[-_ ]?3d|hy3d|(^|\/)model(\.fp16)?\.safetensors$/i.test(name)) {
    family = /v?2[._]1/i.test(name) ? 'hunyuan3d-2.1' : /mini/i.test(name) ? 'hunyuan3d-2-mini' : 'hunyuan3d-2';
  }
  return {name, family, source: 'name', guidanceDistilled: /fast|turbo/i.test(name), latents: FAMILY_LATENTS[family]};
}

/** Finds `name` in ComfyUI's checkpoint folders and profiles it from its header. */
export async function profileCheckpoint(name: string, dirs: string[]): Promise<CheckpointProfile> {
  for (const dir of dirs) {
    const file = path.join(dir, name);
    if (!name.endsWith('.safetensors')) break; // .ckpt (pickle) headers aren't readable safely
    const keys = await readSafetensorsKeys(file);
    if (!keys) continue;
    const {family, guidanceDistilled} = classifyKeys(keys);
    const sizeBytes = await fs
      .stat(file)
      .then(s => s.size)
      .catch(() => undefined);
    return {name, family, source: 'header', guidanceDistilled, latents: FAMILY_LATENTS[family], sizeBytes};
  }
  return profileFromName(name);
}
