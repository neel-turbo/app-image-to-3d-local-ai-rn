import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {buildGlb, parseGlb} from './glbTextures';
import {smoothNormals} from './meshCleanup';

/**
 * Hunyuan3D in ComfyUI only makes the shape: SaveGLB writes positions and a flat
 * grey material, so single-photo models come out grey. Its texture stage
 * (Hunyuan3D-Paint) needs CUDA, which a Mac doesn't have. Instead we project the
 * input photo onto the mesh from the front as per-vertex colours (COLOR_0). The
 * front matches the photo; the back gets the front's colours mirrored through,
 * which looks far better than grey.
 *
 * Hunyuan3D's mesh faces the camera: +x right, +y up, +z towards the viewer.
 */

/** Row-major RGB pixels, top row first. */
export type RgbImage = {width: number; height: number; data: Uint8Array};

type Primitive = {attributes: Record<string, number>; material?: number; indices?: number};
type Gltf = {
  meshes?: {primitives: Primitive[]}[];
  materials?: {pbrMetallicRoughness?: Record<string, unknown>}[];
  accessors: {bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean; min?: number[]; max?: number[]}[];
  bufferViews: {buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; target?: number}[];
  buffers: {byteLength: number}[];
  images?: unknown[];
};

const FLOAT = 5126;
const UNSIGNED_BYTE = 5121;
const ARRAY_BUFFER = 34962;

/** The white studio background the app puts behind the subject. */
const isBackground = (r: number, g: number, b: number) => r > 238 && g > 238 && b > 238;

/**
 * Fills every background pixel with the colour of the nearest subject pixel (BFS),
 * so vertices that land just outside the photo's silhouette don't turn white.
 * Returns the subject's bounding box, or null if the photo has no visible subject.
 */
export function bleedSubject(img: RgbImage): {x0: number; y0: number; x1: number; y1: number} | null {
  const {width: w, height: h, data} = img;
  const filled = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let i = 0; i < w * h; i++) {
    if (isBackground(data[i * 3]!, data[i * 3 + 1]!, data[i * 3 + 2]!)) continue;
    filled[i] = 1;
    queue[tail++] = i;
    const x = i % w, y = (i / w) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  // A blank or nearly blank photo: nothing sensible to project.
  if (tail < w * h * 0.002) return null;
  // The outline is a pale blend of subject and white; drop a thin rim so it takes colours from inside.
  for (let pass = 0, rim = Math.max(2, Math.round(Math.max(w, h) * 0.008)); pass < rim; pass++) {
    const edge: number[] = [];
    for (let i = 0; i < w * h; i++) {
      if (!filled[i]) continue;
      const x = i % w;
      if ((x > 0 && !filled[i - 1]) || (x < w - 1 && !filled[i + 1]) || (i >= w && !filled[i - w]) || (i + w < w * h && !filled[i + w])) edge.push(i);
    }
    if (edge.length * 4 >= tail) break; // keep thin subjects
    for (const i of edge) filled[i] = 0;
    tail -= edge.length;
  }
  tail = 0;
  for (let i = 0; i < w * h; i++) if (filled[i]) queue[tail++] = i;
  while (head < tail) {
    const i = queue[head++]!;
    const x = i % w;
    for (const n of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (n < 0 || n >= w * h || filled[n]) continue;
      filled[n] = 1;
      data.copyWithin(n * 3, i * 3, i * 3 + 3);
      queue[tail++] = n;
    }
  }
  return {x0, y0, x1, y1};
}

const srgbToLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

/** One photo of the object and where the camera stood. */
export interface PhotoView {
  image: RgbImage;
  /** Camera position around the object in degrees, walking to the right: 0 front, 90 right side, 180 back, 270 left side. */
  yaw: number;
}

type PreparedView = {img: RgbImage; box: {x0: number; y0: number; x1: number; y1: number}; yaw: number};

