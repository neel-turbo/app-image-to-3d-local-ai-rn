/**
 * One-off: fix already-generated models. New models are fixed at conversion time.
 *  - Shrink textures so they keep their colours in Android AR (Scene Viewer).
 *  - Colour grey single-photo (Hunyuan3D) models from their source photo (the thumbnail).
 *   pnpm --filter @threed/gateway fix-ar-textures
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {loadConfig} from './config';
import {fileSize, readJson, sha256File, writeJson} from './util/fsx';
import {shrinkGlbTexturesFile} from './util/glbTextures';
import {paintGlbFileFromPhoto} from './util/glbVertexColors';

type Meta = {kind?: string; files: {glb?: {sizeBytes: number; sha256: string}}};

async function main() {
  const modelsDir = path.join(loadConfig().dataDir, 'models');
  const ids = await fs.readdir(modelsDir).catch(() => [] as string[]);
  let fixed = 0;
  for (const id of ids) {
    const glb = path.join(modelsDir, id, 'model.glb');
    const metaFile = path.join(modelsDir, id, 'meta.json');
    const before = await fileSize(glb);
    if (before === null) continue;
    const meta = await readJson<Meta | null>(metaFile, null);
    const thumbnail = path.join(modelsDir, id, 'thumbnail.jpg');
    const painted = meta?.kind === 'image-to-3d' && (await fileSize(thumbnail)) !== null && (await paintGlbFileFromPhoto(glb, thumbnail));
    const shrunk = await shrinkGlbTexturesFile(glb);
    if (!painted && !shrunk) continue;
    if (meta?.files.glb) {
      meta.files.glb = {sizeBytes: (await fileSize(glb)) ?? 0, sha256: await sha256File(glb)};
      await writeJson(metaFile, meta);
    }
    fixed++;
    const what = [painted && 'coloured from photo', shrunk && 'textures shrunk'].filter(Boolean).join(', ');
    console.log(`  ✓ ${id}: ${what}; ${(before / 1e6).toFixed(1)} MB → ${(((await fileSize(glb)) ?? 0) / 1e6).toFixed(1)} MB`);
  }
  console.log(`  ${fixed} of ${ids.length} models updated.`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
