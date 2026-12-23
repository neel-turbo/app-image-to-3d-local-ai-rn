/**
 * App <-> Mac gateway API contract. Imported by the mobile packages AND the
 * Node gateway, so a breaking change fails type-checking on both sides.
 */

export const GATEWAY_DEFAULT_PORT = 8787;
/** Advertised over mDNS/Bonjour as `_threed._tcp`. */
export const BONJOUR_SERVICE_TYPE = 'threed';
export const BONJOUR_PROTOCOL = 'tcp';
export const API_PREFIX = '/api/v1';
export const OTA_PREFIX = '/ota';
export const AUTH_HEADER = 'authorization';
export const PAIRING_CODE_LENGTH = 6;

export const ROUTES = {
  health: '/health',
  /** POST: pair with the code on the Mac's screen · GET: still paired? · DELETE: unpair this phone. */
  pair: `${API_PREFIX}/pair`,
  captures: `${API_PREFIX}/captures`,
  capturePhotos: (captureId: string) => `${API_PREFIX}/captures/${encodeURIComponent(captureId)}/photos`,
  captureBuild: (captureId: string) => `${API_PREFIX}/captures/${encodeURIComponent(captureId)}/build`,
  job: (jobId: string) => `${API_PREFIX}/jobs/${encodeURIComponent(jobId)}`,
  jobsSocket: `${API_PREFIX}/events`,
  models: `${API_PREFIX}/models`,
  model: (modelId: string) => `${API_PREFIX}/models/${encodeURIComponent(modelId)}`,
  modelFile: (modelId: string, file: ModelFileKind) =>
    `${API_PREFIX}/models/${encodeURIComponent(modelId)}/files/${file}`,
  /** GET: a short-lived ticket for this model's files, safe to put in an address (see FileTicketResponse). */
  modelTicket: (modelId: string) => `${API_PREFIX}/models/${encodeURIComponent(modelId)}/ticket`,
  viewer: (modelId: string) => `/viewer/${encodeURIComponent(modelId)}`,
  /** POST: create a view-only link · DELETE: revoke all links (paired device only). */
  modelShares: (modelId: string) => `${API_PREFIX}/models/${encodeURIComponent(modelId)}/shares`,
  /** Public, read-only viewer for a share link (anyone on the same network). */
  sharedViewer: (shareId: string) => `/s/${encodeURIComponent(shareId)}`,
  assistDescribe: `${API_PREFIX}/assist/describe`,
  otaManifest: `${OTA_PREFIX}/v1/manifest`,
  otaBundles: `${OTA_PREFIX}/bundles`,
} as const;

export type ServiceState = 'up' | 'down' | 'disabled';

export interface HealthResponse {
  ok: true;
  name: string;
  version: string;
  time: string;
  services: {ollama: ServiceState; comfyui: ServiceState; objectCapture: ServiceState};
  ollamaModel: string;
  /** Job currently holding the GPU/unified memory, if any. */
  busy: boolean;
}

export interface PairRequest {
  code: string;
  deviceName: string;
  deviceId: string;
}

export interface PairResponse {
  token: string;
  gatewayName: string;
}

/**
 * photogrammetry: a photo set (3 rings x 12) → Apple Object Capture.
 * single-image: one photo → Hunyuan3D-2 (AI guesses the hidden sides).
 * multi-view: four photos (front, left, back, right) → Hunyuan3D-2mv (AI sees every side).
 */
export type CaptureMode = 'photogrammetry' | 'single-image' | 'multi-view';

/** How the local AI judges a photo: every multi-view photo has the single-photo requirements. */
export type AssistMode = 'photogrammetry' | 'single-image';
export const assistModeFor = (mode: CaptureMode): AssistMode => (mode === 'photogrammetry' ? 'photogrammetry' : 'single-image');

export interface CreateCaptureRequest {
  mode: CaptureMode;
  title?: string;
}

export interface CreateCaptureResponse {
  captureId: string;
}

export interface UploadPhotoResponse {
  photoId: string;
  /** True when a photo with the same SHA-256 was already uploaded. */
  duplicate: boolean;
  count: number;
}

export type BuildDetail = 'preview' | 'reduced' | 'medium' | 'full';

export interface BuildRequest {
  detail?: BuildDetail;
  title?: string;
}

export type JobKind = 'photogrammetry' | 'image-to-3d';
export type JobState = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface JobStatus {
  jobId: string;
  captureId: string;
  kind: JobKind;
  state: JobState;
  /** 0..1 */
  progress: number;
  stage: string;
  message?: string;
  modelId?: string;
  queuePosition?: number;
  createdAt: string;
  updatedAt: string;
}