/** Vertices at the same position (marching meshes and hard edges repeat them) share one colour. */
function groupByPosition(positions: Float32Array): {group: Int32Array; count: number} {
  const ids = new Map<string, number>();
  const group = new Int32Array(positions.length / 3);
  for (let v = 0; v < group.length; v++) {
    const k = `${Math.round(positions[v * 3]! * 1e5)},${Math.round(positions[v * 3 + 1]! * 1e5)},${Math.round(positions[v * 3 + 2]! * 1e5)}`;
    let g = ids.get(k);
    if (g === undefined) ids.set(k, (g = ids.size));
    group[v] = g;
  }
  return {group, count: ids.size};
}

/**
 * Colours every vertex from the photos (linear RGB, 0..1 floats):
 *  1. each view is rendered into a small depth buffer, so only surface the camera
 *     really saw takes its colour (no more front colours shot through to the back);
 *  2. a vertex seen by several views blends them, favouring the view it faces most;
 *  3. surface no photo saw: with one photo, the front colours mirrored through (keeps
 *     bands and stripes at the right height all round); with several photos the gaps
 *     are small, so they take the nearest seen colour across the mesh. Smoothing
 *     passes then blend the seam.
 */
export function colorsFromViews(positions: Float32Array, indices: Uint32Array, normals: Float32Array, views: PreparedView[]): Float32Array {
  const n = positions.length / 3;
  const {group, count: groups} = groupByPosition(positions);
  const acc = new Float32Array(groups * 3);
  const weight = new Float32Array(groups);
  const lut = Array.from({length: 256}, (_, i) => srgbToLinear(i));

  let extent = 0;
  for (let i = 0; i < positions.length; i++) extent = Math.max(extent, Math.abs(positions[i]!));
  const R = 256;
  const eps = extent * 0.02;

  for (const view of views) {
    const t = (view.yaw * Math.PI) / 180;
    const dx = Math.sin(t), dz = Math.cos(t); // towards the camera
    const rx = Math.cos(t), rz = -Math.sin(t); // the photo's "right"
    const u = new Float32Array(n), w = new Float32Array(n), depth = new Float32Array(n);
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (let v = 0; v < n; v++) {
      const x = positions[v * 3]!, y = positions[v * 3 + 1]!, z = positions[v * 3 + 2]!;
      u[v] = x * rx + z * rz;
      w[v] = y;
      depth[v] = x * dx + z * dz;
      minU = Math.min(minU, u[v]!); maxU = Math.max(maxU, u[v]!);
      minV = Math.min(minV, y); maxV = Math.max(maxV, y);
    }
    const su = (R - 1) / (maxU - minU || 1), sv = (R - 1) / (maxV - minV || 1);
    const zbuf = new Float32Array(R * R).fill(-Infinity);
    for (let k = 0; k < indices.length; k += 3) {
      const a = indices[k]!, b = indices[k + 1]!, c = indices[k + 2]!;
      const ax = (u[a]! - minU) * su, ay = (maxV - w[a]!) * sv;
      const bx = (u[b]! - minU) * su, by = (maxV - w[b]!) * sv;
      const cx = (u[c]! - minU) * su, cy = (maxV - w[c]!) * sv;
      const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(den) < 1e-9) continue;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(R - 1, Math.ceil(Math.max(ax, bx, cx)));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(R - 1, Math.ceil(Math.max(ay, by, cy)));
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den;
          const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den;
          const l3 = 1 - l1 - l2;
          if (l1 < -0.01 || l2 < -0.01 || l3 < -0.01) continue;
          const d = l1 * depth[a]! + l2 * depth[b]! + l3 * depth[c]!;
          if (d > zbuf[py * R + px]!) zbuf[py * R + px] = d;
        }
      }
    }
    // Map the mesh's bounds in this view onto the subject's bounds in the photo.
    const {img, box} = view;
    const pu = (box.x1 - box.x0) / (maxU - minU || 1), pv = (box.y1 - box.y0) / (maxV - minV || 1);
    for (let v = 0; v < n; v++) {
      const facing = normals[v * 3]! * dx + normals[v * 3 + 2]! * dz;
      if (facing <= 0.05) continue;
      const zx = Math.min(R - 1, Math.round((u[v]! - minU) * su)), zy = Math.min(R - 1, Math.round((maxV - w[v]!) * sv));
      if (depth[v]! < zbuf[zy * R + zx]! - eps) continue; // something nearer hides it
      const px = Math.min(img.width - 1, Math.max(0, Math.round(box.x0 + (u[v]! - minU) * pu)));
      const py = Math.min(img.height - 1, Math.max(0, Math.round(box.y1 - (w[v]! - minV) * pv)));
      const p = (py * img.width + px) * 3;
      const k = facing * facing;
      const g = group[v]!;
      acc[g * 3] += lut[img.data[p]!]! * k;
      acc[g * 3 + 1] += lut[img.data[p + 1]!]! * k;
      acc[g * 3 + 2] += lut[img.data[p + 2]!]! * k;
      weight[g] += k;
    }
  }

  // Neighbours between position groups (CSR) for the fill and the smoothing.
  const degree = new Int32Array(groups + 1);
  const edges: Array<[number, number]> = [];
  for (let k = 0; k < indices.length; k += 3) {
    for (let e = 0; e < 3; e++) {
      const a = group[indices[k + e]!]!, b = group[indices[k + ((e + 1) % 3)]!]!;
      if (a !== b) edges.push([a, b]);
    }
  }
  for (const [a, b] of edges) {
    degree[a + 1]++;
    degree[b + 1]++;
  }
  for (let g = 0; g < groups; g++) degree[g + 1] += degree[g]!;
  const fillAt = degree.slice(0, groups);
  const adj = new Int32Array(degree[groups]!);
  for (const [a, b] of edges) {
    adj[fillAt[a]!++] = b;
    adj[fillAt[b]!++] = a;
  }

  const color = new Float32Array(groups * 3);
  const seen = new Uint8Array(groups);
  const queue = new Int32Array(groups);
  let head = 0, tail = 0;
  for (let g = 0; g < groups; g++) {
    if (weight[g]! <= 0) continue;
    for (let c = 0; c < 3; c++) color[g * 3 + c] = acc[g * 3 + c]! / weight[g]!;
    seen[g] = 1;
    queue[tail++] = g;
  }
  const photographed = seen.slice();
  // One photo: mirror the front through to the unseen side.
  if (views.length === 1) {
    const front = frontProjection(positions, views[0]!, lut);
    for (let v = 0; v < n; v++) {
      const g = group[v]!;
      if (seen[g]) continue;
      seen[g] = 1;
      color.set(front.subarray(v * 3, v * 3 + 3), g * 3);
    }
  }
  while (head < tail) {
    const g = queue[head++]!;
    for (let k = degree[g]!; k < degree[g + 1]!; k++) {
      const h = adj[k]!;
      if (seen[h]) continue;
      seen[h] = 1;
      color.copyWithin(h * 3, g * 3, g * 3 + 3);
      queue[tail++] = h;
    }
  }
  // Blend the hidden side and the seam: average hidden vertices with their neighbours (seen ones stay put).
  for (let pass = 0; pass < (views.length === 1 ? 4 : 12); pass++) {
    for (let g = 0; g < groups; g++) {
      if (photographed[g] || degree[g + 1] === degree[g]) continue;
      let r = 0, gg = 0, b = 0;
      const deg = degree[g + 1]! - degree[g]!;
      for (let k = degree[g]!; k < degree[g + 1]!; k++) {
        const h = adj[k]!;
        r += color[h * 3]!; gg += color[h * 3 + 1]!; b += color[h * 3 + 2]!;
      }
      color[g * 3] = r / deg; color[g * 3 + 1] = gg / deg; color[g * 3 + 2] = b / deg;
    }
  }
  const out = new Float32Array(n * 3);
  let fallback: Float32Array | undefined;
  for (let v = 0; v < n; v++) {
    const g = group[v]!;
    // A part no photo saw and no path reaches (a loose piece): use the plain front projection.
    if (!seen[g]) {
      fallback ??= frontProjection(positions, views[0]!, lut);
      out.set(fallback.subarray(v * 3, v * 3 + 3), v * 3);
      continue;
    }
    out.set(color.subarray(g * 3, g * 3 + 3), v * 3);
  }
  return out;
}

