import {assistModeFor, type AssistContext, type AssistIssue, type AssistResponse, type CaptureMode, type ImageEdge} from '@threed/contracts';
import type {CaptureTarget, Shot} from './slices/capture';

/**
 * What the phone tells the local AI about the photo it asks about: the capture
 * mode, where the shot sits in the 3 × 12 plan, and the native measurements
 * (C++ photo analysis + on-device segmentation). The gateway passes these to
 * the model as exact facts and checks its answer against them.
 */
export function assistContextFor(mode: CaptureMode, target: CaptureTarget, usable: Shot[], shot: Shot): AssistContext {
  // Multi-view photos are judged like single photos: one whole object, cleanly cut out.
  const ctx: AssistContext = {mode: assistModeFor(mode)};
  if (mode === 'photogrammetry') {
    const index = Math.max(0, usable.findIndex(s => s.id === shot.id));
    ctx.rings = target.rings;
    ctx.perRing = target.perRing;
    ctx.ring = Math.min(target.rings, Math.floor(index / target.perRing) + 1);
    ctx.shotInRing = (index % target.perRing) + 1;
    ctx.shotsTaken = usable.length;
  }
  const measured: NonNullable<AssistContext['measured']> = {};
  const issue = shot.metrics?.issue;
  if (issue) {
    measured.sharp = issue !== 'blurry';
    measured.exposure = issue === 'too-dark' ? 'dark' : issue === 'overexposed' ? 'bright' : 'ok';
    measured.texture = issue === 'low-contrast' ? 'low' : 'ok';
  }
  const subject = shot.subject;
  if (subject && subject.source !== 'none') {
    measured.objectFound = subject.found;
    if (subject.found) {
      measured.objectArea = Math.round(subject.areaFraction * 1000) / 1000;
      measured.cutOff = (Object.keys(subject.touches) as ImageEdge[]).filter(edge => subject.touches[edge]);
      measured.objects = subject.components;
    }
  }
  if (Object.keys(measured).length) ctx.measured = measured;
  return ctx;
}

/** Which photo to ask about: the only one (single photo) or the latest one (where the user is now). */
export function assistShot(mode: CaptureMode, usable: Shot[]): Shot | undefined {
  return mode === 'single-image' ? usable[0] : usable[usable.length - 1];
}

/** Plain words for the issue codes the AI returns. */
export const ASSIST_ISSUE_LABELS: Record<AssistIssue, string> = {
  'cut-off': 'partly outside the photo',
  occluded: 'partly covered',
  'multiple-objects': 'several objects',
  'flat-view': 'flat view',
  'blends-in': 'blends into the background',
  transparent: 'transparent',
  reflective: 'shiny surface',
  'thin-parts': 'thin parts',
  textureless: 'little texture',
  'plain-surface': 'plain table',
  'cluttered-background': 'busy background',
  'hard-shadows': 'hard shadows',
  deformable: 'moves or bends',
};

/** One line for the assist card, e.g. "Good for a single-photo model". */
export function assistVerdict(a: AssistResponse): string | null {
  if (!a.suitability) return null;
  const what = a.mode === 'single-image' ? 'a single-photo model' : 'a photo-set model';
  return `${a.suitability === 'good' ? 'Good' : a.suitability === 'fair' ? 'OK' : 'Poor'} for ${what}`;
}
