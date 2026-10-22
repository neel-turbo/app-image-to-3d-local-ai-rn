#!/usr/bin/env node
/**
 * pnpm check-setup — checks every link the app needs, in order, and prints the fix for each:
 *
 *   phone ──Wi-Fi──▶ gateway :8787 ──localhost──▶ Ollama :11434 (+ ComfyUI :8188/:8000, Object Capture CLI)
 *
 *   pnpm check-setup            full check, including a real test answer from the model
 *   pnpm check-setup --quick    skip the test answer (no model loading)
 *
 * Reads the same env vars as the gateway (OLLAMA_URL, OLLAMA_MODEL, THREED_PORT, …).
 */
import os from 'node:os';
import path from 'node:path';
import {ROUTES, type HealthResponse} from '@threed/contracts';
import {lanAddresses, loadConfig} from './config';
import {FAMILY_LABEL} from './services/checkpoints';
import {ComfyClient, type ApiWorkflow} from './services/comfy';
import {readJson} from './util/fsx';
import {ObjectCaptureRunner} from './services/objectCapture';
import {explainOllama, OllamaClient} from './services/ollama';

const quick = process.argv.includes('--quick');
const config = loadConfig();
let failures = 0;
const say = (line = '') => console.log(`  ${line}`);
const section = (title: string) => console.log(`\n\x1b[1m${title}\x1b[0m`);

