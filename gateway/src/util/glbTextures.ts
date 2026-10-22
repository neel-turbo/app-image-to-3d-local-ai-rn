import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';

/**
 * Android Scene Viewer silently drops textures it can't handle (Object Capture
 * writes one 4096² PNG, ~20 MB) and shows a grey model, while model-viewer
 * renders it fine. Shrinking every embedded image to <= 2048 px JPEG keeps
 * colours in AR and makes the GLB a fraction of the size.
 */
export const AR_MAX_TEXTURE = 2048;

type Gltf = {
  images?: {bufferView?: number; mimeType?: string; uri?: string}[];
  bufferViews: {buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; target?: number}[];
  buffers: {byteLength: number; uri?: string}[];
};

/** Resizes one image; returns the new bytes and mime type, or null to keep the original. */
export type ImageResizer = (data: Buffer, mimeType: string, maxSize: number) => Promise<{data: Buffer; mimeType: string} | null>;

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const pad4 = (n: number) => (n + 3) & ~3;

export function parseGlb(glb: Buffer): {json: Gltf; bin: Buffer} {
  if (glb.readUInt32LE(0) !== GLB_MAGIC) throw new Error('Not a GLB file');
  const jsonLen = glb.readUInt32LE(12);
  if (glb.readUInt32LE(16) !== CHUNK_JSON) throw new Error('GLB has no JSON chunk');
  const json = JSON.parse(glb.subarray(20, 20 + jsonLen).toString('utf8')) as Gltf;
  const binStart = 20 + jsonLen;
  const bin = binStart + 8 <= glb.length && glb.readUInt32LE(binStart + 4) === CHUNK_BIN ? glb.subarray(binStart + 8, binStart + 8 + glb.readUInt32LE(binStart)) : Buffer.alloc(0);
  return {json, bin};
}

export function buildGlb(json: Gltf, bin: Buffer): Buffer {
  const jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPadded = Buffer.concat([jsonBuf, Buffer.alloc(pad4(jsonBuf.length) - jsonBuf.length, 0x20)]);
  const binPadded = Buffer.concat([bin, Buffer.alloc(pad4(bin.length) - bin.length)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(GLB_MAGIC, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonPadded.length + (bin.length ? 8 + binPadded.length : 0), 8);
  const chunk = (type: number, data: Buffer) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(data.length, 0);
    h.writeUInt32LE(type, 4);
    return [h, data];
  };
  return Buffer.concat([header, ...chunk(CHUNK_JSON, jsonPadded), ...(bin.length ? chunk(CHUNK_BIN, binPadded) : [])]);
}

/** Replaces embedded images via `resize`, repacking the binary chunk. Returns null if nothing changed. */
export async function shrinkGlbImages(glb: Buffer, resize: ImageResizer, maxSize = AR_MAX_TEXTURE): Promise<Buffer | null> {
  const {json, bin} = parseGlb(glb);
  const replaced = new Map<number, Buffer>();
  for (const image of json.images ?? []) {
    if (image.bufferView === undefined) continue;
    const view = json.bufferViews[image.bufferView]!;
    const data = bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
    const out = await resize(Buffer.from(data), image.mimeType ?? 'image/png', maxSize);
    if (!out) continue;
    replaced.set(image.bufferView, out.data);
    image.mimeType = out.mimeType;
  }
  if (!replaced.size) return null;

  // Repack every view of buffer 0 in order, 4-byte aligned; accessors keep their view-relative offsets.
  const parts: Buffer[] = [];
  let offset = 0;
  json.bufferViews.forEach((view, i) => {
    if (view.buffer !== 0) return;
    const data = replaced.get(i) ?? bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
    const aligned = pad4(offset);
    if (aligned > offset) parts.push(Buffer.alloc(aligned - offset));
    view.byteOffset = aligned;
    view.byteLength = data.length;
    parts.push(data);
    offset = aligned + data.length;
  });
  const newBin = Buffer.concat(parts);
  json.buffers[0]!.byteLength = newBin.length;
  return buildGlb(json, newBin);
}

const run = promisify(execFile);

/** macOS `sips`: scale the longest side to `maxSize` and re-encode as JPEG (opaque photo textures). */
export const sipsResizer: ImageResizer = async (data, mimeType, maxSize) => {
  if (mimeType !== 'image/png' && mimeType !== 'image/jpeg') return null;
  const base = path.join(os.tmpdir(), `threed-tex-${randomUUID()}`);
  const src = `${base}${mimeType === 'image/png' ? '.png' : '.jpg'}`;
  const dst = `${base}-out.jpg`;
  try {
    await fs.writeFile(src, data);
    const {stdout} = await run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'hasAlpha', src]);
    const num = (key: string) => Number(new RegExp(`${key}: (\\d+)`).exec(stdout)?.[1] ?? 0);
    const hasAlpha = /hasAlpha: yes/.test(stdout);
    if (hasAlpha) return null; // JPEG would drop transparency
    if (Math.max(num('pixelWidth'), num('pixelHeight')) <= maxSize && mimeType === 'image/jpeg') return null;
    await run('sips', ['-Z', String(maxSize), '-s', 'format', 'jpeg', '-s', 'formatOptions', '85', src, '--out', dst]);
    return {data: await fs.readFile(dst), mimeType: 'image/jpeg'};
  } finally {
    await Promise.all([fs.rm(src, {force: true}), fs.rm(dst, {force: true})]);
  }
};

/** Shrinks textures in a GLB file in place. Best effort: on any failure the original stays. */
export async function shrinkGlbTexturesFile(glbPath: string, resize: ImageResizer = sipsResizer, maxSize = AR_MAX_TEXTURE): Promise<boolean> {
  try {
    const out = await shrinkGlbImages(await fs.readFile(glbPath), resize, maxSize);
    if (!out) return false;
    const tmp = `${glbPath}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, out);
    await fs.rename(tmp, glbPath);
    return true;
  } catch (e) {
    console.warn(`[glb] could not shrink textures in ${glbPath}: ${(e as Error).message}`);
    return false;
  }
}
