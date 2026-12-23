import {randomBytes} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import Fastify, {type FastifyReply, type FastifyRequest} from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import {
  API_PREFIX,
  ROUTES,
  type BuildRequest,
  type CaptureMode,
  type FileTicketResponse,
  type GatewayEvent,
  type HealthResponse,
  type JobStatus,
  type ModelFileKind,
  type OtaPlatform,
  type PairRequest,
  type ShareLinkRequest,
  type ShareLinkResponse,
} from '@threed/contracts';
import {bearerToken, FileTickets, queryToken, type PairingManager} from './auth';
import type {GatewayConfig} from './config';
import {JobQueue} from './jobs/queue';
import {OtaService} from './ota';
import type {Engines} from './services';
import {parseAssistContext} from './services/assistPrompt';
import {CaptureStore} from './storage/captures';
import {CONTENT_TYPES, ModelStore} from './storage/models';
import {isShareId, ShareStore} from './storage/shares';
import {ensureDir, shortId} from './util/fsx';
import {viewerCsp, viewerHtml} from './viewer';

export interface AppDeps {
  config: GatewayConfig;
  engines: Engines;
  pairing: PairingManager;
  /** Minimum photos for a photogrammetry build (the app asks for 20). */
  minPhotogrammetryPhotos?: number;
  logger?: boolean;
  /** Absolute path of @google/model-viewer's bundle (served locally, works offline). */
  modelViewerJs?: string;
}

const httpError = (statusCode: number, error: string, message: string) => Object.assign(new Error(message), {statusCode, code: error});

/**
 * The only routes that work without a paired phone. Everything else — including
 * any route added later — needs a token: the check below looks at the route the
 * router actually matched, never at the text of the address (`/%61pi/v1/models`
 * and `/api/v1/models` are the same route, but not the same text).
 */
export const PUBLIC_ROUTES: ReadonlySet<string> = new Set([
  `GET ${ROUTES.health}`,
  `POST ${ROUTES.pair}`,
  // The share id is the credential (128 random bits, expires).
  'GET /s/:shareId',
  'GET /s/:shareId/:file',
  'GET /static/model-viewer.min.js',
  // Signed code; the phone checks the signature.
  `GET ${ROUTES.otaManifest}`,
  `GET ${ROUTES.otaBundles}/*`,
  // Mock mode only, and only from this Mac (see the route).
  'GET /__e2e/pairing-code',
]);

const FILE_ROUTE = `${API_PREFIX}/models/:id/files/:kind`;
/** App builds before 1.2 put the token in these addresses; newer ones send a header or a ticket. */
const QUERY_TOKEN_ROUTES: ReadonlySet<string> = new Set([`GET ${ROUTES.jobsSocket}`, `GET ${FILE_ROUTE}`, 'GET /viewer/:id']);

/** One model, read-only: its 3D page and its files. */
const TICKET_ROUTES: ReadonlySet<string> = new Set([`GET ${FILE_ROUTE}`, 'GET /viewer/:id']);

/** Same Mac (Detox and its simulators), not another device on the Wi-Fi. */
const isLoopback = (ip: string) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

/** Live-update sockets at once: a few phones, a few reconnects. */
const MAX_SOCKETS = 32;

