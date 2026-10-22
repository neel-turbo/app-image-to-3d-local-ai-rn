/**
 * Codegen spec for the pure C++ Turbo Native Module.
 * The host app's `codegenConfig.jsSrcsDir` points at this folder, so the same
 * spec generates `ThreeDMathSpecsJSI.h` for iOS (CocoaPods) and Android (CMake).
 */
import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

export type PhotoMetrics = {
  /** Decoded size of the original photo. */
  width: number;
  height: number;
  /** Variance of Laplacian on a <= maxDimension luma copy (focus measure). */
  sharpness: number;
  meanLuma: number;
  clippedHighlights: number;
  clippedShadows: number;
  contrast: number;
  /** 64-bit difference hash as 16 hex chars, used for overlap checks. */
  hash: string;
  /** 0..1 combined score. */
  quality: number;
  /** 'ok' | 'blurry' | 'too-dark' | 'overexposed' | 'low-contrast' | 'unreadable' */
  issue: string;
};

export type ShotComparison = {
  /** Hamming distance 0..64, -1 if a hash is invalid. */
  distance: number;
  /** 'too-similar' | 'good' | 'too-far' | 'invalid' */
  advice: string;
};

/** Options for processSubject (all optional; numbers are normalised 0..1 where noted). */
export type SubjectOptions = {
  /** Grayscale PNG from the platform segmenter (Apple Vision / ML Kit). Empty → C++ fallback segmentation. */
  maskPath?: string;
  /** Where the object roughly is (normalised 0..1). Width <= 0 → no hint. */
  hintX?: number;
  hintY?: number;
  hintWidth?: number;
  hintHeight?: number;
  /** true (default): hint is in the upright/displayed frame (live preview); false: stored pixel grid (platform saliency box). */
  hintUpright?: boolean;
  /** Transparent PNG cut-out for the UI. Empty → skipped. */
  previewPath?: string;
  previewMaxSide?: number;
  /** Centred square on white for single-photo AI (JPEG unless the path ends in .png). Empty → skipped. */
  aiPath?: string;
  aiSize?: number;
  /** Margin around the object, fraction of its larger side. */
  padding?: number;
};

export type SubjectResult = {
  found: boolean;
  /** 'mask' (platform ML) | 'classic' (C++ fallback) | 'none' */
  source: string;
  /** Object pixels / all pixels. */
  areaFraction: number;
  /** Bounding box, normalised, upright (EXIF orientation applied). */
  x: number;
  y: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  /** The object reaches that edge of the photo → it is probably cut off. */
  touchesLeft: boolean;
  touchesRight: boolean;
  touchesTop: boolean;
  touchesBottom: boolean;
  /** Separate significant blobs in the raw mask (more than 1 → clutter or several objects). */
  components: number;
  /** EXIF orientation of the photo (1..8). */
  orientation: number;
  /** Written files ('' when skipped or failed). */
  previewPath: string;
  aiPath: string;
  ms: number;
  /** '' on success, e.g. 'unreadable'. */
  error: string;
};

export interface Spec extends TurboModule {
  /** Decode + analyse on a native background thread. */
  readonly analyzePhoto: (path: string, maxDimension: number) => Promise<PhotoMetrics>;
  /** Synchronous: two 64-bit hashes, microseconds of work. */
  readonly compareShots: (previousHash: string, nextHash: string) => ShotComparison;
  /** SHA-256 of a file, streamed on a native background thread. */
  readonly sha256File: (path: string) => Promise<string>;
  /**
   * Refines the platform mask (or segments in C++), measures framing and writes
   * background-free cut-outs — on the native background thread. Reuses the
   * decode from a preceding analyzePhoto() of the same file.
   */
  readonly processSubject: (photoPath: string, options: SubjectOptions) => Promise<SubjectResult>;
  readonly coreVersion: () => string;
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativeThreeDMath');