/** Every vertex coloured straight through from one view, ignoring what hides it (linear RGB). */
function frontProjection(positions: Float32Array, view: PreparedView, lut: number[]): Float32Array {
  const n = positions.length / 3;
  const t = (view.yaw * Math.PI) / 180;
  const rx = Math.cos(t), rz = -Math.sin(t);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let v = 0; v < n; v++) {
    const u = positions[v * 3]! * rx + positions[v * 3 + 2]! * rz, y = positions[v * 3 + 1]!;
    minU = Math.min(minU, u); maxU = Math.max(maxU, u);
    minV = Math.min(minV, y); maxV = Math.max(maxV, y);
  }
  const {img, box} = view;
  const out = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) {
    const u = positions[v * 3]! * rx + positions[v * 3 + 2]! * rz;
    const px = Math.min(img.width - 1, Math.max(0, Math.round(box.x0 + ((u - minU) * (box.x1 - box.x0)) / (maxU - minU || 1))));
    const py = Math.min(img.height - 1, Math.max(0, Math.round(box.y1 - ((positions[v * 3 + 1]! - minV) * (box.y1 - box.y0)) / (maxV - minV || 1))));
    const p = (py * img.width + px) * 3;
    for (let c = 0; c < 3; c++) out[v * 3 + c] = lut[img.data[p + c]!]!;
  }
  return out;
}