/** JPEG (FF D8 FF) or PNG (89 50 4E 47 0D 0A 1A 0A) by the file's first bytes. */
export async function isJpegOrPng(file: string): Promise<boolean> {
  const handle = await fs.open(file, 'r');
  try {
    const head = Buffer.alloc(8);
    const {bytesRead} = await handle.read(head, 0, 8, 0);
    if (bytesRead >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return true;
    return bytesRead === 8 && head.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  } finally {
    await handle.close();
  }
}

export async function buildApp(deps: AppDeps) {
  const {config, engines, pairing} = deps;
  const captures = new CaptureStore(config.dataDir);
  const models = new ModelStore(config.dataDir);
  const shares = new ShareStore(config.dataDir);
  const ota = new OtaService(config.otaDir);
  const tmpDir = path.join(config.dataDir, 'tmp');
  await ensureDir(tmpDir);
  await ensureDir(ota.bundlesDir);

  // One heavy job at a time; evict other models from unified memory first.
  const queue = new JobQueue({
    beforeJob: async kind => {
      await engines.assistant.unload();
      if (kind === 'photogrammetry') await engines.imageTo3d.free();
    },
    afterJob: async kind => {
      if (kind === 'image-to-3d') await engines.imageTo3d.free();
    },
  });

  const tickets = new FileTickets();
  const app = Fastify({
    logger: deps.logger ?? false,
    bodyLimit: 1024 * 1024,
    // A sender that trickles bytes can't hold a connection forever (a 40 MB photo needs well under this).
    requestTimeout: 5 * 60_000,
  });
  app.server.maxConnections = 256;
  await app.register(multipart, {limits: {fileSize: config.maxPhotoBytes, files: 1, fields: 10}});
  // Phones only listen on this socket, so anything big coming in is not ours.
  await app.register(websocket, {options: {maxPayload: 1024}});
  await app.register(fastifyStatic, {
    root: ota.bundlesDir,
    prefix: `${ROUTES.otaBundles}/`,
    // <app>/<version>/<platform>/… never changes once released.
    immutable: true,
    maxAge: '365d',
    decorateReply: false,
  });

  app.setErrorHandler((err: Error & {statusCode?: number; code?: string}, _req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status === 500) {
      // Details (file paths, stack) stay in this Mac's terminal.
      app.log.error(err);
      if (!deps.logger) console.error('[gateway]', err);
      return reply.status(500).send({error: 'internal_error', message: 'Something went wrong on your Mac. The gateway terminal shows the details.'});
    }
    return reply.status(status).send({error: err.code && typeof err.code === 'string' ? err.code.toLowerCase() : 'error', message: err.message});
  });

  // Hardening on every response: no MIME sniffing, no framing, no address leaked to other sites.
  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
  });

  // ---- auth: locked unless listed in PUBLIC_ROUTES ------------------------------
  app.addHook('onRequest', async (req, reply) => {
    const pattern = req.routeOptions.url;
    if (!pattern) return; // no such route: the 404 handler answers
    const route = `${req.method === 'HEAD' ? 'GET' : req.method} ${pattern}`;
    // The app is not a web page, so it never sends Origin with a write. A browser always
    // does: this stops a website from guessing pairing codes through a visitor's browser.
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== undefined) {
      return reply.status(403).send({error: 'forbidden', message: 'Requests from web pages are not allowed.'});
    }
    if (PUBLIC_ROUTES.has(route)) return;
    if (TICKET_ROUTES.has(route) && tickets.verify((req.query as {ticket?: unknown}).ticket, (req.params as {id: string}).id)) return;
    if (!(await pairing.verify(tokenOf(req, route)))) {
      return reply.status(401).send({error: 'unauthorized', message: 'Pair this phone with the gateway first.'});
    }
  });
  const tokenOf = (req: FastifyRequest, route: string) => bearerToken(req.headers) ?? (QUERY_TOKEN_ROUTES.has(route) ? queryToken(req.query) : null);

  // ---- health -----------------------------------------------------------------
  // Asking costs three local calls, and this route is public: everyone shares one answer for a moment.
  const serviceStates = async (): Promise<HealthResponse['services']> => {
    const [ollama, comfyui, objectCapture] = await Promise.all([
      engines.assistant.state(),
      engines.imageTo3d.state(),
      engines.photogrammetry.state(),
    ]);
    return {ollama, comfyui, objectCapture};
  };
  let probed: {at: number; services: Promise<HealthResponse['services']>} | null = null;
  app.get(ROUTES.health, async (): Promise<HealthResponse> => {
    if (!probed || Date.now() - probed.at > 2000) probed = {at: Date.now(), services: serviceStates()};
    return {
      ok: true,
      name: config.name,
      version: config.version,
      time: new Date().toISOString(),
      services: await probed.services,
      ollamaModel: engines.assistant.model,
      busy: queue.busy,
    };
  });

  // ---- pairing ------------------------------------------------------------------
  app.post<{Body: PairRequest}>(ROUTES.pair, {
    schema: {
      body: {
        type: 'object',
        required: ['code', 'deviceName', 'deviceId'],
        properties: {code: {type: 'string', maxLength: 16}, deviceName: {type: 'string', maxLength: 80}, deviceId: {type: 'string', maxLength: 120}},
      },
    },
    handler: async (req, reply) => {
      const result = await pairing.pair(req.body.code, req.body.deviceId, req.body.deviceName, req.ip);
      if ('error' in result) {
        return reply
          .status(result.error === 'rate-limited' ? 429 : 401)
          .send({error: result.error, message: result.error === 'rate-limited' ? 'Too many attempts, wait a minute.' : 'Invalid pairing code'});
      }
      return {token: result.token, gatewayName: config.name};
    },
  });

  /** "Unpair" on the phone: its token stops working here, right away. */
  app.delete(ROUTES.pair, async (req, reply) => {
    await pairing.revokeToken(bearerToken(req.headers)!);
    for (const drop of [...liveSockets]) drop();
    return reply.status(204).send();
  });

  // ---- captures -----------------------------------------------------------------
  app.post<{Body: {mode: CaptureMode; title?: string}}>(ROUTES.captures, {
    schema: {
      body: {
        type: 'object',
        required: ['mode'],
        properties: {mode: {enum: ['photogrammetry', 'single-image', 'multi-view']}, title: {type: 'string', maxLength: 80}},
      },
    },
    handler: async req => {
      const meta = await captures.create(req.body.mode, req.body.title);
      return {captureId: meta.id};
    },
  });

  /**
   * Streams the multipart `photo` to a temp file; returns it with the text fields.
   * The declared type is the client's word only, so the file's own signature must
   * say JPEG or PNG too: nothing else reaches sips, ComfyUI or Object Capture.
   * On any failure the temp file is removed (no disk filling with rejected uploads).
   */
  async function readPhoto(req: FastifyRequest): Promise<{temp: string; fields: Record<string, string>}> {
    const fields: Record<string, string> = {};
    let temp: string | null = null;
    try {
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          if (!/^image\/(jpeg|png)$/.test(part.mimetype)) throw httpError(415, 'unsupported_media_type', 'Only JPEG/PNG photos are accepted');
          if (temp) throw httpError(400, 'too_many_files', 'Send one photo per request');
          temp = path.join(tmpDir, `${shortId('up')}.jpg`);
          await pipeline(part.file, createWriteStream(temp));
          if (part.file.truncated) throw httpError(413, 'too_large', 'Photo is too large');
        } else {
          fields[part.fieldname] = String(part.value);
        }
      }
      // Detox builds run on simulators without camera files: mock mode accepts base64.
      if (!temp && config.mock && fields.photo_b64) {
        temp = path.join(tmpDir, `${shortId('up')}.jpg`);
        await fs.writeFile(temp, Buffer.from(fields.photo_b64, 'base64'));
      }
      if (!temp) throw httpError(400, 'missing_photo', 'Multipart field "photo" is required');
      if (!config.mock && !(await isJpegOrPng(temp))) throw httpError(415, 'unsupported_media_type', 'That file is not a JPEG or PNG photo');
      return {temp, fields};
    } catch (e) {
      if (temp) await fs.rm(temp, {force: true});
      throw e;
    }
  }

  app.post<{Params: {id: string}}>(`${API_PREFIX}/captures/:id/photos`, async req => {
    const {temp, fields} = await readPhoto(req);
    const index = Number(fields.index ?? 0);
    try {
      if (!Number.isInteger(index) || index < 0 || index > 999) throw httpError(400, 'bad_index', 'index must be a whole number 0–999');
      return await captures.addPhoto(req.params.id, temp, index, fields.sha256);
    } catch (e) {
      await fs.rm(temp, {force: true}); // addPhoto moves the file on success only
      throw e;
    }
  });

  app.post<{Params: {id: string}; Body: BuildRequest | undefined}>(`${API_PREFIX}/captures/:id/build`, async (req, reply) => {
    const meta = await captures.get(req.params.id);
    if (!meta) throw httpError(404, 'not_found', 'Capture not found');
    const min = meta.mode === 'photogrammetry' ? (deps.minPhotogrammetryPhotos ?? 8) : meta.mode === 'multi-view' ? 4 : 1;
    if (meta.photos.length < min) throw httpError(409, 'not_enough_photos', `Need at least ${min} photos, got ${meta.photos.length}.`);
    // Multi-view photos arrive in Hunyuan3D-2mv's order: front, left, back, right (index 0–3).
    const ordered = [...meta.photos].sort((a, b) => a.index - b.index).map(p => p.file);
    const title = req.body?.title?.trim() || meta.title;
    const kind = meta.mode === 'photogrammetry' ? 'photogrammetry' : 'image-to-3d';
    const firstPhoto = ordered[0]!;
    if (queue.full) throw httpError(429, 'queue_full', 'Your Mac already has several builds waiting. Try again when one finishes.');

    const job = queue.enqueue(meta.id, kind, async ({job: j, report, signal}) => {
      const workDir = path.join(config.dataDir, 'work', j.jobId);
      await ensureDir(workDir);
      try {
        const onProgress = (fraction: number, stage: string) =>
          report(fraction >= 0 ? {progress: fraction * 0.95, stage} : {stage});
        const out =
          kind === 'photogrammetry'
            ? await engines.photogrammetry.reconstruct(captures.photosDir(meta.id), workDir, onProgress, signal)
            : meta.mode === 'multi-view'
              ? await engines.imageTo3d.generateMultiView({front: ordered[0]!, left: ordered[1]!, back: ordered[2]!, right: ordered[3]!}, workDir, onProgress, signal)
              : await engines.imageTo3d.generate(firstPhoto, workDir, onProgress, signal);
        report({progress: 0.97, stage: 'Saving model'});
        const model = await models.add({
          title,
          kind,
          sourcePhotos: meta.photos.length,
          files: {
            glb: out.glb,
            arGlb: 'arGlb' in out ? (out.arGlb as string | undefined) : undefined,
            usdz: 'usdz' in out ? (out.usdz as string | undefined) : undefined,
            thumbnail: firstPhoto,
          },
        });
        return {modelId: model.id};
      } finally {
        await fs.rm(workDir, {recursive: true, force: true});
      }
    });
    return reply.status(202).send({job});
  });

  // ---- jobs + live events -------------------------------------------------------------
  app.get<{Params: {id: string}}>(`${API_PREFIX}/jobs/:id`, async req => {
    const job = queue.get(req.params.id);
    if (!job) throw httpError(404, 'not_found', 'Job not found');
    return job;
  });

  app.delete<{Params: {id: string}}>(`${API_PREFIX}/jobs/:id`, async (req, reply) => {
    if (!queue.cancel(req.params.id)) throw httpError(409, 'not_cancellable', 'Job is not running');
    return reply.status(204).send();
  });

  /** 200 while this phone is paired (else the check above answers 401): lets the app notice it was removed. */
  app.get(ROUTES.pair, async (): Promise<{paired: true}> => ({paired: true}));

  /** One entry per open socket: closes it if its phone is no longer paired. */
  const liveSockets = new Set<() => void>();
  app.get(ROUTES.jobsSocket, {websocket: true}, (socket, req) => {
    if (liveSockets.size >= MAX_SOCKETS) return socket.close(1013, 'Too many connections');
    const token = bearerToken(req.headers) ?? queryToken(req.query);
    const send = (event: GatewayEvent) => socket.readyState === socket.OPEN && socket.send(JSON.stringify(event));
    const dropIfUnpaired = () => {
      if (!pairing.isPaired(token)) socket.close(4401, 'Unpaired');
    };
    send({type: 'hello', gatewayName: config.name});
    for (const job of queue.list()) if (job.state === 'queued' || job.state === 'running') send({type: 'job', job});
    // One after the other: checking may read devices.json (a phone removed with `pnpm devices`),
    // and updates must still arrive in order.
    let sending: Promise<unknown> = Promise.resolve();
    const onUpdate = (job: JobStatus) => {
      sending = sending
        .then(() => pairing.verify(token))
        .then(paired => (paired ? send({type: 'job', job}) : socket.close(4401, 'Unpaired')))
        .catch(() => undefined);
    };
    queue.on('update', onUpdate);
    liveSockets.add(dropIfUnpaired);
    socket.on('close', () => {
      queue.off('update', onUpdate);
      liveSockets.delete(dropIfUnpaired);
    });
  });

  // ---- models ---------------------------------------------------------------------------
  app.get(ROUTES.models, async () => ({models: await models.list()}));

  app.get<{Params: {id: string}}>(`${API_PREFIX}/models/:id`, async req => {
    const model = await models.get(req.params.id);
    if (!model) throw httpError(404, 'not_found', 'Model not found');
    return model;
  });

  /** A ticket for this model's files, for addresses handed to other apps (AR viewers). */
  app.get<{Params: {id: string}}>(`${API_PREFIX}/models/:id/ticket`, async (req, reply): Promise<FileTicketResponse> => {
    if (!(await models.get(req.params.id))) throw httpError(404, 'not_found', 'Model not found');
    reply.header('cache-control', 'no-store');
    return tickets.issue(req.params.id);
  });

  app.get<{Params: {id: string; kind: string}}>(FILE_ROUTE, async (req, reply) => {
    const kind = req.params.kind as ModelFileKind;
    const model = await models.get(req.params.id);
    if (!model || !Object.hasOwn(CONTENT_TYPES, kind) || !model.files[kind]) throw httpError(404, 'not_found', 'File not found');
    const file = models.filePath(model.id, kind);
    reply.header('content-type', CONTENT_TYPES[kind]).header('cache-control', 'private, max-age=31536000, immutable');
    reply.header('x-content-sha256', model.files[kind]!.sha256);
    return reply.send(createReadStream(file));
  });

  app.delete<{Params: {id: string}}>(`${API_PREFIX}/models/:id`, async (req, reply) => {
    if (!(await models.remove(req.params.id))) throw httpError(404, 'not_found', 'Model not found');
    await shares.revokeAll(req.params.id);
    return reply.status(204).send();
  });

  // ---- view-only share links (same Wi-Fi) ------------------------------------------
  app.post<{Params: {id: string}; Body: ShareLinkRequest | undefined}>(`${API_PREFIX}/models/:id/shares`, {
    schema: {body: {type: ['object', 'null'], properties: {ttlHours: {type: 'number', minimum: 1, maximum: 168}}, additionalProperties: false}},
    handler: async (req): Promise<ShareLinkResponse> => {
      const model = await models.get(req.params.id);
      if (!model) throw httpError(404, 'not_found', 'Model not found');
      const {shareId, expiresAt} = await shares.create(model.id, req.body?.ttlHours);
      return {shareId, path: ROUTES.sharedViewer(shareId), expiresAt};
    },
  });

  app.delete<{Params: {id: string}}>(`${API_PREFIX}/models/:id/shares`, async (req, reply) => {
    if (!(await models.get(req.params.id))) throw httpError(404, 'not_found', 'Model not found');
    await shares.revokeAll(req.params.id);
    return reply.status(204).send();
  });

  /** The 3D page, locked down to its own script and files (see viewerCsp). */
  const sendViewer = (reply: FastifyReply, opts: Omit<Parameters<typeof viewerHtml>[0], 'nonce'>) => {
    const nonce = randomBytes(16).toString('base64');
    reply.header('content-type', 'text/html; charset=utf-8').header('cache-control', 'no-store').header('content-security-policy', viewerCsp(nonce));
    return viewerHtml({...opts, nonce});
  };

  // Public: the share id is the credential. Read-only, one model, no API access.
  const sharedModel = async (shareId: string) => {
    const modelId = isShareId(shareId) ? await shares.resolve(shareId) : null;
    const model = modelId ? await models.get(modelId) : null;
    if (!model) throw httpError(404, 'not_found', 'This link has expired or was revoked.');
    return model;
  };
  app.get<{Params: {shareId: string}}>('/s/:shareId', async (req, reply) => {
    const model = await sharedModel(req.params.shareId);
    const base = ROUTES.sharedViewer(req.params.shareId);
    return sendViewer(reply, {title: model.title, glbUrl: `${base}/model.glb`, usdzUrl: model.files.usdz ? `${base}/model.usdz` : null});
  });
  app.get<{Params: {shareId: string; file: string}}>('/s/:shareId/:file', async (req, reply) => {
    const model = await sharedModel(req.params.shareId);
    const kind = req.params.file === 'model.glb' ? 'glb' : req.params.file === 'model.usdz' ? 'usdz' : null;
    if (!kind || !model.files[kind]) throw httpError(404, 'not_found', 'File not found');
    reply.header('content-type', CONTENT_TYPES[kind]).header('cache-control', 'no-store');
    reply.header('content-disposition', `inline; filename="${model.title.replace(/[^\w .-]+/g, '_').slice(0, 60) || 'model'}.${kind}"`);
    return reply.send(createReadStream(models.filePath(model.id, kind)));
  });

  // ---- local LLM assistant (Ollama) ---------------------------------------------
  app.post(ROUTES.assistDescribe, async (req: FastifyRequest) => {
    // 8 GB unified memory: never load the LLM while a 3D job owns the memory.
    if (queue.busy) throw httpError(409, 'busy', 'Your Mac is building a model right now — ask again when it finishes.');
    const {temp, fields} = await readPhoto(req);
    const image = await fs.readFile(temp);
    await fs.rm(temp, {force: true});
    try {
      return await engines.assistant.describe(image.toString('base64'), parseAssistContext(fields.context));
    } catch (e) {
      throw httpError(503, 'assistant_unavailable', e instanceof Error ? e.message : String(e));
    }
  });

  // ---- 3D viewer page for the Gallery WebView ----------------------------------------
  const modelViewerJs =
    deps.modelViewerJs ?? createRequire(path.join(process.cwd(), 'package.json')).resolve('@google/model-viewer/dist/model-viewer.min.js');
  app.get('/static/model-viewer.min.js', async (_req, reply) =>
    reply.header('content-type', 'text/javascript; charset=utf-8').header('cache-control', 'public, max-age=86400').send(createReadStream(modelViewerJs)),
  );

  app.get<{Params: {id: string}; Querystring: {embed?: string; ticket?: string}}>('/viewer/:id', async (req, reply) => {
    const model = await models.get(req.params.id);
    if (!model) throw httpError(404, 'not_found', 'Model not found');
    // Files are served as immutable, so the URL carries the file's hash: a re-processed model gets a new URL.
    // The page gets a ticket for this one model, never the phone's token.
    // Opened with a ticket: the page keeps that one, so a ticket can't be renewed by loading the page.
    const ticket = tickets.verify(req.query.ticket, model.id) ? req.query.ticket! : tickets.issue(model.id).ticket;
    const file = (kind: ModelFileKind) => `${ROUTES.modelFile(model.id, kind)}?v=${model.files[kind]?.sha256.slice(0, 12) ?? ''}&ticket=${ticket}`;
    return sendViewer(reply, {
      title: model.title,
      glbUrl: file('glb'),
      usdzUrl: model.files.usdz ? file('usdz') : null,
      embed: req.query.embed === '1',
    });
  });

  // ---- Detox helpers (mock mode only: never exposed on a real gateway) -----------
  if (config.mock) {
    app.get('/__e2e/pairing-code', async req => {
      if (!isLoopback(req.ip)) throw httpError(404, 'not_found', 'Not found');
      return {code: pairing.currentCode()};
    });
  }

  // ---- OTA manifest for mini apps -------------------------------------------------------
  app.get<{Querystring: {platform?: string; host?: string; device?: string}}>(ROUTES.otaManifest, async req => {
    const platform = req.query.platform;
    if (platform !== 'ios' && platform !== 'android') throw httpError(400, 'bad_platform', 'platform must be ios or android');
    const host = req.headers.host ?? '';
    if (!/^[A-Za-z0-9.-]+(:\d{1,5})?$|^\[[0-9A-Fa-f:.]+\](:\d{1,5})?$/.test(host)) throw httpError(400, 'bad_host', 'Bad Host header');
    const baseUrl = `${req.protocol}://${host}`;
    return ota.manifest({platform: platform as OtaPlatform, hostVersion: req.query.host ?? '0.0.0', deviceId: req.query.device ?? 'anonymous', baseUrl});
  });

  return {app, queue, captures, models};
}
