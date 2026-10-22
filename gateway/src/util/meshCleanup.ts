import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import {buildGlb, parseGlb} from './glbTextures';

/**
 * Clean-up for AI-generated meshes (Hunyuan3D via ComfyUI). Its marching output is
 * dense (~180k triangles), has no normals (viewers draw it faceted), and often
 * carries small floating blobs and pinholes. Steps, all on the Mac:
 *   weld → outward orientation → drop floaters → fill small holes → simplify → smooth normals.
 * Pure geometry here; the GLB plumbing is at the bottom.
 */

export interface Mesh {
  /** xyz per vertex. */
  positions: Float32Array;
  /** Three vertex indices per triangle. */
  indices: Uint32Array;
}

/** Merges vertices at the same position (marching output repeats them per cell). */
export function weld(mesh: Mesh, epsilon = 1e-6): Mesh {
  const {positions, indices} = mesh;
  const count = positions.length / 3;
  const key = (i: number) =>
    `${Math.round(positions[i * 3]! / epsilon)},${Math.round(positions[i * 3 + 1]! / epsilon)},${Math.round(positions[i * 3 + 2]! / epsilon)}`;
  const seen = new Map<string, number>();
  const remap = new Uint32Array(count);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const k = key(i);
    let j = seen.get(k);
    if (j === undefined) {
      j = out.length / 3;
      seen.set(k, j);
      out.push(positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!);
    }
    remap[i] = j;
  }
  // Drop triangles that collapsed onto an edge or a point.
  const tris: number[] = [];
  for (let t = 0; t < indices.length; t += 3) {
    const a = remap[indices[t]!]!, b = remap[indices[t + 1]!]!, c = remap[indices[t + 2]!]!;
    if (a !== b && b !== c && a !== c) tris.push(a, b, c);
  }
  return {positions: new Float32Array(out), indices: new Uint32Array(tris)};
}

/** Signed volume (positive when triangles wind counter-clockwise seen from outside). */
export function signedVolume({positions: p, indices: ix}: Mesh): number {
  let v = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t]! * 3, b = ix[t + 1]! * 3, c = ix[t + 2]! * 3;
    v += p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) - p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!);
  }
  return v / 6;
}

/** Flips every triangle if the mesh is inside-out, so normals point outward. */
export function orientOutward(mesh: Mesh): Mesh {
  if (signedVolume(mesh) >= 0) return mesh;
  const ix = Uint32Array.from(mesh.indices);
  for (let t = 0; t < ix.length; t += 3) [ix[t + 1], ix[t + 2]] = [ix[t + 2]!, ix[t + 1]!];
  return {...mesh, indices: ix};
}

/**
 * Removes floating blobs: connected parts with fewer than `minFraction` of the
 * biggest part's triangles. Real separate parts (a handle the AI didn't join)
 * are usually far bigger than that and stay.
 */
export function removeFloaters(mesh: Mesh, minFraction = 0.05): Mesh {
  const {indices} = mesh;
  const parent = Int32Array.from({length: mesh.positions.length / 3}, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]!]!;
    return x;
  };
  for (let t = 0; t < indices.length; t += 3) {
    const a = find(indices[t]!);
    for (const v of [indices[t + 1]!, indices[t + 2]!]) {
      const b = find(v);
      if (a !== b) parent[b] = a;
    }
  }
  const tris = new Map<number, number>();
  for (let t = 0; t < indices.length; t += 3) {
    const r = find(indices[t]!);
    tris.set(r, (tris.get(r) ?? 0) + 1);
  }
  const biggest = Math.max(0, ...tris.values());
  const keep: number[] = [];
  for (let t = 0; t < indices.length; t += 3) {
    if (tris.get(find(indices[t]!))! >= biggest * minFraction) keep.push(indices[t]!, indices[t + 1]!, indices[t + 2]!);
  }
  return keep.length === indices.length ? mesh : compact({...mesh, indices: new Uint32Array(keep)});
}

/**
 * Closes small holes (boundary loops of up to `maxEdges` edges) with a fan around
 * the loop's centre. Bigger openings are left alone: they may be real.
 */