/**
 * Adds COLOR_0 from one or more photos to every primitive and makes its material
 * white so the colours show. Returns null when there's nothing to do: the mesh is
 * already textured or coloured, or no photo shows a subject.
 */
export function paintGlbFromViews(glb: Buffer, photos: PhotoView[]): Buffer | null {
  const {json: parsed, bin} = parseGlb(glb);
  const json = parsed as unknown as Gltf;
  const prims = (json.meshes ?? []).flatMap(m => m.primitives);
  if (!prims.length || json.images?.length || prims.some(p => p.attributes.COLOR_0 !== undefined)) return null;
  const views: PreparedView[] = [];
  for (const photo of photos) {
    const img = {...photo.image, data: Uint8Array.from(photo.image.data)};
    const box = bleedSubject(img);
    if (box) views.push({img, box, yaw: photo.yaw});
  }
  if (!views.length) return null;

  const readFloats = (index: number, comps: number) => {
    const acc = json.accessors[index]!;
    const view = json.bufferViews[acc.bufferView!]!;
    if (acc.componentType !== FLOAT || view.buffer !== 0) return null;
    const stride = view.byteStride ?? comps * 4;
    const base = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const out = new Float32Array(acc.count * comps);
    for (let v = 0; v < acc.count; v++) for (let c = 0; c < comps; c++) out[v * comps + c] = bin.readFloatLE(base + v * stride + c * 4);
    return out;
  };
  const readIndices = (index: number | undefined, count: number) => {
    if (index === undefined) return Uint32Array.from({length: count}, (_, i) => i);
    const acc = json.accessors[index]!;
    const view = json.bufferViews[acc.bufferView!]!;
    const size = acc.componentType === 5125 ? 4 : acc.componentType === 5123 ? 2 : 1;
    const base = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    return Uint32Array.from({length: acc.count}, (_, i) => bin.readUIntLE(base + i * size, size));
  };

  // One colour accessor per POSITION accessor (primitives may share one).
  const colorFor = new Map<number, number>();
  const parts: Buffer[] = [bin, Buffer.alloc(((bin.length + 3) & ~3) - bin.length)];
  let offset = (bin.length + 3) & ~3;
  for (const prim of prims) {
    const posIndex = prim.attributes.POSITION;
    if (posIndex === undefined) continue;
    if (!colorFor.has(posIndex)) {
      const positions = readFloats(posIndex, 3);
      if (!positions) continue;
      const indices = readIndices(prim.indices, positions.length / 3);
      const normals = (prim.attributes.NORMAL !== undefined && readFloats(prim.attributes.NORMAL, 3)) || smoothNormals({positions, indices});
      const linear = colorsFromViews(positions, indices, normals, views);
      const colors = Buffer.alloc((linear.length / 3) * 4);
      for (let v = 0; v < linear.length / 3; v++) {
        for (let c = 0; c < 3; c++) colors[v * 4 + c] = Math.round(Math.min(1, Math.max(0, linear[v * 3 + c]!)) * 255);
        colors[v * 4 + 3] = 255;
      }
      json.bufferViews.push({buffer: 0, byteOffset: offset, byteLength: colors.length, target: ARRAY_BUFFER});
      json.accessors.push({bufferView: json.bufferViews.length - 1, componentType: UNSIGNED_BYTE, normalized: true, count: linear.length / 3, type: 'VEC4'});
      colorFor.set(posIndex, json.accessors.length - 1);
      parts.push(colors);
      offset += colors.length; // already a multiple of 4
    }
    const color = colorFor.get(posIndex);
    if (color === undefined) continue;
    prim.attributes.COLOR_0 = color;
    const material = prim.material !== undefined ? json.materials?.[prim.material] : undefined;
    if (material) material.pbrMetallicRoughness = {...material.pbrMetallicRoughness, baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.7};
  }
  if (!colorFor.size) return null;
  const newBin = Buffer.concat(parts);
  json.buffers[0]!.byteLength = newBin.length;
  return buildGlb(json as never, newBin);
}

