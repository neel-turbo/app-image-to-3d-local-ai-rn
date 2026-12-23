import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';
import type {JobStatus, ModelSummary} from '@threed/contracts';
import {photoBlob, startGateway} from './helpers';

type Gateway = Awaited<ReturnType<typeof startGateway>>;
let gw: Gateway;
let token: string;
const auth = () => ({authorization: `Bearer ${token}`});

beforeEach(async () => {
  gw = await startGateway();
  token = await gw.pair();
});
afterEach(async () => gw.close());

async function upload(captureId: string, index: number, blob = photoBlob(index), sha256?: string) {
  const form = new FormData();
  if (sha256) form.append('sha256', sha256);
  form.append('index', String(index));
  form.append('photo', blob, `shot-${index}.jpg`);
  return fetch(`${gw.base}/api/v1/captures/${captureId}/photos`, {method: 'POST', headers: auth(), body: form});
}

async function createCapture(mode: 'photogrammetry' | 'single-image' | 'multi-view') {
  const res = await fetch(`${gw.base}/api/v1/captures`, {method: 'POST', headers: {...auth(), 'content-type': 'application/json'}, body: JSON.stringify({mode, title: 'Mug'})});
  expect(res.status).toBe(200);
  return ((await res.json()) as {captureId: string}).captureId;
}

describe('security', () => {
  it('health is public and reports every engine', async () => {
    const res = await fetch(`${gw.base}/health`);
    expect(await res.json()).toMatchObject({ok: true, name: 'Test Mac', services: {ollama: 'up', comfyui: 'up', objectCapture: 'up'}, busy: false});
  });

  it.each(['/api/v1/models', '/api/v1/jobs/job_aaaaaaaaaaaa', '/viewer/mdl_aaaaaaaaaaaa'])('%s requires a paired device', async route => {
    expect((await fetch(`${gw.base}${route}`)).status).toBe(401);
    expect((await fetch(`${gw.base}${route}`, {headers: {authorization: 'Bearer nope'}})).status).toBe(401);
  });

  it('pairing: the code rotates after use; wrong codes are rejected and rate-limited', async () => {
    const tryCode = (code: string) =>
      fetch(`${gw.base}/api/v1/pair`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({code, deviceName: 'x', deviceId: 'd2'})});
    const used = gw.pairing.currentCode();
    expect((await tryCode(used)).status).toBe(200);
    expect(gw.pairing.currentCode()).not.toBe(used);
    expect((await tryCode(used)).status).toBe(401); // single use
    const wrong = used === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) expect((await tryCode(wrong)).status).toBe(401);
    expect((await tryCode(gw.pairing.currentCode())).status).toBe(429);
    // Tokens are stored hashed, never in clear text.
    const devices = await fs.readFile(path.join(gw.dataDir, 'devices.json'), 'utf8');
    expect(devices).not.toContain(token);
    expect(devices).toContain(createHash('sha256').update(token).digest('hex'));
  });

  it('rejects ids that could escape the data directory', async () => {
    expect((await fetch(`${gw.base}/api/v1/models/..%2F..%2Fetc`, {headers: auth()})).status).toBe(404);
    expect((await upload('../../tmp', 0)).status).toBeGreaterThanOrEqual(400);
  });
});