export interface BuildResponse {
  job: JobStatus;
}

export type GatewayEvent =
  | {type: 'hello'; gatewayName: string}
  | {type: 'job'; job: JobStatus}
  /** Made on the phone when the Mac closes the socket because this phone was removed. */
  | {type: 'unpaired'};

/** arGlb: a lighter copy (textures ≤ 2048 px) for Android AR, only when the main GLB keeps 4K textures. */
export type ModelFileKind = 'glb' | 'arGlb' | 'usdz' | 'thumbnail';

export interface ModelSummary {
  id: string;
  title: string;
  kind: JobKind;
  createdAt: string;
  sourcePhotos: number;
  tags: string[];
  files: Partial<Record<ModelFileKind, {sizeBytes: number; sha256: string}>>;
}

export interface ModelListResponse {
  models: ModelSummary[];
}

/** Problems the local AI may report (each mode allows a subset, see ASSIST_ISSUES). */
export type AssistIssue =
  | 'cut-off'
  | 'occluded'
  | 'multiple-objects'
  | 'flat-view'
  | 'blends-in'
  | 'transparent'
  | 'reflective'
  | 'thin-parts'
  | 'textureless'
  | 'plain-surface'
  | 'cluttered-background'
  | 'hard-shadows'
  | 'deformable';

/** Allowed issues per capture mode: what matters for image-to-3D vs. photogrammetry. */
export const ASSIST_ISSUES: Record<AssistMode, readonly AssistIssue[]> = {
  'single-image': ['cut-off', 'occluded', 'multiple-objects', 'flat-view', 'blends-in', 'transparent', 'reflective', 'thin-parts'],
  photogrammetry: ['reflective', 'transparent', 'textureless', 'plain-surface', 'cluttered-background', 'hard-shadows', 'thin-parts', 'deformable', 'multiple-objects'],
};

export type AssistViewAngle = 'front' | 'three-quarter' | 'side' | 'back' | 'top' | 'other';
export type AssistSuitability = 'good' | 'fair' | 'poor';
export type ImageEdge = 'left' | 'right' | 'top' | 'bottom';

/**
 * What the phone knows about the photo it asks about, sent as the multipart
 * field `context` (JSON) next to `photo`. Measurements come from the native
 * C++ analysis and on-device segmentation, so the model is told they're exact.
 */
export interface AssistContext {
  mode: AssistMode;
  /** Photo set: where the user is in the rings x perRing plan. */
  ring?: number;
  rings?: number;
  shotInRing?: number;
  perRing?: number;
  /** Usable photos so far. */
  shotsTaken?: number;
  measured?: {
    sharp?: boolean;
    exposure?: 'ok' | 'dark' | 'bright';
    texture?: 'ok' | 'low';
    objectFound?: boolean;
    /** Share of the photo covered by the object, 0..1. */
    objectArea?: number;
    /** Edges the object touches (cut off). */
    cutOff?: ImageEdge[];
    /** Separate blobs in the object mask (>= 3 means clutter). */
    objects?: number;
  };
}

/** POST multipart/form-data: `context` (AssistContext JSON, optional) + one `photo` file part (JPEG/PNG). */
export interface AssistResponse {
  objectName: string;
  tags: string[];
  /** At most 3 short, imperative tips for this object and mode. */
  tips: string[];
  /** Ollama's opinion on whether the object suits photogrammetry. */
  photogrammetryFriendly: boolean;
  reason: string;
  model: string;
  /** Added in gateway 1.1 (older gateways omit them). */
  mode?: AssistMode;
  suitability?: AssistSuitability;
  issues?: AssistIssue[];
  /** Single photo: the camera's view of the object. */
  viewAngle?: AssistViewAngle;
}

/** POST /models/:id/shares {ttlHours?} → a view-only link anyone on the same Wi-Fi can open. */
export interface ShareLinkRequest {
  /** 1 … 168 hours; default 24. */
  ttlHours?: number;
}
export interface ShareLinkResponse {
  shareId: string;
  /** Path on the gateway, e.g. /s/<id>; the phone prefixes its gateway URL. */
  path: string;
  expiresAt: string;
}

/**
 * GET /models/:id/ticket → goes into file addresses as `?ticket=`. Opens the
 * files of this one model, read-only, for one to two hours. Addresses handed to
 * other apps (Google's Scene Viewer, Quick Look) carry this, never the token.
 */
export interface FileTicketResponse {
  ticket: string;
  expiresAt: string;
}

export interface ApiError {
  error: string;
  message: string;
}
