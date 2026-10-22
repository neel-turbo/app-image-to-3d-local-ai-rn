/**
 * Single photo -> 3D through the real ComfyUI engine against a protocol-accurate
 * fake ComfyUI: the phone's HTTP calls, the gateway's preflight, the workflow
 * ComfyUI receives, and the error each broken setup produces.
 */
import path from 'node:path';
import type {JobStatus} from '@threed/contracts';
import {loadConfig} from '../src/config';
import {createRealEngines} from '../src/services';
import {MODEL_KEYS, startFakeComfy} from './fakeComfy';
import {photoBlob, startGateway} from './helpers';

type Fake = Awaited<ReturnType<typeof startFakeComfy>>;
type Gateway = Awaited<ReturnType<typeof startGateway>>;
const open: Array<{close(): Promise<void>}> = [];
beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => undefined));
afterEach(async () => {
  jest.restoreAllMocks();
  while (open.length) await open.pop()!.close();
});

/** A gateway whose image-to-3D engine is the real ComfyUI client. */
async function setup(fake: Fake | null, env: Record<string, string> = {}) {
  const cfg = loadConfig({
    COMFYUI_URL: fake?.url ?? 'http://127.0.0.1:9', // port 9 (discard): nothing listens
    THREED_WORKFLOWS_DIR: path.join(__dirname, '..', 'workflows'),
    COMFYUI_PREFER_MINI: '1', // like an 8 GB Mac
    ...env,
  });
  const real = createRealEngines(cfg);
  const gw = await startGateway({engines: {imageTo3d: real.imageTo3d}});
  open.push(gw);
  return {gw, token: await gw.pair()};
}

async function buildSinglePhoto({gw, token}: {gw: Gateway; token: string}): Promise<JobStatus> {
  const auth = {authorization: `Bearer ${token}`};
  const cap = await fetch(`${gw.base}/api/v1/captures`, {method: 'POST', headers: {...auth, 'content-type': 'application/json'}, body: JSON.stringify({mode: 'single-image', title: 'Mug'})});
  const {captureId} = (await cap.json()) as {captureId: string};
  const form = new FormData();
  form.append('index', '0');
  form.append('photo', photoBlob(0), 'shot-0.jpg');
  expect((await fetch(`${gw.base}/api/v1/captures/${captureId}/photos`, {method: 'POST', headers: auth, body: form})).status).toBe(200);
  const res = await fetch(`${gw.base}/api/v1/captures/${captureId}/build`, {method: 'POST', headers: {...auth, 'content-type': 'application/json'}, body: '{}'});
  const {job} = (await res.json()) as {job: JobStatus};
  await gw.queue.idle();
  return (await (await fetch(`${gw.base}/api/v1/jobs/${job.jobId}`, {headers: auth})).json()) as JobStatus;
}

const node = (fake: Fake, cls: string) => Object.values(fake.state.prompts[0]!).find(n => n.class_type === cls)!.inputs;

async function fakeWith(opts: Parameters<typeof startFakeComfy>[0]) {
  const fake = await startFakeComfy(opts);
  open.push(fake);
  return fake;
}

