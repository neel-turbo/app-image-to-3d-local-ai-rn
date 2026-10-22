/**
 * Framing policy for "capture only the object". The measurements come from
 * native code (live detector boxes; C++ mask statistics). This file only turns
 * numbers into decisions and short coaching text, shared by the live overlay
 * and the per-shot verdict so both give the same advice.
 */

export interface NormRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What we know about the object in one captured photo (upright, normalised 0..1). */
export interface SubjectInfo {
  found: boolean;
  /** 'mask' = platform ML (Apple Vision / ML Kit) refined in C++; 'classic' = C++ fallback. */
  source: 'mask' | 'classic' | 'none' | string;
  /** Platform engine that produced the mask: 'apple-vision' | 'mlkit' | 'fake' | 'none'. */
  engine: string;
  areaFraction: number;
  box: NormRect;
  center: {x: number; y: number};
  touches: {left: boolean; right: boolean; top: boolean; bottom: boolean};
  /** Separate significant blobs in the mask (>= 3 → clutter / several objects). */
  components: number;
  /** Transparent cut-out PNG for the UI. */
  previewPath?: string;
  /** Centred square on white, uploaded in single-photo AI mode. */
  aiPath?: string;
  ms?: number;
}

export const FRAMING = {
  /** Below this share of the photo the object is too small to reconstruct. */
  minArea: 0.03,
  /** Below this, suggest moving closer. */
  smallArea: 0.08,
  /** Above this, there is no margin left for the next angle. */
  largeArea: 0.7,
  /** Size change vs. the other photos that counts as "different distance". */
  distanceRatio: 2,
  /** Live box: shortest/longest side of the frame the object should span. */
  liveMinSide: 0.3,
  liveMaxSide: 0.85,
  /** Live box: how far the centre may drift from the middle. */
  liveCenterTolerance: 0.17,
  /** Live box within this of an edge = cut off. */
  liveEdgeMargin: 0.015,
} as const;

export type SubjectIssue = 'no-object' | 'cut-off' | 'too-small' | 'small' | 'too-close' | 'distance-changed' | 'clutter';

export interface SubjectAssessment {
  issue: SubjectIssue | null;
  severity: 'reject' | 'warn' | 'ok';
  message: string;
}

const EDGE_WORD = {left: 'left', right: 'right', top: 'top', bottom: 'bottom'} as const;

/** Median object size of the other good photos (for distance consistency), or undefined. */
export function medianArea(areas: number[]): number | undefined {
  const valid = areas.filter(a => Number.isFinite(a) && a > 0).sort((a, b) => a - b);
  if (valid.length < 3) return undefined; // too few to judge
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 ? valid[mid]! : (valid[mid - 1]! + valid[mid]!) / 2;
}

export function assessSubject(subject: SubjectInfo, context: {medianArea?: number} = {}): SubjectAssessment {
  if (!subject.found) {
    return {issue: 'no-object', severity: 'reject', message: 'Couldn’t find the object — aim at it so it fills about half the frame.'};
  }
  const edge = (Object.keys(EDGE_WORD) as Array<keyof typeof EDGE_WORD>).find(k => subject.touches[k]);
  // The C++ fallback is less precise at the borders, so it only warns.
  if (edge && subject.source === 'mask') {
    return {issue: 'cut-off', severity: 'reject', message: `Part of the object is cut off at the ${EDGE_WORD[edge]} — step back so all of it fits.`};
  }
  if (subject.areaFraction < FRAMING.minArea) {
    return {issue: 'too-small', severity: 'reject', message: 'Too far away — move closer so the object fills more of the photo.'};
  }
  if (edge) {
    return {issue: 'cut-off', severity: 'warn', message: `The object may be cut off at the ${EDGE_WORD[edge]} — leave a little space around it.`};
  }
  if (subject.areaFraction < FRAMING.smallArea) {
    return {issue: 'small', severity: 'warn', message: 'A bit far — move closer for more detail.'};
  }
  if (subject.areaFraction > FRAMING.largeArea) {
    return {issue: 'too-close', severity: 'warn', message: 'Very close — step back so there is space around the object.'};
  }
  const median = context.medianArea;
  if (median && (subject.areaFraction > median * FRAMING.distanceRatio || subject.areaFraction < median / FRAMING.distanceRatio)) {
    return {issue: 'distance-changed', severity: 'warn', message: 'Keep the same distance as your other photos.'};
  }
  if (subject.source === 'mask' && subject.components >= 3) {
    return {issue: 'clutter', severity: 'warn', message: 'Other things are in the shot — clear the background around the object.'};
  }
  return {issue: null, severity: 'ok', message: ''};
}

export type LiveAdviceKind = 'find' | 'cut-off' | 'closer' | 'back' | 'left' | 'right' | 'up' | 'down' | 'ready';

export interface LiveAdvice {
  kind: LiveAdviceKind;
  message: string;
  /** Framing is good: the shutter may be pressed (or fired automatically). */
  ready: boolean;
}

/**
 * Coaching for the live camera preview. `box` is the detected object in
 * normalised preview coordinates (0..1), or null when nothing is detected.
 */
export function liveFramingAdvice(box: NormRect | null): LiveAdvice {
  if (!box || !(box.width > 0) || !(box.height > 0)) {
    return {kind: 'find', message: 'Point the camera at your object', ready: false};
  }
  const m = FRAMING.liveEdgeMargin;
  if (box.x <= m || box.y <= m || box.x + box.width >= 1 - m || box.y + box.height >= 1 - m) {
    return {kind: 'cut-off', message: 'Step back — part of it is outside the frame', ready: false};
  }
  const side = Math.max(box.width, box.height);
  if (side < FRAMING.liveMinSide) return {kind: 'closer', message: 'Move closer', ready: false};
  if (side > FRAMING.liveMaxSide) return {kind: 'back', message: 'Step back a little', ready: false};
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const t = FRAMING.liveCenterTolerance;
  if (cx < 0.5 - t) return {kind: 'left', message: 'Aim a little to the left', ready: false};
  if (cx > 0.5 + t) return {kind: 'right', message: 'Aim a little to the right', ready: false};
  if (cy < 0.5 - t) return {kind: 'up', message: 'Tilt up a little', ready: false};
  if (cy > 0.5 + t) return {kind: 'down', message: 'Tilt down a little', ready: false};
  return {kind: 'ready', message: 'Looks good — hold still', ready: true};
}

/** Exponential smoothing so the overlay doesn't jitter between detections. */
export function smoothRect(previous: NormRect | null, next: NormRect | null, alpha = 0.5): NormRect | null {
  if (!next) return null;
  if (!previous) return next;
  const mix = (a: number, b: number) => a + (b - a) * alpha;
  return {x: mix(previous.x, next.x), y: mix(previous.y, next.y), width: mix(previous.width, next.width), height: mix(previous.height, next.height)};
}

/** True when two boxes are within `tolerance` (fraction of the frame) of each other. */
export function sameBox(a: NormRect | null, b: NormRect | null, tolerance = 0.03): boolean {
  if (!a || !b) return false;
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance
  );
}