describe('photogrammetry flow (phone -> Mac -> gallery)', () => {
  it('uploads photos, de-duplicates by SHA-256, builds, and serves the model', async () => {
    const captureId = await createCapture('photogrammetry');
    const first = photoBlob(0);
    const sha = createHash('sha256').update(Buffer.from(await first.arrayBuffer())).digest('hex');
    expect(await (await upload(captureId, 0, first, sha)).json()).toMatchObject({duplicate: false, count: 1});
    expect(await (await upload(captureId, 0, photoBlob(0), sha)).json()).toMatchObject({duplicate: true, count: 1});
    expect((await upload(captureId, 1, photoBlob(1), 'f'.repeat(64))).status).toBe(422); // corrupted in transit

    // too few photos
    let res = await fetch(`${gw.base}/api/v1/captures/${captureId}/build`, {method: 'POST', headers: {...auth(), 'content-type': 'application/json'}, body: '{}'});
    expect(res.status).toBe(409);

    await upload(captureId, 1);
    await upload(captureId, 2);
    res = await fetch(`${gw.base}/api/v1/captures/${captureId}/build`, {method: 'POST', headers: {...auth(), 'content-type': 'application/json'}, body: JSON.stringify({title: 'Blue mug'})});
    expect(res.status).toBe(202);
    const {job} = (await res.json()) as {job: JobStatus};
    expect(job).toMatchObject({kind: 'photogrammetry', state: expect.stringMatching(/queued|running/)});

    await gw.queue.idle();
    const done = (await (await fetch(`${gw.base}/api/v1/jobs/${job.jobId}`, {headers: auth()})).json()) as JobStatus;
    expect(done).toMatchObject({state: 'succeeded', progress: 1, modelId: expect.stringMatching(/^mdl_/)});

    const {models} = (await (await fetch(`${gw.base}/api/v1/models`, {headers: auth()})).json()) as {models: ModelSummary[]};
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({title: 'Blue mug', kind: 'photogrammetry', sourcePhotos: 3, files: {glb: {sha256: expect.stringMatching(/^[a-f0-9]{64}$/)}, thumbnail: expect.any(Object)}});

    const glb = await fetch(`${gw.base}/api/v1/models/${done.modelId}/files/glb?token=${token}`);
    expect(glb.headers.get('content-type')).toBe('model/gltf-binary');
    const bytes = Buffer.from(await glb.arrayBuffer());
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('glTF');
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(models[0]!.files.glb!.sha256);

    const viewer = await (await fetch(`${gw.base}/viewer/${done.modelId}?token=${token}`)).text();
    expect(viewer).toContain('<model-viewer');
    // The file's hash is in the URL, so a re-processed model is never served from a stale cache.
    expect(viewer).toContain(`/files/glb?v=${models[0]!.files.glb!.sha256.slice(0, 12)}&amp;ticket=`);
    expect(viewer).not.toContain(token);
    expect(viewer).not.toContain('.bar,.hint{display:none}');
    expect(await (await fetch(`${gw.base}/viewer/${done.modelId}?token=${token}&embed=1`)).text()).toContain('.bar,.hint{display:none}');
    const js = await fetch(`${gw.base}/static/model-viewer.min.js`);
    expect(js.status).toBe(200);
    await js.body?.cancel(); // an unread ~1 MB body keeps the connection busy and app.close() waits for it

    expect((await fetch(`${gw.base}/api/v1/models/${done.modelId}`, {method: 'DELETE', headers: auth()})).status).toBe(204);
    expect((await (await fetch(`${gw.base}/api/v1/models`, {headers: auth()})).json()).models).toEqual([]);
  });

  it('single photo -> image-to-3D job', async () => {
    const captureId = await createCapture('single-image');
    await upload(captureId, 0);
    const res = await fetch(`${gw.base}/api/v1/captures/${captureId}/build`, {method: 'POST', headers: {...auth(), 'content-type': 'application/json'}, body: '{}'});
    const {job} = (await res.json()) as {job: JobStatus};
    expect(job.kind).toBe('image-to-3d');
    await gw.queue.idle();
    expect(gw.queue.get(job.jobId)!.state).toBe('succeeded');
  });

  it('four photos -> multi-view image-to-3D job, photos passed as front, left, back, right', async () => {
    await gw.close();
    const generateMultiView = jest.fn(async (_views: Record<string, string>, workDir: string) => {
      const glb = path.join(workDir, 'model.glb');
      await fs.writeFile(glb, require('../src/util/glb').createCubeGlb());
      return {glb};
    });
    gw = await startGateway({engines: {imageTo3d: {...(await import('../src/services')).createMockEngines({stepMs: 1}).imageTo3d, generateMultiView}}});
    token = await gw.pair();
    const captureId = await createCapture('multi-view');
    // Out of order on purpose: files are saved by arrival (p000…), the build must follow the phone's index.
    for (const i of [2, 0, 3]) await upload(captureId, i);
    const early = await fetch(`${gw.base}/api/v1/captures/${captureId}/build`, {method: 'POST', headers: {...auth(), 'content-type': 'application/json'}, body: '{}'});
    expect(early.status).toBe(409); // needs all four
    await early.body?.cancel();
    await upload(captureId, 1);
    const res = await fetch(`${gw.base}/api/v1/captures/${captureId}/build`, {method: 'POST', headers: {...auth(), 'content-type': 'application/json'}, body: '{}'});
    const {job} = (await res.json()) as {job: JobStatus};
    expect(job.kind).toBe('image-to-3d');
    await gw.queue.idle();
    expect(gw.queue.get(job.jobId)!.state).toBe('succeeded');
    const views = generateMultiView.mock.calls[0]![0];
    expect(Object.keys(views)).toEqual(['front', 'left', 'back', 'right']);
    // Arrival: p000 = index 2, p001 = index 0, p002 = index 3, p003 = index 1.
    expect(Object.values(views).map(f => path.basename(f))).toEqual(['p001.jpg', 'p003.jpg', 'p000.jpg', 'p002.jpg']);
  });

  it('rejects files that only claim to be photos, a bad index, and leaves no temp files behind', async () => {
    const captureId = await createCapture('photogrammetry');
    const fake = new Blob([Buffer.from('#!/bin/sh\necho not a photo\n')], {type: 'image/jpeg'});
    const res = await upload(captureId, 0, fake);
    expect(res.status).toBe(415);
    expect(((await res.json()) as {message: string}).message).toMatch(/not a JPEG or PNG/);
    const bad = await upload(captureId, -3);
    expect(bad.status).toBe(400);
    await bad.body?.cancel();
    const unknown = await upload('cap_doesnotexist', 0);
    expect(unknown.status).toBe(404);
    await unknown.body?.cancel();
    expect(await fs.readdir(path.join(gw.dataDir, 'tmp'))).toEqual([]);
  });

  it('sends hardening headers', async () => {
    const res = await fetch(`${gw.base}/api/v1/health`);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    await res.body?.cancel();
  });

  it('rejects non-image uploads', async () => {
    const captureId = await createCapture('photogrammetry');
    const form = new FormData();
    form.append('photo', new Blob(['hello'], {type: 'text/plain'}), 'x.txt');
    const res = await fetch(`${gw.base}/api/v1/captures/${captureId}/photos`, {method: 'POST', headers: auth(), body: form});
    expect(res.status).toBe(415);
  });

  it('streams job progress over the WebSocket', async () => {
    const ws = new WebSocket(`${gw.base.replace('http', 'ws')}/api/v1/events?token=${token}`);
    const events: any[] = [];
    ws.on('message', d => events.push(JSON.parse(String(d))));
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    const captureId = await createCapture('single-image');
    await upload(captureId, 0);
    await fetch(`${gw.base}/api/v1/captures/${captureId}/build`, {method: 'POST', headers: {...auth(), 'content-type': 'application/json'}, body: '{}'});
    await gw.queue.idle();
    await new Promise(r => setTimeout(r, 50));
    ws.close();
    expect(events[0]).toEqual({type: 'hello', gatewayName: 'Test Mac'});
    const states = events.filter(e => e.type === 'job').map(e => e.job.state);
    expect(states[0]).toBe('queued');
    expect(states).toContain('running');
    expect(states[states.length - 1]).toBe('succeeded');
    const progress = events.filter(e => e.type === 'job').map(e => e.job.progress);
    expect([...progress].sort((a, b) => a - b)).toEqual(progress); // monotonic
  });

  it('rejects the WebSocket without a valid token', async () => {
    const ws = new WebSocket(`${gw.base.replace('http', 'ws')}/api/v1/events?token=bad`);
    const status = await new Promise<number>(resolve => ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0)));
    expect(status).toBe(401);
  });
});

