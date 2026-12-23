/**
 * Ports (hexagonal architecture). The store and its thunks only depend on these
 * interfaces; concrete adapters live in their own packages:
 *   MathPort       -> @threed/native-math (C++ Turbo Module)
 *   SegmenterPort  -> @threed/native-vision (Apple Vision / ML Kit)
 *   GatewayPort    -> @threed/local-link (HTTP + WebSocket to the Mac)
 *   AnalyticsPort  -> @threed/analytics (Firebase + Datadog)
 *   KeyValueStorage-> AsyncStorage
 * Tests inject fakes, so every thunk is unit-testable without native code.
 */
import type {AssistContext, AssistResponse, BuildRequest, CaptureMode, GatewayEvent, HealthResponse, JobStatus, ModelFileKind, ModelSummary, PairResponse, UploadPhotoResponse} from '@threed/contracts';
import type {NativeSubjectOptions, NativeSubjectResult, PhotoMetrics, SegmentationResult, ShotComparison} from './types';

export interface MathPort {
  analyzePhoto(path: string, maxDimension?: number): Promise<PhotoMetrics>;
  compareShots(previousHash: string, nextHash: string): ShotComparison;
  sha256File(path: string): Promise<string>;
  /** Optional so an older shell binary (without the C++ subject code) keeps working. */
  processSubject?(photoPath: string, options: NativeSubjectOptions): Promise<NativeSubjectResult>;
}

/** Platform ML that writes a subject mask PNG for a photo (stored orientation). */
export interface SegmenterPort {
  /** 'apple-vision' | 'mlkit' | 'none' | 'fake' */
  readonly engine: string;
  segment(photoPath: string, maskPath: string, maxSide?: number): Promise<SegmentationResult>;
}

export interface GatewayTarget {
  baseUrl: string;
  token: string | null;
}

export interface GatewayPort {
  health(target: GatewayTarget): Promise<HealthResponse>;
  pair(target: GatewayTarget, code: string, deviceName: string, deviceId: string): Promise<PairResponse>;
  createCapture(target: GatewayTarget, mode: CaptureMode, title?: string): Promise<{captureId: string}>;
  uploadPhoto(target: GatewayTarget, captureId: string, photo: {path: string; sha256: string; index: number}): Promise<UploadPhotoResponse>;
  startBuild(target: GatewayTarget, captureId: string, request: BuildRequest): Promise<JobStatus>;
  getJob(target: GatewayTarget, jobId: string): Promise<JobStatus>;
  subscribe(target: GatewayTarget, onEvent: (event: GatewayEvent) => void): () => void;
  listModels(target: GatewayTarget): Promise<ModelSummary[]>;
  deleteModel(target: GatewayTarget, modelId: string): Promise<void>;
  /** Asks the Mac's local vision LLM about one photo; `context` makes the advice mode-specific. */
  describePhoto(target: GatewayTarget, path: string, context?: AssistContext): Promise<AssistResponse>;
  /** True while the Mac still knows this phone; false once it was removed there. Rejects when unreachable. */
  checkPairing(target: GatewayTarget): Promise<boolean>;
  /** Makes the token useless on the Mac too (the app only forgets it locally). */
  unpair(target: GatewayTarget): Promise<void>;
  /** A model file for requests this app makes itself (images, downloads): the token travels in a header. */
  fileSource(target: GatewayTarget, modelId: string, kind: ModelFileKind): {uri: string; headers: Record<string, string>};
  /**
   * Addresses for the 3D page and for other apps (AR viewers). They carry a ticket
   * that opens this one model for an hour or two — never the token, because these
   * addresses end up in the Google app, in Safari and in their histories.
   */
  modelLinks(target: GatewayTarget, modelId: string): Promise<{viewer: string; file(kind: ModelFileKind): string}>;
  /**
   * A view-only link to one model that anyone on the same Wi-Fi can open in a
   * browser (no app, no pairing), expiring after `ttlHours` (default 24).
   * Optional: shells older than 1.1 don't have it (mini apps check before use).
   */
  createShareLink?(target: GatewayTarget, modelId: string, ttlHours?: number): Promise<{url: string; expiresAt: string}>;
  revokeShareLinks?(target: GatewayTarget, modelId: string): Promise<void>;
}

export type ShareOutcome = 'shared' | 'dismissed';

/** The phone's share sheet (AirDrop, Messages, WhatsApp, Mail, Files, Drive…). */
export interface SharePort {
  /** False when this app build has no native file-sharing module: only links can be shared. */
  readonly canShareFiles: boolean;
  /** Downloads `url` (sending `headers`) into the app cache as `filename`, then opens the share sheet with that file. */
  shareFile(opts: {url: string; headers?: Record<string, string>; filename: string; mimeType: string; title: string; message?: string}): Promise<ShareOutcome>;
  /** Writes a base64 PNG to the cache and shares it as an image. */
  shareImage(opts: {base64: string; filename: string; title: string; message?: string}): Promise<ShareOutcome>;
  shareLink(opts: {title: string; message: string; url: string}): Promise<ShareOutcome>;
}

/** Photos chosen from the phone's gallery, copied into the app cache. */
export interface PickedPhotos {
  /** Plain file paths (no file:// scheme) to JPEG or PNG files. */
  paths: string[];
  /** Picked files the app can't read (e.g. GIF, WebP). */
  skipped: number;
}

/** The system photo picker (Photos on iOS, Photo Picker on Android). */
export interface PhotoPickerPort {
  /** Resolves with no paths if the user cancels. */
  pick(opts: {limit: number}): Promise<PickedPhotos>;
}

export type AnalyticsParams = Record<string, string | number | boolean | null | undefined>;

export interface AnalyticsPort {
  track(event: string, params?: AnalyticsParams): void;
  screen(name: string, params?: AnalyticsParams): void;
  error(message: string, context?: AnalyticsParams): void;
  identify(userId: string, traits?: AnalyticsParams): void;
  setConsent(granted: boolean): void;
}

export interface DiscoveredGateway {
  name: string;
  url: string;
}

export interface DiscoveryPort {
  discover(timeoutMs: number): Promise<DiscoveredGateway[]>;
}

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

/** The phone's own vault for secrets (iOS Keychain, Android Keystore). Holds one secret. */
export interface SecretStore {
  /** The secret and what it belongs to (the Mac's address), or null. */
  get(): Promise<{owner: string; secret: string} | null>;
  set(owner: string, secret: string): Promise<void>;
  clear(): Promise<void>;
}

export interface AppServices {
  math: MathPort;
  gateway: GatewayPort;
  analytics: AnalyticsPort;
  discovery?: DiscoveryPort;
  /** Absent on devices/builds without on-device segmentation (C++ fallback is used). */
  segmenter?: SegmenterPort | null;
  /** Absent on shells older than 1.1: mini apps fall back to React Native's text Share. */
  share?: SharePort | null;
  /** Absent on shells without a photo picker: only the camera can add photos. */
  photoPicker?: PhotoPickerPort | null;
  /** Injected so tests are deterministic. */
  now?: () => number;
  randomId?: () => string;
}

export const noopAnalytics: AnalyticsPort = {
  track: () => {},
  screen: () => {},
  error: () => {},
  identify: () => {},
  setConsent: () => {},
};
