import fs from 'node:fs/promises';
import path from 'node:path';
import type {JobKind, ModelFileKind, ModelSummary} from '@threed/contracts';
import {ensureDir, fileSize, isSafeId, readJson, sha256File, shortId, writeJson} from '../util/fsx';

const FILE_NAMES: Record<ModelFileKind, string> = {glb: 'model.glb', arGlb: 'model-ar.glb', usdz: 'model.usdz', thumbnail: 'thumbnail.jpg'};
export const CONTENT_TYPES: Record<ModelFileKind, string> = {
  glb: 'model/gltf-binary',
  arGlb: 'model/gltf-binary',
  usdz: 'model/vnd.usdz+zip',
  thumbnail: 'image/jpeg',
};

/** models/<id>/{model.glb, model.usdz, thumbnail.jpg, meta.json} */
export class ModelStore {
  constructor(private readonly root: string) {}

  private get base() {
    return path.join(this.root, 'models');
  }
  dir(id: string) {
    if (!isSafeId(id)) throw new Error('Invalid model id');
    return path.join(this.base, id);
  }
  filePath(id: string, kind: ModelFileKind) {
    return path.join(this.dir(id), FILE_NAMES[kind]);
  }

  /** Copies produced files in, hashes them and writes the summary. */
  async add(input: {title: string; kind: JobKind; sourcePhotos: number; tags?: string[]; files: Partial<Record<ModelFileKind, string>>}): Promise<ModelSummary> {
    const id = shortId('mdl');
    await ensureDir(this.dir(id));
    const files: ModelSummary['files'] = {};
    for (const [kind, src] of Object.entries(input.files) as Array<[ModelFileKind, string | undefined]>) {
      if (!src) continue;
      const dest = this.filePath(id, kind);
      await fs.copyFile(src, dest);
      files[kind] = {sizeBytes: (await fileSize(dest)) ?? 0, sha256: await sha256File(dest)};
    }
    const summary: ModelSummary = {
      id,
      title: input.title,
      kind: input.kind,
      createdAt: new Date().toISOString(),
      sourcePhotos: input.sourcePhotos,
      tags: input.tags ?? [],
      files,
    };
    await writeJson(path.join(this.dir(id), 'meta.json'), summary);
    return summary;
  }

  async list(): Promise<ModelSummary[]> {
    await ensureDir(this.base);
    const ids = (await fs.readdir(this.base)).filter(isSafeId);
    const metas = await Promise.all(ids.map(id => readJson<ModelSummary | null>(path.join(this.base, id, 'meta.json'), null)));
    return metas.filter((m): m is ModelSummary => !!m).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async get(id: string): Promise<ModelSummary | null> {
    if (!isSafeId(id)) return null;
    return readJson<ModelSummary | null>(path.join(this.dir(id), 'meta.json'), null);
  }

  async remove(id: string): Promise<boolean> {
    if (!(await this.get(id))) return false;
    await fs.rm(this.dir(id), {recursive: true, force: true});
    return true;
  }
}
