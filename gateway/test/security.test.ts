/**
 * Attacks someone on the same Wi-Fi (or a web page open on the phone) could try.
 * Each of these worked, or would have worked, before 1.2.
 */
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import WebSocket from 'ws';
import type {ModelSummary} from '@threed/contracts';
import {PUBLIC_ROUTES} from '../src/app';
import {PairingManager} from '../src/auth';
import {JobQueue, MAX_PENDING_JOBS} from '../src/jobs/queue';
import {CaptureStore, MAX_PHOTOS_PER_CAPTURE} from '../src/storage/captures';
import {photoBlob, startGateway, tempDir} from './helpers';

type Gateway = Awaited<ReturnType<typeof startGateway>>;
let gw: Gateway;
let token: string;
const auth = () => ({authorization: `Bearer ${token}`});

beforeEach(async () => {
  gw = await startGateway();
  token = await gw.pair();
});
afterEach(async () => gw.close());

/** Sends the request line exactly as given (fetch would tidy it up first). */
function raw(requestLine: string, headers: string[] = []): Promise<{status: number; body: string}> {
  const {port} = new URL(gw.base);
  return new Promise((resolve, reject) => {
    const socket = net.connect(Number(port), '127.0.0.1', () => {
      socket.write([`${requestLine} HTTP/1.1`, 'Host: x', 'Connection: close', ...headers, '', ''].join('\r\n'));
    });
    let text = '';
    socket.on('data', d => (text += d));
    socket.on('error', reject);
    socket.on('close', () => resolve({status: Number(/^HTTP\/1\.1 (\d+)/.exec(text)?.[1] ?? 0), body: text}));
  });
}

async function makeModel(): Promise<ModelSummary> {
  const json = {...auth(), 'content-type': 'application/json'};
  const {captureId} = (await (await fetch(`${gw.base}/api/v1/captures`, {method: 'POST', headers: json, body: JSON.stringify({mode: 'single-image', title: 'Mug'})})).json()) as {captureId: string};
  const form = new FormData();
  form.append('index', '0');
  form.append('photo', photoBlob(0), 'a.jpg');
  await fetch(`${gw.base}/api/v1/captures/${captureId}/photos`, {method: 'POST', headers: auth(), body: form});
  await fetch(`${gw.base}/api/v1/captures/${captureId}/build`, {method: 'POST', headers: json, body: '{}'});
  await gw.queue.idle();
  const {models} = (await (await fetch(`${gw.base}/api/v1/models`, {headers: auth()})).json()) as {models: ModelSummary[]};
  return models[0]!;
}

describe('every route needs a paired phone, however its address is written', () => {
  it.each([
    'GET /%61pi/v1/models',
    'GET /ap%69/v1/models',
    'GET /api/%761/models',
    'GET http://x/api/v1/models',
    'GET http://x/%61pi/v1/models',
    'HEAD /%61pi/v1/models',
    'GET /%76iewer/mdl_aaaaaaaaaaaa',
    'GET http://x/viewer/mdl_aaaaaaaaaaaa',
    'GET /api/v1/models;x',
    'GET /api/v1/models?x=/health',
  ])('%s', async line => {
    // 404 is fine too: it means the router didn't match anything.
    expect([401, 404]).toContain((await raw(line)).status);
  });

  it('nothing can be written without a token either', async () => {
    const {status} = await raw('POST /%61pi/v1/captures', ['Content-Type: application/json', 'Content-Length: 0']);
    expect(status).toBe(401);
    expect(await fs.readdir(path.join(gw.dataDir, 'captures')).catch(() => [])).toEqual([]);
  });

  it('the live-update socket too', async () => {
    const status = await new Promise<number>(resolve => {
      const ws = new WebSocket(`${gw.base.replace('http', 'ws')}/%61pi/v1/events`);
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('open', () => resolve(101));
      ws.on('error', () => undefined);
    });
    expect(status).toBe(401);
  });

  it('only the listed routes are public', async () => {
    // A new route is locked unless someone adds it to PUBLIC_ROUTES on purpose: this list makes that visible.
    expect([...PUBLIC_ROUTES].sort()).toEqual([
      'GET /__e2e/pairing-code',
      'GET /health',
      'GET /ota/bundles/*',
      'GET /ota/v1/manifest',
      'GET /s/:shareId',
      'GET /s/:shareId/:file',
      'GET /static/model-viewer.min.js',
      'POST /api/v1/pair',
    ]);
    const all = gw.app.printRoutes({commonPrefix: false});
    expect(all).toContain('api/v1/models');
    for (const route of ['/api/v1/models', '/api/v1/models/a', '/api/v1/models/a/ticket', '/api/v1/models/a/files/glb', '/viewer/a', '/api/v1/events', '/api/v1/jobs/a']) {
      expect((await fetch(`${gw.base}${route}`)).status).toBe(401);
    }
  });

  it('a token in the address only works on the read-only routes old app builds need', async () => {
    const model = await makeModel();
    const status = async (url: string, init?: RequestInit) => (await fetch(`${gw.base}${url}${url.includes('?') ? '&' : '?'}token=${token}`, init)).status;
    expect(await status(`/viewer/${model.id}`)).toBe(200);
    expect(await status(`/api/v1/models/${model.id}/files/glb`)).toBe(200);
    expect(await status('/api/v1/models')).toBe(401);
    expect(await status(`/api/v1/models/${model.id}`, {method: 'DELETE'})).toBe(401);
    expect(await status(`/api/v1/models/${model.id}/ticket`)).toBe(401);
  });
});