export function fillSmallHoles(mesh: Mesh, maxEdges = 64): Mesh {
  const {indices} = mesh;
  const directed = new Set<string>();
  for (let t = 0; t < indices.length; t += 3) {
    for (let e = 0; e < 3; e++) directed.add(`${indices[t + e]},${indices[t + ((e + 1) % 3)]}`);
  }
  // A boundary edge a→b has no twin b→a. Holes are walked the other way round (b→a) so the patch winds consistently.
  const next = new Map<number, number>();
  const ambiguous = new Set<number>();
  for (const k of directed) {
    const [a, b] = k.split(',').map(Number) as [number, number];
    if (directed.has(`${b},${a}`)) continue;
    if (next.has(b)) ambiguous.add(b);
    next.set(b, a);
  }
  const positions = Array.from(mesh.positions);
  const added: number[] = [];
  const done = new Set<number>();
  for (const start of next.keys()) {
    if (done.has(start) || ambiguous.has(start)) continue;
    const loop: number[] = [];
    let v: number | undefined = start;
    let ok = true;
    while (v !== undefined && !done.has(v)) {
      if (ambiguous.has(v) || loop.length > maxEdges) {
        ok = false;
        break;
      }
      done.add(v);
      loop.push(v);
      v = next.get(v);
    }
    if (!ok || v !== start || loop.length < 3) continue;
    const c = positions.length / 3;
    let x = 0, y = 0, z = 0;
    for (const i of loop) {
      x += positions[i * 3]!;
      y += positions[i * 3 + 1]!;
      z += positions[i * 3 + 2]!;
    }
    positions.push(x / loop.length, y / loop.length, z / loop.length);
    for (let i = 0; i < loop.length; i++) added.push(loop[i]!, loop[(i + 1) % loop.length]!, c);
  }
  if (!added.length) return mesh;
  return {positions: new Float32Array(positions), indices: Uint32Array.from([...indices, ...added])};
}

/** Drops vertices no triangle uses and renumbers the rest. */
export function compact(mesh: Mesh): Mesh {
  const remap = new Int32Array(mesh.positions.length / 3).fill(-1);
  const out: number[] = [];
  const indices = new Uint32Array(mesh.indices.length);
  mesh.indices.forEach((v, i) => {
    if (remap[v] === -1) {
      remap[v] = out.length / 3;
      out.push(mesh.positions[v * 3]!, mesh.positions[v * 3 + 1]!, mesh.positions[v * 3 + 2]!);
    }
    indices[i] = remap[v]!;
  });
  return {positions: new Float32Array(out), indices};
}

/** Area-weighted smooth vertex normals, so the surface shades smoothly instead of faceted. */
export function smoothNormals({positions: p, indices: ix}: Mesh): Float32Array {
  const n = new Float32Array(p.length);
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t]! * 3, b = ix[t + 1]! * 3, c = ix[t + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    // The cross product's length is twice the triangle's area: bigger faces count more.
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) {
      n[i] += nx;
      n[i + 1] += ny;
      n[i + 2] += nz;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const len = Math.hypot(n[i]!, n[i + 1]!, n[i + 2]!) || 1;
    n[i]! /= len;
    n[i + 1]! /= len;
    n[i + 2]! /= len;
  }
  return n;
}

/** Reduces triangles; null = keep the mesh as is. Injected so tests needn't load the WASM simplifier. */
export type Simplifier = (mesh: Mesh, targetTriangles: number) => Promise<Mesh | null>;

/** meshoptimizer (WASM): quadric simplification that stops before the shape visibly changes. */
export const meshoptSimplifier: Simplifier = async (mesh, targetTriangles) => {
  if (mesh.indices.length / 3 <= targetTriangles) return null;
  const {MeshoptSimplifier} = await import('meshoptimizer/simplifier');
  await MeshoptSimplifier.ready;
  // Error is relative to the mesh size: 0.2 % keeps the silhouette and details.
  const [indices] = MeshoptSimplifier.simplify(mesh.indices, mesh.positions, 3, targetTriangles * 3, 0.002, []);
  return compact({positions: mesh.positions, indices});
};

export interface CleanupReport {
  trianglesBefore: number;
  trianglesAfter: number;
  floatersRemoved: number;
  holesFilled: number;
}

/** The whole clean-up on one mesh. */
export async function cleanupMesh(input: Mesh, {targetTriangles = 80_000, simplify = meshoptSimplifier}: {targetTriangles?: number; simplify?: Simplifier} = {}) {
  const before = input.indices.length / 3;
  let mesh = orientOutward(weld(input));
  const welded = mesh.indices.length / 3;
  mesh = removeFloaters(mesh);
  const floatersRemoved = welded - mesh.indices.length / 3;
  const beforeHoles = mesh.positions.length / 3;
  mesh = fillSmallHoles(mesh);
  const holesFilled = mesh.positions.length / 3 - beforeHoles; // one centre vertex per hole
  mesh = (await simplify(mesh, targetTriangles)) ?? mesh;
  const normals = smoothNormals(mesh);
  const report: CleanupReport = {trianglesBefore: before, trianglesAfter: mesh.indices.length / 3, floatersRemoved, holesFilled};
  return {mesh, normals, report};
}

