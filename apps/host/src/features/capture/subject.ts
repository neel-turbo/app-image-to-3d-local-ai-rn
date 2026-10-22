import type {AppServices, CaptureMode, NativeSubjectResult, NormRect, SubjectInfo} from '@threed/store';

/** Files written next to the photo (the camera's temp/cache folder). */
export function subjectFiles(photoPath: string) {
  return {
    mask: `${photoPath}.mask.png`,
    preview: `${photoPath}.cutout.png`,
    ai: `${photoPath}.ai.jpg`,
  };
}

/** Long side of the transparent cut-out shown in the app. */
export const PREVIEW_MAX_SIDE = 384;
/** Square white-background image uploaded for single-photo AI (Hunyuan3D conditions on ~518 px). */
export const AI_IMAGE_SIZE = 1024;

const EMPTY: Omit<SubjectInfo, 'found' | 'source' | 'engine'> = {
  areaFraction: 0,
  box: {x: 0, y: 0, width: 0, height: 0},
  center: {x: 0.5, y: 0.5},
  touches: {left: false, right: false, top: false, bottom: false},
  components: 0,
};

export function toSubjectInfo(r: NativeSubjectResult, engine: string): SubjectInfo {
  return {
    found: r.found,
    source: r.source,
    engine,
    areaFraction: r.areaFraction,
    box: {x: r.x, y: r.y, width: r.width, height: r.height},
    center: {x: r.centerX, y: r.centerY},
    touches: {left: r.touchesLeft, right: r.touchesRight, top: r.touchesTop, bottom: r.touchesBottom},
    components: r.components,
    previewPath: r.previewPath || undefined,
    aiPath: r.aiPath || undefined,
    ms: r.ms,
  };
}

/**
 * Finds the object in a captured photo and cuts it out, entirely on the phone:
 *   1. platform ML writes a mask (Apple Vision on iOS 17+, ML Kit on Android),
 *   2. C++ refines it, measures framing and renders the cut-outs.
 * If the platform model is unavailable, C++ segments the photo itself (using
 * the live-detection box as a hint). Never throws: a failure just means the
 * shot is judged without object checks.
 */
export async function analyzeSubject(
  services: Pick<AppServices, 'math' | 'segmenter'>,
  photoPath: string,
  mode: CaptureMode,
  liveHint?: NormRect | null,
): Promise<SubjectInfo | undefined> {
  const processSubject = services.math.processSubject;
  if (!processSubject) return undefined; // shell binary without the C++ subject code
  const files = subjectFiles(photoPath);
  let maskPath = '';
  let engine = 'none';
  let platformHint: NormRect | null = null;
  const segmenter = services.segmenter;
  if (segmenter) {
    try {
      const seg = await segmenter.segment(photoPath, files.mask);
      engine = seg.engine;
      if (seg.found) maskPath = files.mask;
      else if (!seg.error) return {...EMPTY, found: false, source: 'mask', engine}; // the model sees no object
      else if (seg.hintWidth > 0) platformHint = {x: seg.hintX, y: seg.hintY, width: seg.hintWidth, height: seg.hintHeight};
    } catch {
      // fall through to the C++ segmentation
    }
  }
  const hint = liveHint ?? platformHint;
  try {
    const result = await processSubject(photoPath, {
      maskPath,
      hintX: hint?.x ?? 0,
      hintY: hint?.y ?? 0,
      hintWidth: hint?.width ?? 0,
      hintHeight: hint?.height ?? 0,
      // Live boxes are upright (screen); the platform saliency box is in stored pixels.
      hintUpright: liveHint != null,
      previewPath: files.preview,
      previewMaxSide: PREVIEW_MAX_SIDE,
      // Both AI modes upload the white-background cut-out.
      aiPath: mode !== 'photogrammetry' ? files.ai : '',
      aiSize: AI_IMAGE_SIZE,
    });
    if (result.error === 'unreadable') return undefined;
    return toSubjectInfo(result, maskPath ? engine : 'none');
  } catch {
    return undefined;
  }
}
