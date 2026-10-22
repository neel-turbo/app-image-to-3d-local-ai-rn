import fs from 'node:fs/promises';

/** OBJ (+MTL/textures) -> binary glTF, so model-viewer and Android Scene Viewer can show it. */
export async function objToGlb(objPath: string, glbPath: string): Promise<void> {
  const mod = (await import('obj2gltf')) as unknown as {default?: Obj2Gltf} & Obj2Gltf;
  const obj2gltf: Obj2Gltf = mod.default ?? mod;
  const glb = await obj2gltf(objPath, {binary: true});
  await fs.writeFile(glbPath, glb);
}

type Obj2Gltf = (path: string, options: {binary: boolean}) => Promise<Buffer>;