// ---- GLB plumbing -------------------------------------------------------------

type Gltf = {
  meshes?: {primitives: {attributes: Record<string, number>; indices?: number; material?: number; mode?: number}[]}[];
  accessors: {bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; min?: number[]; max?: number[]; normalized?: boolean}[];
  bufferViews: {buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; target?: number}[];
  buffers: {byteLength: number}[];
  images?: unknown[];
};

const FLOAT = 5126;
const UINT = 5125;
const USHORT = 5123;
const UBYTE = 5121;

/**
 * Cleans the single mesh of an AI GLB in place of its geometry; materials, nodes
 * and scenes stay. Returns null (leave the file alone) for anything else:
 * several primitives, textures, vertex colours or non-triangle meshes.
 */
export async function cleanupGlb(glb: Buffer, opts?: Parameters<typeof cleanupMesh>[1]): Promise<{glb: Buffer; report: CleanupReport} | null> {
  const {json: parsed, bin} = parseGlb(glb);
  const json = parsed as unknown as Gltf;
  const prims = (json.meshes ?? []).flatMap(m => m.primitives);
  if (prims.length !== 1 || json.images?.length) return null;
  const prim = prims[0]!;
  if ((prim.mode ?? 4) !== 4 || prim.indices === undefined || prim.attributes.POSITION === undefined) return null;
  if (Object.keys(prim.attributes).some(a => a !== 'POSITION' && a !== 'NORMAL')) return null;

  const read = (index: number) => {
    const acc = json.accessors[index]!;
    const view = json.bufferViews[acc.bufferView!]!;
    const start = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    return {acc, view, start};
  };
  const pos = read(prim.attributes.POSITION);
  if (pos.acc.componentType !== FLOAT || (pos.view.byteStride ?? 12) !== 12) return null;
  const positions = new Float32Array(pos.acc.count * 3);
  for (let i = 0; i < positions.length; i++) positions[i] = bin.readFloatLE(pos.start + i * 4);
  const idx = read(prim.indices);
  const size = idx.acc.componentType === UINT ? 4 : idx.acc.componentType === USHORT ? 2 : idx.acc.componentType === UBYTE ? 1 : 0;
  if (!size) return null;
  const indices = new Uint32Array(idx.acc.count);
  for (let i = 0; i < indices.length; i++) indices[i] = bin.readUIntLE(idx.start + i * size, size);

  const {mesh, normals, report} = await cleanupMesh({positions, indices}, opts);

  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i++) {
    min[i % 3] = Math.min(min[i % 3]!, mesh.positions[i]!);
    max[i % 3] = Math.max(max[i % 3]!, mesh.positions[i]!);
  }
  const count = mesh.positions.length / 3;
  const chunks = [Buffer.from(mesh.positions.buffer, mesh.positions.byteOffset, mesh.positions.byteLength), Buffer.from(normals.buffer), Buffer.from(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength)];
  let offset = 0;
  json.bufferViews = chunks.map((c, i) => {
    const view = {buffer: 0, byteOffset: offset, byteLength: c.length, target: i < 2 ? 34962 : 34963};
    offset += c.length; // every chunk is a multiple of 4 bytes
    return view;
  });
  json.accessors = [
    {bufferView: 0, componentType: FLOAT, count, type: 'VEC3', min, max},
    {bufferView: 1, componentType: FLOAT, count, type: 'VEC3'},
    {bufferView: 2, componentType: UINT, count: mesh.indices.length, type: 'SCALAR'},
  ];
  prim.attributes = {POSITION: 0, NORMAL: 1};
  prim.indices = 2;
  const newBin = Buffer.concat(chunks);
  json.buffers = [{byteLength: newBin.length}];
  return {glb: buildGlb(json as never, newBin), report};
}

/** Cleans a GLB file in place. Best effort: on any failure the original stays. */
export async function cleanupGlbFile(glbPath: string, opts?: Parameters<typeof cleanupMesh>[1]): Promise<CleanupReport | null> {
  try {
    const out = await cleanupGlb(await fs.readFile(glbPath), opts);
    if (!out) return null;
    const tmp = `${glbPath}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, out.glb);
    await fs.rename(tmp, glbPath);
    return out.report;
  } catch (e) {
    console.warn(`[glb] could not clean up ${glbPath}: ${(e as Error).message}`);
    return null;
  }
}
