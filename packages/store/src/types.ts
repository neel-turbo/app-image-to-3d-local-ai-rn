import type {AssistResponse, CaptureMode, HealthResponse, JobStatus, ModelSummary, PairResponse, UploadPhotoResponse, BuildRequest, GatewayEvent} from '@threed/contracts';

/** Result of the native C++ analysis (mirror of the Turbo Module spec). */
export interface PhotoMetrics {
  width: number;
  height: number;
  sharpness: number;
  meanLuma: number;
  clippedHighlights: number;
  clippedShadows: number;
  contrast: number;
  hash: string;
  quality: number;
  issue: PhotoIssue | string;
}

export type PhotoIssue = 'ok' | 'blurry' | 'too-dark' | 'overexposed' | 'low-contrast' | 'unreadable';
export type OverlapAdvice = 'too-similar' | 'good' | 'too-far' | 'invalid';

export interface ShotComparison {
  distance: number;
  advice: OverlapAdvice | string;
}

/** Options for the native processSubject() (mirror of the Turbo Module spec). */
export interface NativeSubjectOptions {
  maskPath?: string;
  hintX?: number;
  hintY?: number;
  hintWidth?: number;
  hintHeight?: number;
  hintUpright?: boolean;
  previewPath?: string;
  previewMaxSide?: number;
  aiPath?: string;
  aiSize?: number;
  padding?: number;
}

/** Result of the native processSubject() (mirror of the Turbo Module spec). */
export interface NativeSubjectResult {
  found: boolean;
  source: string;
  areaFraction: number;
  x: number;
  y: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  touchesLeft: boolean;
  touchesRight: boolean;
  touchesTop: boolean;
  touchesBottom: boolean;
  components: number;
  orientation: number;
  previewPath: string;
  aiPath: string;
  ms: number;
  error: string;
}

/** Result of the platform subject segmenter (mirror of @threed/native-vision). */
export interface SegmentationResult {
  engine: string;
  found: boolean;
  width: number;
  height: number;
  hintX: number;
  hintY: number;
  hintWidth: number;
  hintHeight: number;
  ms: number;
  error: string;
}

export type {AssistResponse, CaptureMode, HealthResponse, JobStatus, ModelSummary, PairResponse, UploadPhotoResponse, BuildRequest, GatewayEvent};