describe('the phone token stays out of pages and addresses', () => {
  it('the 3D page only carries a ticket for its own model', async () => {
    const model = await makeModel();
    const res = await fetch(`${gw.base}/viewer/${model.id}?embed=1`, {headers: auth()});
    const html = await res.text();
    expect(html).not.toContain(token);
    const glb = /src="([^"]+files\/glb[^"]*)"/.exec(html)![1]!.replaceAll('&amp;', '&');
    expect(glb).toContain('ticket=');
    expect((await fetch(`${gw.base}${glb}`)).status).toBe(200); // the page can load it with no header
    // The ticket is for this model's files only.
    const {ticket} = (await (await fetch(`${gw.base}/api/v1/models/${model.id}/ticket`, {headers: auth()})).json()) as {ticket: string};
    expect((await fetch(`${gw.base}/api/v1/models/${model.id}/files/thumbnail?ticket=${ticket}`)).status).toBe(200);
    expect((await fetch(`${gw.base}/api/v1/models/mdl_aaaaaaaaaaaa/files/glb?ticket=${ticket}`)).status).toBe(401);
    expect((await fetch(`${gw.base}/viewer/${model.id}?embed=1&ticket=${ticket}`)).status).toBe(200);
    expect((await fetch(`${gw.base}/viewer/mdl_aaaaaaaaaaaa?ticket=${ticket}`)).status).toBe(401);
    expect((await fetch(`${gw.base}/api/v1/models?ticket=${ticket}`)).status).toBe(401);
    expect((await fetch(`${gw.base}/api/v1/models/${model.id}?ticket=${ticket}`, {method: 'DELETE'})).status).toBe(401);

    // The page itself is locked down: one script, no other site.
    const csp = res.headers.get('content-security-policy')!;
    const nonce = /<script nonce="([^"]+)"/.exec(html)![1]!;
    expect(csp).toContain(`'nonce-${nonce}'`);
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toMatch(/https?:|\*/);
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await (await fetch(`${gw.base}/viewer/${model.id}`, {headers: auth()})).text()).not.toContain(nonce); // new one every time
  });
});

