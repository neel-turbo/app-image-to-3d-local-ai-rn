/**
 * Does this photo overlap its neighbour the way photogrammetry needs?
 *
 * Neither sensor can tell on its own:
 *  - The motion sensors measure how far the phone TURNED. Walking 30° around the
 *    object and turning 30° on the spot read exactly the same.
 *  - The picture hash (dHash) measures how much the picture CHANGED. Behind the
 *    object the whole room changes on a perfectly good step, and a round vase on
 *    a plain table hardly changes at all.
 * So both are read together, with the object the phone found in each photo as the
 * tie-breaker: walk around it and it stays where it was in the frame; turn on the
 * spot and it slides out. This file only decides; the numbers are measured natively.
 */
import type {CaptureMode} from '@threed/contracts';
import type {SubjectInfo} from './framing';
import type {ShotPose} from './orbit';
import type {ShotComparison} from './types';

export interface OverlapContext {
  mode: CaptureMode;
  /** Degrees between this photo and the one it was compared with. Null: no motion data for one of them. */
  turned: number | null;
  /** Degrees between neighbouring photos in this mode (30 for a ring of 12, 90 for four views). */
  step: number;
  /** The object in the photo it was compared with. */
  reference?: SubjectInfo;
}

export interface OverlapVerdict {
  status: 'rejected' | 'warning';
  feedback: string;
}

/** Less than this share of a step is still the same spot. */
const SAME_SPOT = 0.4;
/** More than this many steps leaves a gap between the photos (same limit as the live guide). */
const GAP = 1.7;
/** The object may drift this far (share of the frame) or change size this much between two photos of one walk. */
const SAME_PLACE = {center: 0.25, area: 2.2};

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Angle between two camera directions in degrees, or null when they can't be compared. */
export function angleBetween(a?: ShotPose, b?: ShotPose): number | null {
  if (!a || !b || a.session !== b.session) return null;
  const cos = Math.sin(rad(a.pitch)) * Math.sin(rad(b.pitch)) + Math.cos(rad(a.pitch)) * Math.cos(rad(b.pitch)) * Math.cos(rad(a.heading - b.heading));
  return (Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI;
}

/**
 * The photo to compare with: the nearest one by angle. The last one is wrong at
 * the start of a new ring and after a retake. Without motion data it is the last one.
 */
export function neighbourShot<T extends {pose?: ShotPose}>(shots: readonly T[], pose?: ShotPose): {shot: T; turned: number | null} | null {
  let best: {shot: T; turned: number} | null = null;
  for (const shot of shots) {
    const turned = angleBetween(shot.pose, pose);
    if (turned !== null && (!best || turned <= best.turned)) best = {shot, turned};
  }
  const last = shots[shots.length - 1];
  return best ?? (last ? {shot: last, turned: null} : null);
}

/** True/false: the object sits in the same part of both photos at a similar size. Null: not known. */
export function objectStayedPut(a?: SubjectInfo, b?: SubjectInfo): boolean | null {
  if (!a?.found || !b?.found) return null;
  const drift = Math.max(Math.abs(a.center.x - b.center.x), Math.abs(a.center.y - b.center.y));
  const ratio = Math.max(a.areaFraction, b.areaFraction) / Math.max(1e-6, Math.min(a.areaFraction, b.areaFraction));
  return drift <= SAME_PLACE.center && ratio <= SAME_PLACE.area;
}

/** Null when the overlap is fine. */
export function assessOverlap(comparison: ShotComparison | undefined, subject: SubjectInfo | undefined, context?: OverlapContext): OverlapVerdict | null {
  const advice = comparison?.advice;
  const turned = context?.turned ?? null;
  const step = context?.step ?? 30;
  const stepText = `${Math.round(step)}°`;

  if (advice === 'too-similar') {
    // The angle proves the phone moved: the object simply looks the same from here.
    if (turned !== null && turned >= step * SAME_SPOT) {
      return context?.mode === 'multi-view'
        ? null
        : {status: 'warning', feedback: 'Looks the same from this side. If the object is round and plain, lay something patterned next to it.'};
    }
    return {status: 'rejected', feedback: `Almost identical to the last photo — walk about ${stepText} around the object.`};
  }

  // Four views are a quarter turn apart on purpose: they share almost nothing, and one "in between" would break the set.
  if (context?.mode === 'multi-view') return null;

  if (turned !== null && turned > step * GAP) {
    return {status: 'warning', feedback: `${Math.round(turned)}° from the nearest photo — take one in between for overlap.`};
  }
  if (advice === 'too-far') {
    if (turned === null) return {status: 'warning', feedback: 'Big jump from the last shot — take one in between for overlap.'};
    // A good step by angle. The picture changed a lot: fine if only the room behind the object did.
    if (objectStayedPut(subject, context?.reference) === false) {
      return {status: 'warning', feedback: 'The object moved in the picture — walk around it instead of turning on the spot, and stay at the same distance.'};
    }
  }
  return null;
}