describe('single photo -> 3D with ComfyUI', () => {
  it("works with an unrenamed tencent download next to a 2D model (the user's setup)", async () => {
    const fake = await fakeWith({checkpoints: {'model.fp16.safetensors': MODEL_KEYS.mini, 'v1-5-pruned-emaonly.safetensors': MODEL_KEYS.sd15}});
    const ctx = await setup(fake);
    const job = await buildSinglePhoto(ctx);

    expect(job).toMatchObject({state: 'succeeded', progress: 1});
    expect(node(fake, 'ImageOnlyCheckpointLoader').ckpt_name).toBe('model.fp16.safetensors');
    // Identified as mini from its tensors -> the 512 latent tokens it was trained with.
    expect(node(fake, 'EmptyLatentHunyuan3Dv2').resolution).toBe(512);
    expect(node(fake, 'KSampler').cfg).toBe(5);
    expect(fake.state.freed).toBe(1); // memory handed back after the job
    const glb = await fetch(`${ctx.gw.base}/api/v1/models/${job.modelId}/files/glb`, {headers: {authorization: `Bearer ${ctx.token}`}});
    expect(glb.status).toBe(200);
    expect(Buffer.from(await glb.arrayBuffer()).subarray(0, 4).toString()).toBe('glTF');
  });

  it('prefers mini on small Macs and the full model on big ones, with the matching latent count', async () => {
    const both = {'hunyuan3d-dit-v2_fp16.safetensors': MODEL_KEYS.full, 'hunyuan3d-dit-v2-mini.safetensors': MODEL_KEYS.mini};
    let fake = await fakeWith({checkpoints: both});
    await buildSinglePhoto(await setup(fake));
    expect(node(fake, 'ImageOnlyCheckpointLoader').ckpt_name).toBe('hunyuan3d-dit-v2-mini.safetensors');
    expect(node(fake, 'EmptyLatentHunyuan3Dv2').resolution).toBe(512);

    fake = await fakeWith({checkpoints: both});
    await buildSinglePhoto(await setup(fake, {COMFYUI_PREFER_MINI: '0'}));
    expect(node(fake, 'ImageOnlyCheckpointLoader').ckpt_name).toBe('hunyuan3d-dit-v2_fp16.safetensors');
    expect(node(fake, 'EmptyLatentHunyuan3Dv2').resolution).toBe(3072);
  });

  it('runs guidance-distilled ("fast") weights at cfg 1 and applies COMFYUI_OCTREE / COMFYUI_STEPS', async () => {
    const fake = await fakeWith({checkpoints: {'model.fp16.safetensors': MODEL_KEYS.fast}});
    const job = await buildSinglePhoto(await setup(fake, {COMFYUI_OCTREE: '192', COMFYUI_STEPS: '12'}));
    expect(job.state).toBe('succeeded');
    expect(node(fake, 'KSampler')).toMatchObject({cfg: 1, steps: 12});
    expect(node(fake, 'VAEDecodeHunyuan3D').octree_resolution).toBe(192);
  });

  it('never picks multi-view or 2D checkpoints, and says what to download', async () => {
    const fake = await fakeWith({checkpoints: {'v1-5-pruned-emaonly.safetensors': MODEL_KEYS.sd15, 'hunyuan3d-dit-v2-mv.safetensors': MODEL_KEYS.full}});
    const job = await buildSinglePhoto(await setup(fake));
    expect(job.state).toBe('failed');
    expect(job.message).toContain('No Hunyuan3D model');
    expect(job.message).toContain('v1-5-pruned-emaonly.safetensors (not an image-to-3D model)');
    expect(job.message).toContain('huggingface.co/tencent/Hunyuan3D-2mini');
    expect(fake.state.prompts).toHaveLength(0); // stopped before queueing anything
    expect(fake.state.uploads).toBe(0);
  });

  it('falls back to the file name when ComfyUI runs on another machine', async () => {
    const fake = await fakeWith({hideFolders: true, checkpoints: {'hunyuan3d-dit-v2-mini_fp16.safetensors': MODEL_KEYS.mini, 'sdxl.safetensors': MODEL_KEYS.sd15}});
    expect((await buildSinglePhoto(await setup(fake))).state).toBe('succeeded');
    expect(node(fake, 'EmptyLatentHunyuan3Dv2').resolution).toBe(512);
  });

  it('COMFYUI_CHECKPOINT must exist and must be a 3D model', async () => {
    const fake = await fakeWith({checkpoints: {'model.fp16.safetensors': MODEL_KEYS.mini, 'v1-5-pruned-emaonly.safetensors': MODEL_KEYS.sd15}});
    let job = await buildSinglePhoto(await setup(fake, {COMFYUI_CHECKPOINT: 'nope.safetensors'}));
    expect(job.message).toMatch(/COMFYUI_CHECKPOINT=nope.safetensors isn't in ComfyUI's checkpoints folder \(it has: model.fp16.safetensors, v1-5-pruned-emaonly.safetensors\)/);
    job = await buildSinglePhoto(await setup(fake, {COMFYUI_CHECKPOINT: 'v1-5-pruned-emaonly.safetensors'}));
    expect(job.message).toContain('is a 2D image model, not Hunyuan3D');
    job = await buildSinglePhoto(await setup(fake, {COMFYUI_CHECKPOINT: 'model.fp16.safetensors'}));
    expect(job.state).toBe('succeeded');
  });

  it('explains an out-of-memory error with the settings that fix it', async () => {
    const fake = await fakeWith({failAt: '61'}); // VAEDecodeHunyuan3D
    const job = await buildSinglePhoto(await setup(fake));
    expect(job.state).toBe('failed');
    expect(job.message).toContain('ComfyUI error in VAEDecodeHunyuan3D: MPS backend out of memory');
    expect(job.message).toContain('your Mac ran out of memory');
    expect(job.message).toContain('COMFYUI_OCTREE=192');
    expect(fake.state.freed).toBe(1);
  });

  it('fails fast with a clear message when ComfyUI crashes mid-run', async () => {
    const fake = await fakeWith({crashAt: '3'}); // during KSampler
    const job = await buildSinglePhoto(await setup(fake));
    expect(job.state).toBe('failed');
    expect(job.message).toContain('Lost the connection to ComfyUI');
  });

  it('says ComfyUI is not running instead of "fetch failed"', async () => {
    const job = await buildSinglePhoto(await setup(null));
    expect(job.state).toBe('failed');
    expect(job.message).toMatch(/^ComfyUI isn't running \(tried http:\/\/127.0.0.1:9\)/);
  });

  it('asks for an update when the Hunyuan3D nodes are missing (old ComfyUI)', async () => {
    const fake = await fakeWith({withoutNodes: ['EmptyLatentHunyuan3Dv2', 'VAEDecodeHunyuan3D']});
    const job = await buildSinglePhoto(await setup(fake));
    expect(job.message).toContain('has no EmptyLatentHunyuan3Dv2, VAEDecodeHunyuan3D nodes');
    expect(job.message).toContain('Update ComfyUI');
  });
});
