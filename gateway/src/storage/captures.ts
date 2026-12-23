import fs from 'node:fs/promises';
import path from 'node:path';
import type {CaptureMode} from '@threed/contracts';
import {ensureDir, isSafeId, readJson, sha256File, shortId, writeJson} from '../util/fsx';

export interface CaptureMeta {
  id: string;
  mode: CaptureMode;
  title: string;
  createdAt: string;
  photos: Array<{id: string; file: string; sha256: string; index: number}>;
}

/** A full photo set is 36; this leaves room for extras and stops one capture filling the disk. */
export const MAX_PHOTOS_PER_CAPTURE = 200;

/** captures/<id>/meta.json + captures/<id>/photos/NNN.jpg */
export class CaptureStore {
  constructor(private readonly root: string) {}

  /** Uploads to one capture take turns: each reads and rewrites its meta.json. */
  private readonly turns = new Map<string, Promise<unknown>>();
  private inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
    const result = (this.turns.get(id) ?? Promise.resolve()).then(work, work);
    const settled = result.catch(() => undefined).then(() => {
      if (this.turns.get(id) === settled) this.turns.delete(id);
    });
    this.turns.set(id, settled);
    return result;
  }

  dir(id: string) {
    if (!isSafeId(id)) throw new Error('Invalid capture id');
    return path.join(this.root, 'captures', id);
  }
  photosDir(id: string) {
    return path.join(this.dir(id), 'photos');
  }

  async create(mode: CaptureMode, title?: string): Promise<CaptureMeta> {
    const meta: CaptureMeta = {id: shortId('cap'), mode, title: title?.trim() || 'Untitled capture', createdAt: new Date().toISOString(), photos: []};
    await ensureDir(this.photosDir(meta.id));
    await writeJson(path.join(this.dir(meta.id), 'meta.json'), meta);
    return meta;
  }

  async get(id: string): Promise<CaptureMeta | null> {
    if (!isSafeId(id)) return null;
    return readJson<CaptureMeta | null>(path.join(this.dir(id), 'meta.json'), null);
  }

  /**
   * Moves an uploaded temp file into the capture. Idempotent: the same SHA-256
   * (computed natively on the phone, re-verified here) is stored only once.
   */
  addPhoto(id: string, tempFile: string, index: number, claimedSha256?: string): Promise<{photoId: string; duplicate: boolean; count: number; sha256: string}> {
    return this.inTurn(id, () => this.store(id, tempFile, index, claimedSha256));
  }

  private async store(id: string, tempFile: string, index: number, claimedSha256?: string) {
    const meta = await this.get(id);
    if (!meta) throw Object.assign(new Error('Capture not found'), {statusCode: 404});
    const sha256 = await sha256File(tempFile);
    if (claimedSha256 && /^[a-f0-9]{64}$/.test(claimedSha256) && claimedSha256 !== sha256) {
      await fs.rm(tempFile, {force: true});
      throw Object.assign(new Error('Upload corrupted: SHA-256 mismatch'), {statusCode: 422});
    }
    const existing = meta.photos.find(p => p.sha256 === sha256);
    if (existing) {
      await fs.rm(tempFile, {force: true});
      return {photoId: existing.id, duplicate: true, count: meta.photos.length, sha256};
    }
    if (meta.photos.length >= MAX_PHOTOS_PER_CAPTURE) {
      throw Object.assign(new Error(`This capture already has ${MAX_PHOTOS_PER_CAPTURE} photos.`), {statusCode: 409, code: 'too_many_photos'});
    }
    const photoId = `p${String(meta.photos.length).padStart(3, '0')}`;
    const file = path.join(this.photosDir(id), `${photoId}.jpg`);
    await fs.rename(tempFile, file).catch(async () => {
      await fs.copyFile(tempFile, file);
      await fs.rm(tempFile, {force: true});
    });
    meta.photos.push({id: photoId, file, sha256, index});
    await writeJson(path.join(this.dir(id), 'meta.json'), meta);
    return {photoId, duplicate: false, count: meta.photos.length, sha256};
  }
}
