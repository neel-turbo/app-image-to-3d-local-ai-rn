import {ROUTES, type AssistResponse, type BuildRequest, type BuildResponse, type CaptureMode, type CreateCaptureResponse, type GatewayEvent, type HealthResponse, type JobStatus, type ModelListResponse, type ModelSummary, type PairResponse, type ShareLinkResponse, type UploadPhotoResponse} from '@threed/contracts';
import type {GatewayPort, GatewayTarget} from '@threed/store';
import {request, type FetchLike} from './http';
import {subscribeEvents, type SocketFactory} from './socket';

export interface GatewayClientOptions {
  fetch?: FetchLike;
  createSocket?: SocketFactory;
  /** Uploads of 12 MP JPEGs over Wi-Fi can take a while. */
  uploadTimeoutMs?: number;
  /**
   * Detox/simulator builds only: return base64 JPEG bytes for a path, sent as
   * the `photo_b64` field (accepted by the gateway in mock mode only).
   */
  inlinePhoto?: (path: string) => string | null;
}

const toFileUri = (path: string) => (path.startsWith('file://') ? path : `file://${path}`);

/** HTTP/WebSocket adapter for the Mac gateway; implements the store's GatewayPort. */
export function createGatewayClient(options: GatewayClientOptions = {}): GatewayPort {
  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const url = (t: GatewayTarget, path: string) => `${t.baseUrl}${path}`;
  const tokenParam = (t: GatewayTarget) => (t.token ? `?token=${encodeURIComponent(t.token)}` : '');
  const appendPhoto = (form: FormData, path: string, name: string) => {
    const inline = options.inlinePhoto?.(path);
    if (inline) form.append('photo_b64', inline);
    // React Native's FormData accepts {uri,name,type} and streams the file natively.
    else form.append('photo', {uri: toFileUri(path), name, type: 'image/jpeg'} as unknown as Blob);
  };

  return {
    health: t => request<HealthResponse>(fetchImpl, url(t, ROUTES.health), {timeoutMs: 3000}),

    pair: (t, code, deviceName, deviceId) =>
      request<PairResponse>(fetchImpl, url(t, ROUTES.pair), {method: 'POST', json: {code, deviceName, deviceId}}),

    async createCapture(t, mode: CaptureMode, title) {
      return request<CreateCaptureResponse>(fetchImpl, url(t, ROUTES.captures), {
        method: 'POST',
        token: t.token,
        json: {mode, title},
      });
    },

    async uploadPhoto(t, captureId, photo) {
      const form = new FormData();
      form.append('sha256', photo.sha256);
      form.append('index', String(photo.index));
      appendPhoto(form, photo.path, `shot-${photo.index}.jpg`);
      return request<UploadPhotoResponse>(fetchImpl, url(t, ROUTES.capturePhotos(captureId)), {
        method: 'POST',
        token: t.token,
        body: form,
        timeoutMs: options.uploadTimeoutMs ?? 60_000,
      });
    },

    async startBuild(t, captureId, req: BuildRequest) {
      const res = await request<BuildResponse>(fetchImpl, url(t, ROUTES.captureBuild(captureId)), {
        method: 'POST',
        token: t.token,
        json: req,
      });
      return res.job;
    },

    getJob: (t, jobId) => request<JobStatus>(fetchImpl, url(t, ROUTES.job(jobId)), {token: t.token}),

    subscribe: (t, onEvent: (event: GatewayEvent) => void) =>
      subscribeEvents(`${t.baseUrl.replace(/^http/, 'ws')}${ROUTES.jobsSocket}${tokenParam(t)}`, onEvent, options.createSocket),

    async listModels(t): Promise<ModelSummary[]> {
      const res = await request<ModelListResponse>(fetchImpl, url(t, ROUTES.models), {token: t.token});
      return res.models;
    },

    async deleteModel(t, modelId) {
      await request<unknown>(fetchImpl, url(t, ROUTES.model(modelId)), {method: 'DELETE', token: t.token});
    },

    async describePhoto(t, path, context): Promise<AssistResponse> {
      const form = new FormData();
      // Before the file part so the gateway has it without buffering the photo.
      if (context) form.append('context', JSON.stringify(context));
      appendPhoto(form, path, 'assist.jpg');
      // Vision LLMs on an 8 GB Mac can take a while on first load.
      return request<AssistResponse>(fetchImpl, url(t, ROUTES.assistDescribe), {
        method: 'POST',
        token: t.token,
        body: form,
        timeoutMs: 120_000,
      });
    },

    async createShareLink(t, modelId, ttlHours) {
      const res = await request<ShareLinkResponse>(fetchImpl, url(t, ROUTES.modelShares(modelId)), {
        method: 'POST',
        token: t.token,
        json: ttlHours ? {ttlHours} : {},
      });
      return {url: url(t, res.path), expiresAt: res.expiresAt};
    },

    async revokeShareLinks(t, modelId) {
      await request<unknown>(fetchImpl, url(t, ROUTES.modelShares(modelId)), {method: 'DELETE', token: t.token});
    },

    viewerUrl: (t, modelId) => `${url(t, ROUTES.viewer(modelId))}${tokenParam(t)}`,
    fileUrl: (t, modelId, kind) => `${url(t, ROUTES.modelFile(modelId, kind))}${tokenParam(t)}`,
  };
}