async function main() {
  console.log('\nThreeD setup check — phone ⇄ gateway ⇄ Ollama / ComfyUI / Object Capture');

  // 1. Node ------------------------------------------------------------------------
  section('1. Node.js');
  const [major, minor] = process.versions.node.split('.').map(Number) as [number, number];
  const nodeOk = (major === 22 && minor >= 13) || major >= 24;
  say(nodeOk ? `✅ Node ${process.versions.node}` : `❌ Node ${process.versions.node} — install Node 22.13+ or 24.3+ (React Native 0.87 needs it)`);
  if (!nodeOk) failures++;

  // 2. Ollama -------------------------------------------------------------------------
  section(`2. Ollama (local LLM) — ${config.ollama.url}, model ${config.ollama.model}`);
  const ollama = new OllamaClient(config.ollama);
  const diag = await ollama.diagnose();
  const {ok: ollamaOk, lines} = explainOllama(diag);
  lines.forEach(l => say(l));
  if (!ollamaOk) failures++;
  if (ollamaOk && !quick) {
    say(`… asking ${config.ollama.model} a test question (the first load takes 10–60 s on an 8 GB M1)`);
    const t = await ollama.testAnswer();
    say(t.ok ? `✅ Model answered in ${(t.ms / 1000).toFixed(1)} s — ${t.detail} (and was unloaded again)` : `❌ Model did not answer properly: ${t.detail}`);
    if (!t.ok) {
      failures++;
      say('   Fix: close memory-heavy apps, or try the smaller model: ollama pull qwen3.5:2b && OLLAMA_MODEL=qwen3.5:2b pnpm check-setup');
    }
  }

  // 3. ComfyUI (optional) ---------------------------------------------------------------
  section('3. ComfyUI (optional, single photo → 3D)');
  const comfy = new ComfyClient(config.comfy);
  const comfyUrl = await comfy.locate();
  if (!comfyUrl) {
    say(`➖ Not running at ${[config.comfy.url, ...config.comfy.urls].join(' or ')} (fine — only needed for "Single photo (AI)").`);
    say('   Start the ComfyUI Desktop app, or in your ComfyUI folder: python main.py --port 8188');
  } else {
    say(`✅ ComfyUI is running at ${comfyUrl}`);
    const workflowFile = path.join(config.workflowsDir, config.comfy.workflow);
    const template = await readJson<ApiWorkflow | null>(workflowFile, null);
    if (!template) {
      failures++;
      say(`❌ Workflow file missing: ${workflowFile}`);
    } else {
      try {
        const {checkpoint, notes} = await comfy.preflight(template, {explicitCheckpoint: config.comfy.checkpoint, preferSmall: config.comfy.preferMini ?? undefined});
        say('✅ Hunyuan3D nodes are installed');
        if (checkpoint) {
          const size = (checkpoint.sizeBytes ?? 0) > 5e7 ? `, ${(checkpoint.sizeBytes! / 1e9).toFixed(1)} GB` : '';
          const how = checkpoint.source === 'header' ? 'checked inside the file' : 'guessed from the file name';
          say(`✅ Model: ${checkpoint.name} — ${FAMILY_LABEL[checkpoint.family]} (${how}${size}), ${checkpoint.latents ?? '?'} latent tokens`);
          notes.filter(n => n.startsWith('tip')).forEach(n => say(`   ${n}`));
          if (os.totalmem() <= 8 * 2 ** 30 && checkpoint.family !== 'hunyuan3d-2-mini') {
            say('⚠️  8 GB Mac: this model may run out of memory. The Hunyuan3D-2 mini model is recommended (docs/SETUP.md, step 2c).');
          }
        }
      } catch (err) {
        failures++;
        say(`❌ ${(err as Error).message}`);
      }
    }
    // Optional: "4 photos (AI)" needs a multi-view model. Not a failure when missing.
    const mvTemplate = await readJson<ApiWorkflow | null>(path.join(config.workflowsDir, config.comfy.mvWorkflow), null);
    if (mvTemplate) {
      try {
        const {checkpoint} = await comfy.preflight(mvTemplate, {explicitCheckpoint: config.comfy.mvCheckpoint, preferSmall: config.comfy.preferMini ?? undefined, multiView: true});
        say(`✅ Multi-view model ("4 photos (AI)"): ${checkpoint?.name ?? '?'}`);
        if (os.totalmem() <= 8 * 2 ** 30) say('⚠️  8 GB Mac: multi-view needs ~7 GB. Close other apps before building, or use "1 photo (AI)".');
      } catch (err) {
        say(`➖ "4 photos (AI)" not set up: ${(err as Error).message}`);
      }
    }
  }
  say(`ℹ️  Quality for this Mac (${config.quality.memoryGb} GB): ${config.quality.tier} — photo sets at "${config.objectCapture.detail}" detail, ${config.objectCapture.textureMax}px textures, AI meshes up to ${config.quality.meshTriangles.toLocaleString('en')} triangles.`);

  // 4. Object Capture (macOS) ---------------------------------------------------------------
  section('4. Apple Object Capture CLI (photo set → 3D)');
  if (new ObjectCaptureRunner(config.objectCapture).available()) say(`✅ ${config.objectCapture.binary}`);
  else if (process.platform !== 'darwin') say('➖ Only available on macOS');
  else say('⚠️  Not built yet. Fix: cd native/object-capture-cli && swift build -c release');

  // 5. Gateway ---------------------------------------------------------------------------------
  section(`5. ThreeD gateway — http://127.0.0.1:${config.port}`);
  let health: HealthResponse | null = null;
  try {
    const res = await fetch(`http://127.0.0.1:${config.port}${ROUTES.health}`, {signal: AbortSignal.timeout(2000)});
    health = res.ok ? ((await res.json()) as HealthResponse) : null;
  } catch {
    health = null;
  }
  if (!health) {
    say('➖ Not running. Start it in another terminal: pnpm gateway   (then run pnpm check-setup again)');
  } else {
    const mock = health.ollamaModel === 'mock-vision';
    say(`✅ "${health.name}" is running${mock ? ' in MOCK mode' : ''}`);
    say(`   services: ollama ${health.services.ollama} · comfyui ${health.services.comfyui} · object capture ${health.services.objectCapture}${health.busy ? ' · busy with a job' : ''}`);
    if (mock) say('   ⚠️  Mock mode gives fake AI answers. Stop it and run `pnpm gateway` (or `pnpm start --real`) to use Ollama.');
  }

  // 6. Phone --------------------------------------------------------------------------------------
  section('6. Phone → Mac');
  const ips = lanAddresses();
  if (!ips.length) say('❌ No Wi-Fi/LAN address found — connect the Mac to the same Wi-Fi as the phone.');
  else {
    say(`On the phone: Profile → Your Mac → "Find Macs on this Wi-Fi", or type ${ips.map(ip => `${ip}:${config.port}`).join(' or ')}`);
    if (health) say(`Test from the phone's browser: http://${ips[0]}:${config.port}/health should show {"ok":true,…}`);
    say('If the phone can\'t reach it: same Wi-Fi (not guest/isolated), allow Node in macOS Firewall, iOS Settings → ThreeD → Local Network ON.');
  }

  console.log(failures ? `\n❌ ${failures} problem(s) to fix — see the "Fix:" lines above.\n` : '\n✅ All required checks passed.\n');
  process.exit(failures ? 1 : 0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
