/**
 * @threed/native-vision — on-device object detection and subject segmentation.
 *
 *   iOS      segmentSubject: Apple Vision (iOS 17+), saliency hint on 15/16
 *            live boxes:     VisionCamera useObjectOutput(['salient-object'])
 *   Android  segmentSubject: ML Kit Subject Segmentation
 *            live boxes:     createObjectDetectorOutput() (ML Kit Object Detection)
 *
 * Everything runs on the phone. The JS here only wires things together.
 */
import {useEffect, useMemo, useRef, useState} from 'react';
import type {CameraOutput} from 'react-native-vision-camera';
import type {CameraPose, LiveObject, SubjectMaskResult, ThreeDVision} from './specs/ThreeDVision.nitro';

export type {CameraPose, CameraSpacePoint, LiveObject, ObjectDetectorOutputOptions, SubjectMaskResult, ThreeDVision} from './specs/ThreeDVision.nitro';
export * from './geometry';
export {createFakeSegmenter, fakeLiveObject} from './testing';

let cached: ThreeDVision | null | undefined;

/** The Nitro module, or null where it isn't linked (Jest, old shell binary). */
export function getVision(): ThreeDVision | null {
  if (cached === undefined) {
    try {
      // Lazy: an older shell binary without this module must still run new JS.
      const {NitroModules} = require('react-native-nitro-modules') as typeof import('react-native-nitro-modules');
      cached = NitroModules.createHybridObject<ThreeDVision>('ThreeDVision');
    } catch {
      cached = null;
    }
  }
  return cached;
}

/** Test hook. */
export function __setVisionForTests(vision: ThreeDVision | null | undefined): void {
  cached = vision;
}

/** Port used by the capture thunks (see @threed/store SegmenterPort). */
export interface SubjectSegmenter {
  /** 'apple-vision' | 'mlkit' | 'none' | 'fake' */
  readonly engine: string;
  segment(photoPath: string, maskPath: string, maxSide?: number): Promise<SubjectMaskResult>;
}

/** Long side of the mask. Plenty for 512-1024 px cut-outs; ~6x fewer pixels than 12 MP. */
export const DEFAULT_MASK_MAX_SIDE = 1536;

export function createSubjectSegmenter(vision: ThreeDVision | null = getVision()): SubjectSegmenter | null {
  if (!vision) return null;
  return {
    get engine() {
      return vision.subjectEngine;
    },
    segment: (photoPath, maskPath, maxSide = DEFAULT_MASK_MAX_SIDE) => vision.segmentSubject(photoPath, maskPath, maxSide),
  };
}

export interface UseObjectDetectorOutputProps {
  enabled: boolean;
  maxFps?: number;
  onObjects: (objects: LiveObject[]) => void;
  onError?: (error: Error) => void;
}

/**
 * Android: a CameraOutput running ML Kit object detection on every frame.
 * Returns null where unavailable (iOS uses VisionCamera's salient-object output).
 */
export function useObjectDetectorOutput({enabled, maxFps = 8, onObjects, onError}: UseObjectDetectorOutputProps): CameraOutput | null {
  const onObjectsRef = useRef(onObjects);
  onObjectsRef.current = onObjects;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const output = useMemo(() => {
    const vision = enabled ? getVision() : null;
    if (!vision?.hasObjectDetectorOutput) return null;
    try {
      return vision.createObjectDetectorOutput({
        maxFps,
        onObjects: objects => onObjectsRef.current(objects),
        onError: error => onErrorRef.current?.(error),
      });
    } catch (e) {
      onErrorRef.current?.(e instanceof Error ? e : new Error(String(e)));
      return null;
    }
  }, [enabled, maxFps]);
  useEffect(() => () => output?.dispose?.(), [output]);
  return output;
}

/** True when this shell binary has the motion methods and the phone has the sensors. */
export function hasCameraMotion(vision: ThreeDVision | null = getVision()): boolean {
  try {
    // A shell built before the motion methods existed has no startMotion().
    return !!vision && typeof vision.startMotion === 'function' && vision.hasMotion;
  } catch {
    return false;
  }
}

/**
 * Which way the back camera points (heading + tilt), polled from the motion
 * sensors every `intervalMs` while `enabled`. Null where unavailable (no sensor,
 * older shell, Jest), and the capture falls back to framing-only.
 * The sensor keeps running until disabled: a restart moves the heading's zero.
 */
export function useCameraPose(enabled: boolean, intervalMs = 100): CameraPose | null {
  const [pose, setPose] = useState<CameraPose | null>(null);
  useEffect(() => {
    const vision = getVision();
    if (!enabled || !vision || !hasCameraMotion(vision)) {
      setPose(null);
      return;
    }
    vision.startMotion();
    const timer = setInterval(() => {
      const next = vision.getCameraPose() ?? null;
      // Skip re-renders for sub-degree jitter.
      setPose(prev =>
        prev && next && prev.session === next.session && Math.abs(prev.heading - next.heading) < 0.5 && Math.abs(prev.pitch - next.pitch) < 0.5
          ? prev
          : next,
      );
    }, intervalMs);
    return () => {
      clearInterval(timer);
      vision.stopMotion();
    };
  }, [enabled, intervalMs]);
  return pose;
}