describe('local AI assistant (Ollama)', () => {
  const ask = (context?: object) => {
    const form = new FormData();
    if (context) form.append('context', JSON.stringify(context));
    form.append('photo', photoBlob(9), 'p.jpg');
    return fetch(`${gw.base}/api/v1/assist/describe`, {method: 'POST', headers: auth(), body: form});
  };

  it('describes a photo', async () => {
    const res = await ask();
    expect(await res.json()).toMatchObject({objectName: 'Ceramic mug', mode: 'photogrammetry', photogrammetryFriendly: true, model: 'mock-vision'});
  });

  it('gives single-photo advice when the phone says so', async () => {
    const res = await ask({mode: 'single-image', measured: {sharp: true, exposure: 'ok', objectArea: 0.3, cutOff: []}});
    expect(await res.json()).toMatchObject({mode: 'single-image', viewAngle: 'three-quarter', suitability: 'fair', issues: ['reflective']});
  });

  it('refuses while a 3D job owns the memory (8 GB Macs)', async () => {
    const captureId = await createCapture('single-image');
    await upload(captureId, 0);
    await fetch(`${gw.base}/api/v1/captures/${captureId}/build`, {method: 'POST', headers: {...auth(), 'content-type': 'application/json'}, body: '{}'});
    expect((await ask()).status).toBe(409);
    await gw.queue.idle();
    expect((await ask()).status).toBe(200);
  });

  it('maps engine failures to 503', async () => {
    await gw.close();
    gw = await startGateway({engines: {assistant: {model: 'm', state: async () => 'down', describe: async () => Promise.reject(new Error('connect ECONNREFUSED')), unload: async () => {}}}});
    token = await gw.pair();
    const res = await ask();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({error: 'assistant_unavailable', message: 'connect ECONNREFUSED'});
  });
});