describe('a ticket cannot be renewed', () => {
  it('by loading the 3D page with it, over and over', async () => {
    const model = await makeModel();
    const hour = 60 * 60_000;
    const start = Math.ceil(Date.now() / hour) * hour + 60_000; // just after the hour
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const {ticket} = (await (await fetch(`${gw.base}/api/v1/models/${model.id}/ticket`, {headers: auth()})).json()) as {ticket: string};
      const page = async (init?: RequestInit) => (await fetch(`${gw.base}/viewer/${model.id}?ticket=${ticket}`, init)).text();
      clock.mockReturnValue(start + hour); // still valid, but a new one would last longer
      expect(new Set((await page()).match(/ticket=[^"&]+/g))).toEqual(new Set([`ticket=${ticket}`]));
      clock.mockReturnValue(start + 2 * hour);
      expect((await fetch(`${gw.base}/viewer/${model.id}?ticket=${ticket}`)).status).toBe(401);
    } finally {
      clock.mockRestore();
    }
  });
});

describe('unpairing', () => {
  it('ends access on the Mac, closes the live socket, and leaves other phones alone', async () => {
    const other = await gw.pairing.pair(gw.pairing.currentCode(), 'device-2', 'Other', '10.0.0.2');
    const ws = new WebSocket(`${gw.base.replace('http', 'ws')}/api/v1/events`, {headers: auth()});
    await new Promise(resolve => ws.on('message', resolve));
    const closed = new Promise<number>(resolve => ws.on('close', resolve));
    const stillPaired = async () => (await fetch(`${gw.base}/api/v1/pair`, {headers: auth()})).status;
    expect(await stillPaired()).toBe(200);
    expect((await fetch(`${gw.base}/api/v1/pair`, {method: 'DELETE'})).status).toBe(401);
    expect((await fetch(`${gw.base}/api/v1/pair`, {method: 'DELETE', headers: auth()})).status).toBe(204);
    expect(await closed).toBe(4401);
    expect(await stillPaired()).toBe(401);
    expect((await fetch(`${gw.base}/api/v1/models`, {headers: auth()})).status).toBe(401);
    expect((await fetch(`${gw.base}/api/v1/models`, {headers: {authorization: `Bearer ${(other as {token: string}).token}`}})).status).toBe(200);
  });
});

describe('a phone removed on the Mac while it is connected', () => {
  it('gets no further updates', async () => {
    const ws = new WebSocket(`${gw.base.replace('http', 'ws')}/api/v1/events`, {headers: auth()});
    const events: Array<{type: string}> = [];
    ws.on('message', d => events.push(JSON.parse(String(d))));
    const closed = new Promise<number>(resolve => ws.on('close', resolve));
    await new Promise(resolve => ws.once('message', resolve));
    const cli = new PairingManager(gw.dataDir); // `pnpm devices remove all` is another process
    await cli.load();
    await new Promise(r => setTimeout(r, 1100));
    await cli.revokeAll();
    gw.queue.enqueue('cap_x', 'image-to-3d', async () => ({modelId: 'mdl_x'}));
    expect(await closed).toBe(4401);
    expect(events.map(e => e.type)).toEqual(['hello']);
  });
});

describe('web pages and other devices', () => {
  it('a website cannot send pairing guesses through a visitor’s browser', async () => {
    const res = await fetch(`${gw.base}/api/v1/pair`, {
      method: 'POST',
      headers: {'content-type': 'application/json', origin: 'https://evil.example'},
      body: JSON.stringify({code: gw.pairing.currentCode(), deviceName: 'x', deviceId: 'x'}),
    });
    expect(res.status).toBe(403);
    expect(gw.pairing.pairedDevices).toHaveLength(1);
  });

  it('the update manifest ignores a made-up Host header', async () => {
    const ask = (host: string) =>
      new Promise<number>(resolve => {
        const {port} = new URL(gw.base);
        http.get({port, host: '127.0.0.1', path: '/ota/v1/manifest?platform=ios', headers: {host}}, res => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
      });
    expect(await ask('192.168.1.20:8787')).toBe(200);
    expect(await ask('my-mac.local:8787')).toBe(200);
    expect(await ask('evil.example/x?')).toBe(400);
    expect(await ask('user@evil.example')).toBe(400);
  });

  it('internal errors keep their details in the terminal', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await fs.rm(path.join(gw.dataDir, 'captures'), {recursive: true, force: true});
    await fs.writeFile(path.join(gw.dataDir, 'captures'), 'not a folder');
    const res = await fetch(`${gw.base}/api/v1/captures`, {method: 'POST', headers: {...auth(), 'content-type': 'application/json'}, body: JSON.stringify({mode: 'single-image'})});
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).not.toContain(gw.dataDir);
    expect(body).not.toMatch(/ENOTDIR|EEXIST/);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('limits', () => {
  it('photos sent at the same time are all kept', async () => {
    const store = new CaptureStore(await tempDir());
    const {id} = await store.create('photogrammetry');
    const tmp = await tempDir();
    await Promise.all(
      Array.from({length: 12}, async (_, i) => {
        const file = path.join(tmp, `${i}.jpg`);
        await fs.writeFile(file, Buffer.from(await photoBlob(i).arrayBuffer()));
        return store.addPhoto(id, file, i);
      }),
    );
    const {photos} = (await store.get(id))!;
    expect(photos).toHaveLength(12);
    expect(new Set(photos.map(p => p.file)).size).toBe(12);
    expect(await fs.readdir(store.photosDir(id))).toHaveLength(12);
  });

  it('a capture cannot be filled forever', async () => {
    const root = await tempDir();
    const store = new CaptureStore(root);
    const meta = await store.create('photogrammetry');
    const full = {...meta, photos: Array.from({length: MAX_PHOTOS_PER_CAPTURE}, (_, i) => ({id: `p${i}`, index: i, sha256: `h${i}`, file: `p${i}.jpg`}))};
    await fs.writeFile(path.join(store.dir(meta.id), 'meta.json'), JSON.stringify(full));
    const file = path.join(await tempDir(), 'x.jpg');
    await fs.writeFile(file, 'one more');
    await expect(store.addPhoto(meta.id, file, 0)).rejects.toMatchObject({statusCode: 409});
  });

  it('builds: a bounded waiting line, bounded history, and all of it can be cancelled', async () => {
    const queue = new JobQueue();
    const never = () => queue.enqueue('cap_x', 'image-to-3d', ({signal}) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')))));
    never(); // running
    for (let i = 0; i < MAX_PENDING_JOBS; i++) {
      expect(queue.full).toBe(false);
      never();
    }
    expect(queue.full).toBe(true);
    await new Promise(r => setTimeout(r, 10));
    queue.cancelAll();
    await queue.idle();
    expect(queue.list().map(j => j.state)).toEqual(Array(MAX_PENDING_JOBS + 1).fill('cancelled'));
    for (let i = 0; i < 130; i++) queue.enqueue('cap_x', 'image-to-3d', async () => ({modelId: 'mdl_x'}));
    await queue.idle();
    expect(queue.list().length).toBeLessThanOrEqual(101);
  });
});
