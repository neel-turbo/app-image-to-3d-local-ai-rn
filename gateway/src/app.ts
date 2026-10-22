import {createReadStream, createWriteStream} from 'node:fs';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import Fastify, {type FastifyRequest} from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import {
  API_PREFIX,
  ROUTES,
  type BuildRequest,
  type CaptureMode,
  type GatewayEvent,
  type HealthResponse,
  type JobStatus,
  type ModelFileKind,
  type OtaPlatform,
  type PairRequest,
  type ShareLinkRequest,
  type ShareLinkResponse,
} from '@threed/contracts';
import {extractToken, type PairingManager} from './auth';
import type {GatewayConfig} from './config';
import {JobQueue} from './jobs/queue';
import {OtaService} from './ota';
import type {Engines} from './services';
import {parseAssistContext} from './services/assistPrompt';
import {CaptureStore} from './storage/captures';
import {CONTENT_TYPES, ModelStore} from './storage/models';
import {isShareId, ShareStore} from './storage/shares';
import {ensureDir, isSafeId, shortId} from './util/fsx';
import {viewerHtml} from './viewer';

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

const PUBLIC_PATHS = new Set<string>([ROUTES.health, ROUTES.pair]);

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

  const app = Fastify({logger: deps.logger ?? false, bodyLimit: 1024 * 1024});
  await app.register(multipart, {limits: {fileSize: config.maxPhotoBytes, files: 1, fields: 10}});
  await app.register(websocket);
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
    if (status >= 500) app.log.error(err);
    reply.status(status).send({error: err.code && typeof err.code === 'string' ? err.code.toLowerCase() : 'error', message: err.message});
  });

  // Basic hardening on every response: no MIME sniffing, no framing by other sites.
  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
  });

  // ---- auth: everything under /api/v1 and /viewer needs a paired device ----
  app.addHook('onRequest', async (req, reply) => {
    const url = req.url.split('?')[0]!;
    const protectedPath = (url.startsWith(API_PREFIX) || url.startsWith('/viewer/')) && !PUBLIC_PATHS.has(url);
    if (!protectedPath) return;
    if (!(await pairing.verify(extractToken(req.headers, req.query as Record<string, unknown>)))) {
      reply.status(401).send({error: 'unauthorized', message: 'Pair this phone with the gateway first.'});
    }
  });

  // ---- health -----------------------------------------------------------------
  app.get(ROUTES.health, async (): Promise<HealthResponse> => {
    const [ollama, comfyui, objectCapture] = await Promise.all([
      engines.assistant.state(),
      engines.imageTo3d.state(),
      engines.photogrammetry.state(),
    ]);
    return {
      ok: true,
      name: config.name,
      version: config.version,
      time: new Date().toISOString(),
      services: {ollama, comfyui, objectCapture},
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

  app.get(ROUTES.jobsSocket, {websocket: true}, socket => {
    const send = (event: GatewayEvent) => socket.readyState === socket.OPEN && socket.send(JSON.stringify(event));
    send({type: 'hello', gatewayName: config.name});
    for (const job of queue.list()) if (job.state === 'queued' || job.state === 'running') send({type: 'job', job});
    const onUpdate = (job: JobStatus) => send({type: 'job', job});
    queue.on('update', onUpdate);
    socket.on('close', () => queue.off('update', onUpdate));
  });

  // ---- models ---------------------------------------------------------------------------
  app.get(ROUTES.models, async () => ({models: await models.list()}));

  app.get<{Params: {id: string}}>(`${API_PREFIX}/models/:id`, async req => {
    const model = await models.get(req.params.id);
    if (!model) throw httpError(404, 'not_found', 'Model not found');
    return model;
  });

  app.get<{Params: {id: string; kind: string}}>(`${API_PREFIX}/models/:id/files/:kind`, async (req, reply) => {
    const kind = req.params.kind as ModelFileKind;
    const model = await models.get(req.params.id);
    if (!model || !(kind in CONTENT_TYPES) || !model.files[kind]) throw httpError(404, 'not_found', 'File not found');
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
    reply.header('content-type', 'text/html; charset=utf-8').header('cache-control', 'no-store').header('referrer-policy', 'no-referrer');
    return viewerHtml({title: model.title, glbUrl: `${base}/model.glb`, usdzUrl: model.files.usdz ? `${base}/model.usdz` : null});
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

  app.get<{Params: {id: string}; Querystring: {token?: string; embed?: string}}>('/viewer/:id', async (req, reply) => {
    const model = isSafeId(req.params.id) ? await models.get(req.params.id) : null;
    if (!model) throw httpError(404, 'not_found', 'Model not found');
    // Files are served as immutable, so the URL carries the file's hash: a re-processed model gets a new URL.
    const q = (kind: ModelFileKind) =>
      `?v=${model.files[kind]?.sha256.slice(0, 12) ?? ''}${req.query.token ? `&token=${encodeURIComponent(req.query.token)}` : ''}`;
    reply.header('content-type', 'text/html; charset=utf-8').header('cache-control', 'no-store');
    return viewerHtml({
      title: model.title,
      glbUrl: `${ROUTES.modelFile(model.id, 'glb')}${q('glb')}`,
      usdzUrl: model.files.usdz ? `${ROUTES.modelFile(model.id, 'usdz')}${q('usdz')}` : null,
      embed: req.query.embed === '1',
    });
  });

  // ---- Detox helpers (mock mode only: never exposed on a real gateway) -----------
  if (config.mock) {
    app.get('/__e2e/pairing-code', async () => ({code: pairing.currentCode()}));
  }

  // ---- OTA manifest for mini apps -------------------------------------------------------
  app.get<{Querystring: {platform?: string; host?: string; device?: string}}>(ROUTES.otaManifest, async req => {
    const platform = req.query.platform;
    if (platform !== 'ios' && platform !== 'android') throw httpError(400, 'bad_platform', 'platform must be ios or android');
    const baseUrl = `${req.protocol}://${req.headers.host}`;
    return ota.manifest({platform: platform as OtaPlatform, hostVersion: req.query.host ?? '0.0.0', deviceId: req.query.device ?? 'anonymous', baseUrl});
  });

  return {app, queue, captures, models};
}