/** One photo, taken from the front. */
export const paintGlbFromPhoto = (glb: Buffer, photo: RgbImage): Buffer | null => paintGlbFromViews(glb, [{image: photo, yaw: 0}]);

const run = promisify(execFile);

/** Decodes a photo with macOS `sips` (to a 24-bit BMP), downscaled to at most `maxSize` px. */
export async function readPhotoRgb(photoPath: string, maxSize = 512): Promise<RgbImage> {
  const bmp = path.join(os.tmpdir(), `threed-photo-${randomUUID()}.bmp`);
  try {
    await run('sips', ['-Z', String(maxSize), '-s', 'format', 'bmp', photoPath, '--out', bmp]);
    return decodeBmp(await fs.readFile(bmp));
  } finally {
    await fs.rm(bmp, {force: true});
  }
}

/** Uncompressed 24/32-bit BMP -> RGB, top row first. */
export function decodeBmp(buf: Buffer): RgbImage {
  if (buf.toString('latin1', 0, 2) !== 'BM') throw new Error('Not a BMP file');
  const dataOffset = buf.readUInt32LE(10);
  const width = buf.readInt32LE(18);
  const rawHeight = buf.readInt32LE(22);
  const bpp = buf.readUInt16LE(28);
  const compression = buf.readUInt32LE(30);
  if ((bpp !== 24 && bpp !== 32) || (compression !== 0 && compression !== 3)) throw new Error(`Unsupported BMP (${bpp} bpp, compression ${compression})`);
  const height = Math.abs(rawHeight);
  const bytes = bpp / 8;
  const rowSize = (width * bytes + 3) & ~3;
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const row = dataOffset + (rawHeight > 0 ? height - 1 - y : y) * rowSize;
    for (let x = 0; x < width; x++) {
      const s = row + x * bytes;
      const d = (y * width + x) * 3;
      data[d] = buf[s + 2]!;
      data[d + 1] = buf[s + 1]!;
      data[d + 2] = buf[s]!;
    }
  }
  return {width, height, data};
}

/** Paints a GLB file in place from the photo it was made from. Best effort: on any failure the original stays. */
export const paintGlbFileFromPhoto = (glbPath: string, photoPath: string) => paintGlbFileFromPhotos(glbPath, [{path: photoPath, yaw: 0}]);

/** Paints a GLB file in place from photos taken around it (yaw as in PhotoView). Best effort. */
export async function paintGlbFileFromPhotos(glbPath: string, photos: {path: string; yaw: number}[]): Promise<boolean> {
  try {
    const views = await Promise.all(photos.map(async p => ({image: await readPhotoRgb(p.path), yaw: p.yaw})));
    const out = paintGlbFromViews(await fs.readFile(glbPath), views);
    if (!out) return false;
    const tmp = `${glbPath}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, out);
    await fs.rename(tmp, glbPath);
    return true;
  } catch (e) {
    console.warn(`[glb] could not colour ${glbPath} from the photo: ${(e as Error).message}`);
    return false;
  }
}
