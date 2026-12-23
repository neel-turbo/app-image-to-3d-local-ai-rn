import os from 'node:os';
import path from 'node:path';
import {GATEWAY_DEFAULT_PORT} from '@threed/contracts';

export interface GatewayConfig {
  name: string;
  version: string;
  host: string;
  port: number;
  /** Where captures, models and pairing tokens live. */
  dataDir: string;
  /** Mini app OTA releases (releases.json + bundles/). */
  otaDir: string;
  workflowsDir: string;
  /** Serve fake AI/photogrammetry services (Detox E2E, laptops without the models). */
  mock: boolean;
  advertise: boolean;
  ollama: {url: string; model: string; keepAlive: string};
  comfy: {
    /** Tried first; then `urls` (ComfyUI Desktop listens on :8000, a git install on :8188). */
    url: string;
    urls: string[];
    workflow: string;
    /** Four-photo workflow (Hunyuan3D-2mv). */
    mvWorkflow: string;
    /** Force a checkpoint file; null = the gateway picks an installed Hunyuan3D model. */
    checkpoint: string | null;
    /** Force the multi-view checkpoint; null = an installed one with -mv in its name. */
    mvCheckpoint: string | null;
    /** Prefer the mini model when several are installed; null = yes on Macs with <= 16 GB. */
    preferMini: boolean | null;
    /** Optional overrides of the workflow's VAEDecodeHunyuan3D / KSampler values. */
    octreeResolution: number | null;
    steps: number | null;
    cfg: number | null;
    timeoutMs: number;
    /** Multi-view runs four image encoders and the full-size model: much slower on small Macs. */
    mvTimeoutMs: number;
  };
  objectCapture: {
    binary: string | null;
    detail: string;
    /** Longest texture side kept in the viewer GLB. Android AR always gets ≤ 2048 (a separate file if needed). */
    textureMax: number;
  };
  /** Quality picked from the Mac's memory (see qualityFor). */
  quality: Quality;
  maxPhotoBytes: number;
}

/**
 * How much detail this Mac can afford. 8 GB Macs keep today's settings; more
 * memory buys finer AI meshes (octree, steps) and full-detail photogrammetry
 * with 4K textures. Every value can still be forced with its env var.
 */
export interface Quality {
  tier: 'standard' | 'high' | 'max';
  memoryGb: number;
  objectCaptureDetail: 'medium' | 'full';
  textureMax: 2048 | 4096;
  /** null = the workflow's own value (256 / 20). */
  octreeResolution: number | null;
  steps: number | null;
  /** AI meshes are simplified to about this many triangles (finer octrees make more). */
  meshTriangles: number;
}

export function qualityFor(memoryGb: number): Quality {
  if (memoryGb >= 31) return {tier: 'max', memoryGb, objectCaptureDetail: 'full', textureMax: 4096, octreeResolution: 512, steps: 50, meshTriangles: 250_000};
  if (memoryGb >= 15) return {tier: 'high', memoryGb, objectCaptureDetail: 'full', textureMax: 4096, octreeResolution: 384, steps: 30, meshTriangles: 150_000};
  return {tier: 'standard', memoryGb, objectCaptureDetail: 'medium', textureMax: 2048, octreeResolution: null, steps: null, meshTriangles: 80_000};
}

const bool = (v: string | undefined, fallback: boolean) => (v === undefined ? fallback : v === '1' || v.toLowerCase() === 'true');
/** A number env var inside [min, max], else null (unset or invalid → use the workflow's value). */
const num = (v: string | undefined, min: number, max: number) => {
  const n = v === undefined || v.trim() === '' ? NaN : Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

/** Every knob is an env var so the gateway runs with zero config on a Mac. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): GatewayConfig {
  const root = env.THREED_GATEWAY_ROOT ?? cwd;
  const quality = qualityFor(num(env.THREED_MEMORY_GB, 1, 4096) ?? Math.round(os.totalmem() / 2 ** 30));
  return {
    name: env.THREED_GATEWAY_NAME ?? `ThreeD on ${os.hostname().replace(/\.local$/, '')}`,
    version: '1.1.0',
    host: env.THREED_HOST ?? '0.0.0.0',
    port: Number(env.THREED_PORT ?? GATEWAY_DEFAULT_PORT),
    dataDir: env.THREED_DATA_DIR ?? path.join(os.homedir(), 'ThreeD'),
    otaDir: env.THREED_OTA_DIR ?? path.join(root, 'ota'),
    workflowsDir: env.THREED_WORKFLOWS_DIR ?? path.join(root, 'workflows'),
    mock: bool(env.THREED_MOCK_SERVICES, false),
    advertise: bool(env.THREED_ADVERTISE, true),
    ollama: {
      url: env.OLLAMA_URL ?? 'http://127.0.0.1:11434',
      // Fits an 8 GB M1 next to macOS: ~3.3–4 GB download, vision + structured output.
      model: env.OLLAMA_MODEL ?? 'qwen3.5:4b',
      keepAlive: env.OLLAMA_KEEP_ALIVE ?? '2m',
    },
    comfy: {
      url: env.COMFYUI_URL ?? 'http://127.0.0.1:8188',
      urls: env.COMFYUI_URL ? [] : ['http://127.0.0.1:8000'],
      workflow: env.COMFYUI_WORKFLOW ?? 'hunyuan3d-image-to-mesh.api.json',
      mvWorkflow: env.COMFYUI_MV_WORKFLOW ?? 'hunyuan3d-multiview.api.json',
      checkpoint: env.COMFYUI_CHECKPOINT || null,
      mvCheckpoint: env.COMFYUI_MV_CHECKPOINT || null,
      preferMini: env.COMFYUI_PREFER_MINI === undefined ? null : bool(env.COMFYUI_PREFER_MINI, false),
      octreeResolution: num(env.COMFYUI_OCTREE, 64, 512) ?? quality.octreeResolution,
      steps: num(env.COMFYUI_STEPS, 1, 200) ?? quality.steps,
      cfg: num(env.COMFYUI_CFG, 1, 30),
      timeoutMs: Number(env.COMFYUI_TIMEOUT_MS ?? 30 * 60 * 1000),
      mvTimeoutMs: Number(env.COMFYUI_MV_TIMEOUT_MS ?? 90 * 60 * 1000),
    },
    objectCapture: {
      binary: env.OBJECT_CAPTURE_BIN ?? path.join(root, '..', 'native', 'object-capture-cli', '.build', 'release', 'ObjectCaptureCLI'),
      detail: env.OBJECT_CAPTURE_DETAIL ?? quality.objectCaptureDetail,
      textureMax: num(env.THREED_TEXTURE_MAX, 512, 8192) ?? quality.textureMax,
    },
    quality,
    maxPhotoBytes: Number(env.THREED_MAX_PHOTO_BYTES ?? 40 * 1024 * 1024),
  };
}

/** Non-internal IPv4 addresses, so the console can show what to type on the phone. */
export function lanAddresses(): string[] {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i): i is os.NetworkInterfaceInfo => !!i && i.family === 'IPv4' && !i.internal)
    .map(i => i.address);
}