describe('view-only share links', () => {
  async function buildModel(): Promise<string> {
    const captureId = await createCapture('single-image');
    await upload(captureId, 0);
    const {job} = (await (await fetch(`${gw.base}/api/v1/captures/${captureId}/build`, {method: 'POST', headers: {...auth(), 'content-type': 'application/json'}, body: '{}'})).json()) as {job: JobStatus};
    await gw.queue.idle();
    return gw.queue.get(job.jobId)!.modelId!;
  }
  const share = (id: string, body: object = {}) =>
    fetch(`${gw.base}/api/v1/models/${id}/shares`, {method: 'POST', headers: {...auth(), 'content-type': 'application/json'}, body: JSON.stringify(body)});

  it('creates a link anyone on the network can open, without the device token', async () => {
    const id = await buildModel();
    expect((await fetch(`${gw.base}/api/v1/models/${id}/shares`, {method: 'POST'})).status).toBe(401); // only a paired phone can create one
    const res = await share(id, {ttlHours: 2});
    expect(res.status).toBe(200);
    const link = (await res.json()) as {shareId: string; path: string; expiresAt: string};
    expect(link.path).toBe(`/s/${link.shareId}`);
    expect(link.shareId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(Date.parse(link.expiresAt) - Date.now()).toBeGreaterThan(1.9 * 3_600_000);

    const page = await fetch(`${gw.base}${link.path}`); // no token
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain(`src="/s/${link.shareId}/model.glb"`);
    expect(html).not.toContain(token);
    const glb = await fetch(`${gw.base}${link.path}/model.glb`);
    expect(glb.headers.get('content-type')).toBe('model/gltf-binary');
    expect(Buffer.from(await glb.arrayBuffer()).subarray(0, 4).toString()).toBe('glTF');
    // The link opens only this model's page and file, nothing else.
    expect((await fetch(`${gw.base}${link.path}/meta.json`)).status).toBe(404);
    expect((await fetch(`${gw.base}${link.path}/model.usdz`)).status).toBe(404);
    expect((await fetch(`${gw.base}/api/v1/models`, {headers: {authorization: `Bearer ${link.shareId}`}})).status).toBe(401);
    // Only the hash of the link id is stored on the Mac.
    expect(await fs.readFile(path.join(gw.dataDir, 'shares.json'), 'utf8')).not.toContain(link.shareId);
  });

  it('rejects unknown links, bad lifetimes, and revokes on request or when the model is deleted', async () => {
    const id = await buildModel();
    expect((await fetch(`${gw.base}/s/AAAAAAAAAAAAAAAAAAAAAA`)).status).toBe(404);
    expect((await fetch(`${gw.base}/s/../../etc`)).status).toBe(404);
    expect((await share(id, {ttlHours: 1000})).status).toBe(400);
    expect((await share('mdl_000000000000')).status).toBe(404);

    const a = (await (await share(id)).json()) as {path: string};
    expect((await fetch(`${gw.base}/api/v1/models/${id}/shares`, {method: 'DELETE', headers: auth()})).status).toBe(204);
    expect((await fetch(`${gw.base}${a.path}`)).status).toBe(404);

    const b = (await (await share(id)).json()) as {path: string};
    expect((await fetch(`${gw.base}${b.path}`)).status).toBe(200);
    await fetch(`${gw.base}/api/v1/models/${id}`, {method: 'DELETE', headers: auth()});
    const gone = await fetch(`${gw.base}${b.path}`);
    expect(gone.status).toBe(404);
    expect(await gone.json()).toMatchObject({message: 'This link has expired or was revoked.'});
  });
});

describe('OTA hosting for mini apps', () => {
  async function release(app: string, version: string, platforms: string[], extra: object = {}) {
    for (const p of platforms) {
      const dir = path.join(gw.otaDir, 'bundles', app, version, p);
      await fs.mkdir(dir, {recursive: true});
      await fs.writeFile(path.join(dir, 'mf-manifest.json'), JSON.stringify({name: app}));
      await fs.writeFile(path.join(dir, `${app}.container.js.bundle`), '/* signed bundle */');
    }
    return {app, version, platforms, minHostVersion: '1.0.0', rollout: 100, createdAt: new Date().toISOString(), ...extra};
  }

  it('serves a per-device manifest with fallbacks, skipping missing and disabled bundles', async () => {
    const releases = [
      await release('profile', '1.0.0', ['ios', 'android']),
      await release('profile', '1.1.0', ['ios', 'android']),
      await release('profile', '1.2.0', ['ios', 'android'], {disabled: true}),
      await release('gallery', '1.0.0', ['android']),
      {app: 'gallery', version: '9.9.9', platforms: ['ios'], minHostVersion: '1.0.0', rollout: 100, createdAt: 'x'}, // no files on disk
    ];
    await fs.writeFile(path.join(gw.otaDir, 'releases.json'), JSON.stringify({schema: 1, releases}));
    const res = await fetch(`${gw.base}/ota/v1/manifest?platform=ios&host=1.0.0&device=device-1`);
    const manifest = await res.json();
    expect(manifest.apps.profile).toEqual({
      name: 'profile',
      version: '1.1.0',
      entry: `${gw.base}/ota/bundles/profile/1.1.0/ios/mf-manifest.json`,
      fallbacks: [{version: '1.0.0', entry: `${gw.base}/ota/bundles/profile/1.0.0/ios/mf-manifest.json`}],
    });
    expect(manifest.apps.gallery).toBeUndefined();

    const bundle = await fetch(`${gw.base}/ota/bundles/profile/1.1.0/ios/profile.container.js.bundle`);
    expect(bundle.status).toBe(200);
    expect(bundle.headers.get('cache-control')).toMatch(/immutable/);
  });

  it('validates the platform', async () => {
    expect((await fetch(`${gw.base}/ota/v1/manifest?platform=web`)).status).toBe(400);
  });
});

describe('mock-mode helpers for Detox', () => {
  it('exposes the pairing code and accepts base64 photos only in mock mode', async () => {
    // startGateway() runs with mock engines but config.mock = false
    expect((await fetch(`${gw.base}/__e2e/pairing-code`)).status).toBe(404);
    const captureId = await createCapture('single-image');
    const form = new FormData();
    form.append('photo_b64', Buffer.from('fake').toString('base64'));
    expect((await fetch(`${gw.base}/api/v1/captures/${captureId}/photos`, {method: 'POST', headers: auth(), body: form})).status).toBe(400);

    await gw.close();
    gw = await startGateway({mock: true});
    token = await gw.pair();
    const code = (await (await fetch(`${gw.base}/__e2e/pairing-code`)).json()).code;
    expect(code).toMatch(/^\d{6}$/);
    const capture2 = await createCapture('single-image');
    const form2 = new FormData();
    form2.append('photo_b64', Buffer.from('fake jpeg bytes').toString('base64'));
    const res = await fetch(`${gw.base}/api/v1/captures/${capture2}/photos`, {method: 'POST', headers: auth(), body: form2});
    expect(await res.json()).toMatchObject({duplicate: false, count: 1});
  });
});
