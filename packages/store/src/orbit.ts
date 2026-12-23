/**
 * Angle policy for the photo set: is the phone at a new spot around the object,
 * at the right height for the current ring? The pose comes from the phone's
 * motion sensors (@threed/native-vision getCameraPose). Walking around an object
 * while aiming at it turns the phone by the same angle, so heading differences
 * are the angles between photo spots. This file only turns numbers into decisions.
 */

/** Camera direction when a photo was taken (heading zero is arbitrary per sensor session). */
export interface ShotPose {
  /** Degrees 0..360 around the vertical axis. */
  heading: number;
  /** Degrees: 0 level, + looking up, − looking down. */
  pitch: number;
  /** Heading zeros differ between sessions, so only same-session headings compare. */
  session: number;
}

export type OrbitKind = 'start' | 'keep-moving' | 'too-far' | 'tilt-up' | 'tilt-down' | 'good' | 'unknown';

export interface OrbitAdvice {
  /** True when this is a good spot for the next photo (angle and height). */
  ready: boolean;
  kind: OrbitKind;
  message: string;
  /** Degrees from the nearest photo already taken on this ring (0 when none). */
  moved: number;
}

/** Camera tilt that fits each ring: eye level, from above, low angle. Degrees. */
export const RING_PITCH: ReadonlyArray<{min: number; max: number}> = [
  {min: -20, max: 12},
  {min: -65, max: -18},
  {min: 3, max: 45},
];

const TILT_MESSAGE: ReadonlyArray<{low: string; high: string}> = [
  // low = camera pointing too far down, high = too far up
  {low: 'Hold the phone level with the object', high: 'Hold the phone level with the object'},
  {low: 'Not so steep — tilt the phone up a little', high: 'Raise the phone and tilt it to look down at the object'},
  {low: 'Crouch lower and tilt the phone up a little', high: 'Not so steep — tilt the phone down a little'},
];

/** Signed shortest turn from a to b, degrees in (−180, 180]. */
export const turn = (a: number, b: number) => {
  const d = (((b - a) % 360) + 540) % 360 - 180;
  return d === -180 ? 180 : d;
};
const gap = (a: number, b: number) => Math.abs(turn(a, b));

/**
 * Advice for the next photo of `ring` (0 eye, 1 above, 2 low), given the live
 * pose and the poses of the usable photos already taken on that ring.
 * `pose` null (no sensor) → always ready: framing alone decides, as before.
 */
export function orbitAdvice({pose, ring, ringShots, step = 30}: {pose: ShotPose | null; ring: number; ringShots: ShotPose[]; step?: number}): OrbitAdvice {
  if (!pose) return {ready: true, kind: 'unknown', message: '', moved: 0};

  const band = RING_PITCH[ring] ?? RING_PITCH[0]!;
  const tilt = TILT_MESSAGE[ring] ?? TILT_MESSAGE[0]!;
  if (pose.pitch < band.min) return {ready: false, kind: 'tilt-up', message: tilt.low, moved: 0};
  if (pose.pitch > band.max) return {ready: false, kind: 'tilt-down', message: tilt.high, moved: 0};

  const same = ringShots.filter(s => s.session === pose.session);
  if (!ringShots.length) return {ready: true, kind: 'start', message: 'Good height — take the first photo of this ring', moved: 0};
  // The sensor restarted since these photos (app was in the background): angles can't be compared.
  if (!same.length) return {ready: true, kind: 'unknown', message: '', moved: 0};

  const moved = Math.min(...same.map(s => gap(s.heading, pose.heading)));
  const fromLast = gap(same[same.length - 1]!.heading, pose.heading);
  if (moved < step * 0.8) {
    return {ready: false, kind: 'keep-moving', message: `Keep walking around the object · ${Math.round(moved)}° of ${step}°`, moved};
  }
  if (fromLast > step * 1.7 && moved > step * 1.7) {
    return {ready: false, kind: 'too-far', message: 'Too far — step back toward your last photo', moved};
  }
  return {ready: true, kind: 'good', message: 'Good angle — hold steady', moved};
}

/**
 * Multi-view upload order: Hunyuan3D-2mv wants front, left, back, right, where
 * "left" is the photo from the object's left side — a quarter turn to the right
 * from the front. When the motion sensors know where all four were taken, each goes
 * to the side it was taken from, so walking left or retaking one photo is fine.
 * Otherwise the order they were taken in counts (the app asks to walk right).
 * Returns indices into `shots`.
 */
export function multiViewOrder(shots: Array<{pose?: ShotPose}>): number[] {
  const front = shots[0]?.pose;
  if (front && shots.length === 4 && shots.every(s => s.pose?.session === front.session)) {
    const sides = shots.map(s => Math.round((((-turn(front.heading, s.pose!.heading)) % 360) + 360) / 90) % 4);
    const order = [0, 1, 2, 3].map(side => sides.indexOf(side));
    if (!order.includes(-1)) return order;
  }
  const [a, b] = [front, shots[1]?.pose];
  // Walking right turns the camera's heading down (negative turn).
  const walkedLeft = !!a && !!b && a.session === b.session && turn(a.heading, b.heading) > 0;
  return walkedLeft ? [0, 3, 2, 1] : [0, 1, 2, 3];
}

/**
 * Where to draw things on the top-down dial, in degrees around the object
 * measured from the ring's first photo in the walking direction (0 = where you
 * started, shown at the bottom). Null entries mean "unknown, use the fixed slots".
 */
export function dialMarks({pose, ringShots, step = 30}: {pose: ShotPose | null; ringShots: ShotPose[]; step?: number}): {
  done: number[];
  next: number | null;
  you: number | null;
} | null {
  const session = pose?.session ?? ringShots[ringShots.length - 1]?.session;
  const same = ringShots.filter(s => s.session === session);
  if (!same.length) return pose ? {done: [], next: 0, you: 0} : null;
  const first = same[0]!.heading;
  // Walking to the right turns the camera's heading down; follow whichever way the user actually walks.
  const lastTurn = same.length > 1 ? turn(same[same.length - 2]!.heading, same[same.length - 1]!.heading) : 0;
  const dir = lastTurn > 0 ? -1 : 1;
  const around = (h: number) => (((dir * -turn(first, h)) % 360) + 360) % 360;
  const done = same.map(s => around(s.heading));
  const next = (done[done.length - 1]! + step) % 360;
  return {done, next, you: pose && pose.session === session ? around(pose.heading) : null};
}
