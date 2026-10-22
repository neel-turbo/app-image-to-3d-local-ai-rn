import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {buildApp} from '../src/app';
import {PairingManager} from '../src/auth';
import {loadConfig} from '../src/config';
import {createMockEngines, type Engines} from '../src/services';

export async function tempDir(prefix = 'threed-gw-'): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

/** A real, listening gateway on 127.0.0.1:<random> with mock AI engines. */
export async function startGateway(opts: {engines?: Partial<Engines>; otaDir?: string; minPhotos?: number; mock?: boolean} = {}) {
  const dataDir = await tempDir();
  const otaDir = opts.otaDir ?? (await tempDir('threed-ota-'));
  const config = {...loadConfig({THREED_DATA_DIR: dataDir, THREED_OTA_DIR: otaDir, THREED_GATEWAY_NAME: 'Test Mac', THREED_MOCK_SERVICES: opts.mock ? '1' : '0'}), port: 0, host: '127.0.0.1'};
  let code = '';
  const pairing = new PairingManager(dataDir, {onCode: c => (code = c)});
  const engines = {...createMockEngines({stepMs: 5}), ...opts.engines} as Engines;
  const {app, queue} = await buildApp({
    config,
    engines,
    pairing,
    minPhotogrammetryPhotos: opts.minPhotos ?? 3,
    modelViewerJs: require.resolve('@google/model-viewer/dist/model-viewer.min.js'),
  });
  await app.listen({host: '127.0.0.1', port: 0});
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}`;
  await pairing.load();
  return {
    app,
    queue,
    base,
    dataDir,
    otaDir,
    pairing,
    engines,
    get code() {
      return code;
    },
    async pair(): Promise<string> {
      const res = await fetch(`${base}/api/v1/pair`, {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({code: pairing.currentCode(), deviceName: 'Test phone', deviceId: 'device-1'}),
      });
      return ((await res.json()) as {token: string}).token;
    },
    async close() {
      await queue.idle();
      await app.close();
      await fs.rm(dataDir, {recursive: true, force: true});
    },
  };
}

/** Small but valid JPEG-ish payload: distinct bytes per index so SHA-256 differs. */
export function photoBlob(index: number): Blob {
  const bytes = new Uint8Array(2048);
  // JPEG signature (FF D8 FF): the gateway checks it.
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  for (let i = 3; i < bytes.length; i++) bytes[i] = (i * 31 + index * 7) % 256;
  return new Blob([bytes], {type: 'image/jpeg'});
}
