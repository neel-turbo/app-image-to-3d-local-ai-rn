import type {LiveObject, SubjectMaskResult} from './specs/ThreeDVision.nitro';
import type {SubjectSegmenter} from './index';

/**
 * Deterministic stand-in for the platform segmenter (Jest, Detox simulator
 * builds). Driven by the photo file name, like the fake math module:
 *   ...no-object...  → found: false (the model saw nothing)
 *   ...seg-error...  → error, so the C++ fallback runs
 */
export function createFakeSegmenter(overrides: Partial<SubjectSegmenter> = {}): SubjectSegmenter {
  return {
    engine: 'fake',
    async segment(photoPath: string): Promise<SubjectMaskResult> {
      const base = {engine: 'fake', width: 1536, height: 1152, hintX: 0, hintY: 0, hintWidth: 0, hintHeight: 0, ms: 1};
      if (/seg-error/.test(photoPath)) return {...base, found: false, width: 0, height: 0, error: 'mlkit-failed: fake'};
      if (/no-object/.test(photoPath)) return {...base, found: false, error: ''};
      return {...base, found: true, error: ''};
    },
    ...overrides,
  };
}

/** A LiveObject from a camera-space rectangle (tests). */
export function fakeLiveObject(x: number, y: number, width: number, height: number, trackingId = 1): LiveObject {
  return {
    topLeft: {x, y},
    topRight: {x: x + width, y},
    bottomRight: {x: x + width, y: y + height},
    bottomLeft: {x, y: y + height},
    trackingId,
  };
}
