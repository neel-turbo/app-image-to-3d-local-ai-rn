import type {CaptureMode} from '@threed/contracts';
import type {CaptureProgress} from '@threed/store';

export interface RingGuide {
  title: string;
  detail: string;
}

/** Photogrammetry capture plan: 3 orbits x 12 shots (~30° apart). */
export const RING_GUIDES: RingGuide[] = [
  {title: 'Ring 1 — eye level', detail: 'Hold the phone level with the middle of the object and walk around it.'},
  {title: 'Ring 2 — from above', detail: 'Raise the phone ~30° and look down at the object. Same 12 steps around.'},
  {title: 'Ring 3 — low angle', detail: 'Crouch and shoot slightly upward so the underside edges are covered.'},
];

export const PREPARATION_TIPS: string[] = [
  'Use soft, even light — overcast daylight or a bright room, no flash.',
  'Put the object on a textured surface (newspaper, patterned cloth).',
  'Fill ~70% of the frame and keep the whole object in view.',
  'Move around the object, not the object itself.',
  'Avoid shiny, transparent or plain single-colour objects.',
];

export const SINGLE_IMAGE_TIPS: string[] = [
  'One clear photo, object centred, plain background.',
  'Show the object from a 3/4 angle so the AI sees depth.',
  'Your Mac generates the hidden sides with Hunyuan3D via ComfyUI.',
];

/** Short label for each ring's camera height, and where the phone goes. */
export const RING_HEIGHTS = [
  {label: 'Eye', move: 'Phone at eye level'},
  {label: 'Above', move: 'Raise the phone and look down'},
  {label: 'Low', move: 'Crouch and look slightly up'},
] as const;

export type ShotState = 'done' | 'next' | 'todo';

export interface ShotPlan {
  /** shots[ring][position]; ring 0 = eye level, 1 = above, 2 = low. */
  shots: ShotState[][];
  /** Where the next photo goes (null when every photo is taken). */
  next: {ring: number; position: number} | null;
  /** Degrees between neighbouring positions (30° for 12 per ring). */
  step: number;
  /** One line telling the user what to do for the next photo. */
  hint: string;
}

/**
 * Which of the required photos are taken and where the next one goes. Photos
 * fill in order: ring by ring, walking to the right around the object.
 */
export function shotPlan(progress: Pick<CaptureProgress, 'usable' | 'rings' | 'perRing'>): ShotPlan {
  const {usable, rings, perRing} = progress;
  const step = Math.round(360 / perRing);
  const total = rings * perRing;
  const shots = Array.from({length: rings}, (_, r) =>
    Array.from({length: perRing}, (_, p): ShotState => {
      const i = r * perRing + p;
      return i < usable ? 'done' : i === usable ? 'next' : 'todo';
    }),
  );
  if (usable >= total) return {shots, next: null, step, hint: 'All photos taken — tap “Build 3D”.'};
  const ring = Math.floor(usable / perRing);
  const position = usable % perRing;
  const height = RING_HEIGHTS[ring] ?? RING_HEIGHTS[RING_HEIGHTS.length - 1]!;
  let hint: string;
  // Four views (multi-view AI) start at the object's front; a photo set can start anywhere.
  if (usable === 0) hint = perRing === 4 ? `Start at the front of the object. ${height.move}.` : `Start anywhere. ${height.move}.`;
  else if (position === 0) hint = `Ring ${ring} done! ${height.move}, same 12 spots around.`;
  else hint = `Step about ${step}° to your right. ${height.move}.`;
  return {shots, next: {ring, position}, step, hint};
}

export const MULTI_VIEW_TIPS: string[] = [
  'Four photos a quarter turn apart: front, then walk right round the object.',
  'Keep the phone at the object’s height and the same distance each time.',
  'The AI sees every side, so the hidden parts aren’t guessed.',
  'Needs the Hunyuan3D multi-view model on your Mac (see setup).',
];

/** What each multi-view photo is, in the order they're taken (walking right). */
export const MULTI_VIEW_STEPS = [
  {headline: 'Photo 1 of 4 · front', detail: 'Face the front of the object, phone at its height.'},
  {headline: 'Photo 2 of 4 · first side', detail: 'Walk a quarter turn (90°) to your right, keep it centred.'},
  {headline: 'Photo 3 of 4 · back', detail: 'Another quarter turn right: you are now behind it.'},
  {headline: 'Photo 4 of 4 · other side', detail: 'One more quarter turn right.'},
];

export function currentInstruction(mode: CaptureMode, progress: CaptureProgress): {headline: string; detail: string} {
  if (mode === 'multi-view') {
    return progress.complete
      ? {headline: 'Four photos ready', detail: 'Tap “Build 3D”: the AI uses all four sides.'}
      : MULTI_VIEW_STEPS[Math.min(progress.usable, 3)]!;
  }
  if (mode === 'single-image') {
    return progress.usable
      ? {headline: 'Photo ready', detail: 'Tap “Build 3D” to send it to your Mac.'}
      : {headline: 'Take one photo', detail: SINGLE_IMAGE_TIPS[0]!};
  }
  if (progress.complete) {
    return {headline: 'Capture complete', detail: `${progress.usable} good photos — tap “Build 3D”.`};
  }
  const guide = RING_GUIDES[progress.ring - 1] ?? RING_GUIDES[RING_GUIDES.length - 1]!;
  return {
    headline: `${guide.title} · shot ${progress.shotInRing}/${progress.perRing}`,
    detail: `${guide.detail} Step about ${Math.round(360 / progress.perRing)}° between shots.`,
  };
}
