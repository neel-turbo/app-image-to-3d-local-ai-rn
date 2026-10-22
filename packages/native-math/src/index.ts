import {TurboModuleRegistry} from 'react-native';
import type {PhotoMetrics, ShotComparison, Spec, SubjectOptions, SubjectResult} from '../specs/NativeThreeDMath';

export type {PhotoMetrics, ShotComparison, SubjectOptions, SubjectResult} from '../specs/NativeThreeDMath';

/** Long side used for analysis: enough detail for focus/exposure, ~30x less work than 12 MP. */
export const DEFAULT_ANALYSIS_MAX_DIMENSION = 640;

let cached: Spec | null | undefined;

/** The C++ Turbo Module, or null when running somewhere it isn't linked (Jest, web). */
export function getNativeMath(): Spec | null {
  if (cached === undefined) cached = TurboModuleRegistry.get<Spec>('NativeThreeDMath') ?? null;
  return cached;
}

export function isNativeMathAvailable(): boolean {
  return getNativeMath() != null;
}

/** Test hook: reset the memoised module lookup. */
export function __resetNativeMathCache(): void {
  cached = undefined;
}

export interface NativeMath {
  analyzePhoto(path: string, maxDimension?: number): Promise<PhotoMetrics>;
  compareShots(previousHash: string, nextHash: string): ShotComparison;
  sha256File(path: string): Promise<string>;
  /** Mask refinement + framing stats + background-free cut-outs (C++). */
  processSubject(photoPath: string, options: SubjectOptions): Promise<SubjectResult>;
  coreVersion(): string;
}

/**
 * Adapter implementing the store's `MathPort`. Every numeric operation runs in
 * C++ (decode, downsample, Laplacian, histogram, dHash, Hamming, SHA-256);
 * this file only forwards calls.
 */
export function createNativeMath(module: Spec | null = getNativeMath()): NativeMath {
  const ensure = (): Spec => {
    if (!module) {
      throw new Error(
        'NativeThreeDMath is not linked. Rebuild the host app (pod install / Gradle) — see packages/native-math/README.md.',
      );
    }
    return module;
  };
  return {
    analyzePhoto: (path, maxDimension = DEFAULT_ANALYSIS_MAX_DIMENSION) => ensure().analyzePhoto(path, maxDimension),
    compareShots: (previousHash, nextHash) => ensure().compareShots(previousHash, nextHash),
    sha256File: path => ensure().sha256File(path),
    processSubject: (photoPath, options) => ensure().processSubject(photoPath, options),
    coreVersion: () => ensure().coreVersion(),
  };
}

export {createFakeMath} from './testing';
