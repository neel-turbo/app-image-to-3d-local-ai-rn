/**
 * Pure geometry shared by the live-detection pipeline. `uprightToBuffer` is the
 * JS twin of android/.../Geometry.kt (ML Kit upright coords → raw buffer
 * pixels) so the maths is unit-tested even though Kotlin can't run in Jest.
 */
export interface Pt {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Point in the upright image (buffer rotated clockwise by `rotation`) → raw buffer pixels. */
export function uprightToBuffer(u: number, v: number, rotation: number, bufferWidth: number, bufferHeight: number): Pt {
  switch ((((rotation % 360) + 360) % 360) as 0 | 90 | 180 | 270) {
    case 90:
      return {x: v, y: bufferHeight - u};
    case 180:
      return {x: bufferWidth - u, y: bufferHeight - v};
    case 270:
      return {x: bufferWidth - v, y: u};
    default:
      return {x: u, y: v};
  }
}

/** Raw buffer pixels → upright image (inverse of uprightToBuffer). */
export function bufferToUpright(x: number, y: number, rotation: number, bufferWidth: number, bufferHeight: number): Pt {
  switch ((((rotation % 360) + 360) % 360) as 0 | 90 | 180 | 270) {
    case 90:
      return {x: bufferHeight - y, y: x};
    case 180:
      return {x: bufferWidth - x, y: bufferHeight - y};
    case 270:
      return {x: y, y: bufferWidth - x};
    default:
      return {x, y};
  }
}

/** Axis-aligned bounding rectangle of some points (e.g. 4 converted corners). */
export function boundingRect(points: Pt[]): Rect | null {
  const finite = points.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (!finite.length) return null;
  const xs = finite.map(p => p.x);
  const ys = finite.map(p => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return {x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y};
}

/** View-space rect (points) → normalised 0..1 of the view, clipped to it. */
export function normalizeRect(rect: Rect, viewWidth: number, viewHeight: number): Rect | null {
  if (!(viewWidth > 0) || !(viewHeight > 0)) return null;
  const x0 = Math.max(0, rect.x / viewWidth);
  const y0 = Math.max(0, rect.y / viewHeight);
  const x1 = Math.min(1, (rect.x + rect.width) / viewWidth);
  const y1 = Math.min(1, (rect.y + rect.height) / viewHeight);
  if (!(x1 > x0) || !(y1 > y0)) return null;
  return {x: x0, y: y0, width: x1 - x0, height: y1 - y0};
}
