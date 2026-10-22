#!/usr/bin/env node
/**
 * ThreeD Gateway — run on your Mac:  pnpm gateway   (or pnpm gateway:mock)
 * Bridges the phone to Ollama, ComfyUI and Apple Object Capture over the LAN,
 * and hosts the OTA bundles of the Profile and Gallery mini apps.
 */
import {createRequire} from 'node:module';
import {buildApp} from './app';
import {PairingManager} from './auth';
import {lanAddresses, loadConfig} from './config';
import {advertise} from './discovery';
import {createMockEngines, createRealEngines} from './services';
import {explainOllama, OllamaClient} from './services/ollama';
import {ensureDir} from './util/fsx';

async function main() {
  const config = loadConfig();
  await ensureDir(config.dataDir);
  const pairing = new PairingManager(config.dataDir, {
    onCode: code => console.log(`\n  🔑 Pairing code: ${code.slice(0, 3)} ${code.slice(3)}   (Profile → Your Mac → Pairing code)\n`),
  });
  await pairing.load();

  const engines = config.mock ? createMockEngines() : createRealEngines(config);
  const {app} = await buildApp({
    config,
    engines,
    pairing,
    logger: process.env.THREED_LOG === '1',
    modelViewerJs: createRequire(import.meta.url).resolve('@google/model-viewer/dist/model-viewer.min.js'),
  });
  await app.listen({host: config.host, port: config.port});

  const stopAdvertising = config.advertise ? advertise(config.name, config.port, config.version) : async () => {};
  console.log(`  ✅ ${config.name} ${config.mock ? '(MOCK services)' : ''}`);
  for (const ip of lanAddresses()) console.log(`     http://${ip}:${config.port}`);
  console.log(`     data: ${config.dataDir}`);
  console.log(`     ollama: ${config.ollama.url} (${config.ollama.model}) · comfyui: ${config.comfy.url}`);

  if (!config.mock) {
    // The phone never talks to Ollama; it calls this gateway, which calls Ollama on localhost.
    const {ok, lines} = explainOllama(await new OllamaClient(config.ollama).diagnose());
    console.log('');
    lines.forEach(l => console.log(`  ${l}`));
    if (!ok) console.log('     The gateway keeps running; "Ask local AI for tips" works once this is fixed (no restart needed).');
  } else {
    console.log('\n  ℹ️  Mock mode: AI answers and 3D models are fake. Use `pnpm gateway` for real Ollama.');
  }

  const shutdown = async () => {
    console.log('\n  Shutting down…');
    await stopAdvertising();
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
