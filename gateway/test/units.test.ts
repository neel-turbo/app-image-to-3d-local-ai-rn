import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {bearerToken, FileTickets, PairingManager, queryToken} from '../src/auth';
import {JobQueue} from '../src/jobs/queue';
import {loadConfig} from '../src/config';
import {classifyKeys, profileCheckpoint, profileFromName, readSafetensorsKeys} from '../src/services/checkpoints';
import {ComfyClient, comfyDownMessage, describeComfyRejection, explainComfyFailure, prepareWorkflow, rankHunyuanCheckpoints, type ApiWorkflow} from '../src/services/comfy';
import {ObjectCaptureRunner} from '../src/services/objectCapture';
import {assistSchema, buildUserMessage, parseAssistContext, SYSTEM_PROMPTS} from '../src/services/assistPrompt';
import {explainOllama, modelMatches, normaliseAssist, OllamaClient} from '../src/services/ollama';
import {ShareStore} from '../src/storage/shares';
import {createCubeGlb} from '../src/util/glb';
import {VIEW_PRESETS, viewerHtml} from '../src/viewer';
import {MODEL_KEYS, writeSafetensors} from './fakeComfy';
import {tempDir} from './helpers';

const workflow: ApiWorkflow = JSON.parse(require('fs').readFileSync(path.join(__dirname, '../workflows/hunyuan3d-image-to-mesh.api.json'), 'utf8'));

describe('ComfyUI workflow patching', () => {
  it('sets input image, seed, output prefix and checkpoint without mutating the template', () => {
    const {workflow: wf, outputNodeId} = prepareWorkflow(workflow, {imageName: 'threed_ab.jpg', seed: 7, filenamePrefix: 'threed/job_1', checkpoint: 'hunyuan3d-dit-v2_fp16.safetensors'});
    expect(outputNodeId).toBe('82');
    expect(wf['56']!.inputs.image).toBe('threed_ab.jpg');
    expect(wf['3']!.inputs.seed).toBe(7);
    expect(wf['82']!.inputs.filename_prefix).toBe('threed/job_1');
    expect(wf['54']!.inputs.ckpt_name).toBe('hunyuan3d-dit-v2_fp16.safetensors');
    expect(workflow['56']!.inputs.image).toBe('example.png');
  });

  it('uses only node types that exist in ComfyUI core (verified against ComfyUI source)', () => {
    const types = new Set(Object.values(workflow).map(n => n.class_type));
    expect([...types].sort()).toEqual(
      ['CLIPVisionEncode', 'EmptyLatentHunyuan3Dv2', 'Hunyuan3Dv2Conditioning', 'ImageOnlyCheckpointLoader', 'KSampler', 'LoadImage', 'ModelSamplingAuraFlow', 'SaveGLB', 'VAEDecodeHunyuan3D', 'VoxelToMesh'].sort(),
    );
    // every link points at an existing node
    for (const node of Object.values(workflow)) {
      for (const v of Object.values(node.inputs)) if (Array.isArray(v)) expect(workflow[v[0] as string]).toBeDefined();
    }
  });

  it('fails clearly when a workflow has no input/output node', () => {
    expect(() => prepareWorkflow({}, {imageName: 'a', seed: 1, filenamePrefix: 'p'})).toThrow(/LoadImage/);
  });
});

describe('ComfyClient.run', () => {
  const fakeSocket = () => {
    const s = new EventEmitter() as EventEmitter & {close: jest.Mock};
    s.close = jest.fn();
    return s;
  };

  it('queues the prompt, reports progress from the websocket and returns the GLB file', async () => {
    const socket = fakeSocket();
    const fetchImpl = jest.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/prompt')) {
        const body = JSON.parse(String(init!.body));
        expect(body.client_id).toEqual(expect.any(String));
        setTimeout(() => {
          socket.emit('message', JSON.stringify({type: 'executing', data: {node: '3', prompt_id: 'p1'}}));
          socket.emit('message', JSON.stringify({type: 'progress', data: {value: 10, max: 20, prompt_id: 'p1'}}));
          socket.emit('message', Buffer.from([1, 2, 3])); // binary preview frame
          socket.emit('message', JSON.stringify({type: 'executing', data: {node: '3', prompt_id: 'other'}}));
          socket.emit('message', JSON.stringify({type: 'executing', data: {node: null, prompt_id: 'p1'}}));
        }, 5);
        return new Response(JSON.stringify({prompt_id: 'p1'}));
      }
      if (url.endsWith('/history/p1')) {
        return new Response(JSON.stringify({p1: {outputs: {'82': {'3d': [{filename: 'ComfyUI_00001_.glb', subfolder: 'threed', type: 'output'}]}}}}));
      }
      throw new Error(`unexpected ${url}`);
    });
    const client = new ComfyClient({url: 'http://127.0.0.1:8188', timeoutMs: 2000}, fetchImpl as never, () => {
      setTimeout(() => socket.emit('open'), 1);
      return socket as never;
    });
    const progress: Array<[number, string]> = [];
    const files = await client.run(workflow, '82', (f, s) => progress.push([f, s]));
    expect(files).toEqual([{filename: 'ComfyUI_00001_.glb', subfolder: 'threed', type: 'output'}]);
    expect(progress.length).toBeGreaterThanOrEqual(2);
    expect(progress.every(([f]) => f >= 0 && f <= 0.95)).toBe(true);
    expect(socket.close).toHaveBeenCalled();
  });

  it('surfaces node errors from ComfyUI', async () => {
    const socket = fakeSocket();
    const fetchImpl = jest.fn(async () => {
      setTimeout(() => socket.emit('message', JSON.stringify({type: 'execution_error', data: {prompt_id: 'p1', node_type: 'KSampler', exception_message: 'MPS out of memory'}})), 5);
      return new Response(JSON.stringify({prompt_id: 'p1'}));
    });
    const client = new ComfyClient({url: 'http://c', timeoutMs: 2000}, fetchImpl as never, () => {
      setTimeout(() => socket.emit('open'), 1);
      return socket as never;
    });
    await expect(client.run(workflow, '82', () => {})).rejects.toThrow('ComfyUI error in KSampler: MPS out of memory');
  });

  it('reports workflow validation errors', async () => {
    const socket = fakeSocket();
    const fetchImpl = jest.fn(async () => new Response(JSON.stringify({error: {message: 'Value not in list: ckpt_name'}}), {status: 400}));
    const client = new ComfyClient({url: 'http://c', timeoutMs: 2000}, fetchImpl as never, () => {
      setTimeout(() => socket.emit('open'), 1);
      return socket as never;
    });
    await expect(client.run(workflow, '82', () => {})).rejects.toThrow(/Value not in list: ckpt_name/);
  });

  it('frees memory via /free', async () => {
    const fetchImpl = jest.fn(async () => new Response(''));
    await new ComfyClient({url: 'http://c', timeoutMs: 1}, fetchImpl as never).free();
    expect(fetchImpl).toHaveBeenCalledWith('http://c/free', expect.objectContaining({body: JSON.stringify({unload_models: true, free_memory: true})}));
  });
});

describe('Hunyuan3D checkpoint selection', () => {
  const installed = [
    'v1-5-pruned-emaonly.safetensors',
    'hunyuan3d-dit-v2-mv.safetensors',
    'hunyuan3d-dit-v2-mv-turbo.safetensors',
    'hunyuan3d-dit-v2-mv/model.fp16.safetensors',
    'model.fp16.safetensors',
    'hunyuan3d-dit-v2_fp16.safetensors',
    'hunyuan3d-dit-v2-mini-turbo.safetensors',
    'hunyuan3d-dit-v2-mini.safetensors',
    'hunyuan_3d_v2.1.safetensors',
  ];

  it('ranks single-view models (mini first on small Macs), drops multi-view and 2D models', () => {
    expect(rankHunyuanCheckpoints(installed, true)).toEqual([
      'hunyuan3d-dit-v2-mini.safetensors',
      'hunyuan3d-dit-v2-mini-turbo.safetensors',
      'hunyuan3d-dit-v2_fp16.safetensors',
      'hunyuan_3d_v2.1.safetensors',
      'model.fp16.safetensors',
    ]);
    expect(rankHunyuanCheckpoints(installed, false)[0]).toBe('hunyuan3d-dit-v2_fp16.safetensors');
    expect(rankHunyuanCheckpoints(['model.fp16.safetensors', 'v1-5-pruned-emaonly.safetensors'], true)).toEqual(['model.fp16.safetensors']);
    expect(rankHunyuanCheckpoints(['v1-5-pruned-emaonly.safetensors', 'flux1-dev.safetensors'], true)).toEqual([]);
  });

  it('identifies the model from tensor names, like ComfyUI model_detection', () => {
    expect(classifyKeys(MODEL_KEYS.mini)).toEqual({family: 'hunyuan3d-2-mini', guidanceDistilled: false});
    expect(classifyKeys(MODEL_KEYS.full)).toEqual({family: 'hunyuan3d-2', guidanceDistilled: false});
    expect(classifyKeys(MODEL_KEYS.fast)).toEqual({family: 'hunyuan3d-2', guidanceDistilled: true});
    expect(classifyKeys(MODEL_KEYS.v21).family).toBe('hunyuan3d-2.1');
    expect(classifyKeys(MODEL_KEYS.sd15).family).toBe('not-3d');
    expect(classifyKeys([]).family).toBe('unknown');
  });

  it('reads only the safetensors header, and guesses from the name when it cannot', async () => {
    const dir = await tempDir('ckpt-');
    await writeSafetensors(path.join(dir, 'model.fp16.safetensors'), MODEL_KEYS.mini);
    await fs.writeFile(path.join(dir, 'broken.safetensors'), Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x7f, 1, 2]));
    expect(await readSafetensorsKeys(path.join(dir, 'model.fp16.safetensors'))).toContain('model.latent_in.weight');
    expect(await readSafetensorsKeys(path.join(dir, 'broken.safetensors'))).toBeNull(); // absurd header length
    expect(await readSafetensorsKeys(path.join(dir, 'missing.safetensors'))).toBeNull();
    expect(await profileCheckpoint('model.fp16.safetensors', ['/nope', dir])).toMatchObject({family: 'hunyuan3d-2-mini', source: 'header', latents: 512});
    expect(profileFromName('hunyuan3d-dit-v2-mini-fast.safetensors')).toMatchObject({family: 'hunyuan3d-2-mini', guidanceDistilled: true, latents: 512});
    expect(profileFromName('hunyuan_3d_v2.1.safetensors')).toMatchObject({family: 'hunyuan3d-2.1', latents: 4096});
    expect(profileFromName('sd_xl_base_1.0.safetensors').family).toBe('unknown');
    await fs.rm(dir, {recursive: true, force: true});
  });

  it('sets the latent count, octree resolution, steps and cfg', () => {
    const {workflow: wf} = prepareWorkflow(workflow, {imageName: 'a.jpg', seed: 1, filenamePrefix: 'p', latents: 3072, octreeResolution: 192, steps: 12, cfg: 1});
    expect(wf['66']!.inputs.resolution).toBe(3072);
    expect(wf['61']!.inputs.octree_resolution).toBe(192);
    expect(wf['3']!.inputs).toMatchObject({steps: 12, cfg: 1});
    expect(workflow['66']!.inputs.resolution).toBe(512); // the template defaults to mini
  });

  it('reads the ComfyUI knobs from env, ignoring junk', () => {
    const c = loadConfig({COMFYUI_OCTREE: '192', COMFYUI_STEPS: 'abc', COMFYUI_CFG: '999', COMFYUI_PREFER_MINI: '0', THREED_MEMORY_GB: '8'}).comfy;
    expect(c).toMatchObject({octreeResolution: 192, steps: null, cfg: null, preferMini: false, checkpoint: null});
    expect(c.urls).toEqual(['http://127.0.0.1:8000']); // ComfyUI Desktop's port is tried too
    expect(loadConfig({COMFYUI_URL: 'http://mac.local:8188'}).comfy.urls).toEqual([]);
  });
});

describe('ComfyUI error messages', () => {
  it("turns the user's 'Value not in list: ckpt_name' into the fix", () => {
    const msg = describeComfyRejection({
      error: {type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation'},
      node_errors: {
        '54': {
          class_type: 'ImageOnlyCheckpointLoader',
          errors: [{type: 'value_not_in_list', message: 'Value not in list', details: "ckpt_name: 'hunyuan3d-dit-v2-mini_fp16.safetensors' not in ['model.fp16.safetensors', 'v1-5-pruned-emaonly.safetensors']"}],
        },
      },
    });
    expect(msg).toContain("ImageOnlyCheckpointLoader: ckpt_name: 'hunyuan3d-dit-v2-mini_fp16.safetensors' not in");
    expect(msg).toContain('Download the Hunyuan3D-2 mini model');
    expect(describeComfyRejection({error: {message: 'Cannot execute because node Foo does not exist.'}, node_errors: {}})).toContain('Update ComfyUI');
  });

  it('adds the fix to out-of-memory and wrong-model failures', () => {
    expect(explainComfyFailure('KSampler', 'MPS backend out of memory (MPS allocated: 7 GB)')).toContain('COMFYUI_OCTREE=192');
    expect(explainComfyFailure('CLIPVisionEncode', "'NoneType' object has no attribute 'encode_image'")).toContain("isn't an image-to-3D model");
    expect(explainComfyFailure('SaveGLB', 'disk full')).toBe('ComfyUI error in SaveGLB: disk full');
    expect(comfyDownMessage({url: 'http://127.0.0.1:8188', urls: ['http://127.0.0.1:8000']})).toContain('tried http://127.0.0.1:8188 or http://127.0.0.1:8000');
  });

  it('finds ComfyUI Desktop on :8000 when :8188 is closed', async () => {
    const fetchImpl = jest.fn(async (url: string) => {
      if (url.startsWith('http://127.0.0.1:8188')) throw Object.assign(new TypeError('fetch failed'), {cause: {code: 'ECONNREFUSED'}});
      return new Response('{}');
    });
    const client = new ComfyClient({url: 'http://127.0.0.1:8188', urls: ['http://127.0.0.1:8000'], timeoutMs: 1}, fetchImpl as never);
    expect(await client.locate()).toBe('http://127.0.0.1:8000');
    expect(client.url).toBe('http://127.0.0.1:8000');
    await client.free();
    expect(fetchImpl).toHaveBeenLastCalledWith('http://127.0.0.1:8000/free', expect.anything());
  });
});

describe('Ollama client', () => {
  it("sends the image with the mode's schema and prompt, deterministic, thinking off", async () => {
    const fetchImpl = jest.fn(async (_u: string, init?: RequestInit) => {
      const body = JSON.parse(String(init!.body));
      expect(body).toMatchObject({model: 'qwen3.5:4b', stream: false, think: false, format: assistSchema('photogrammetry'), options: {temperature: 0, seed: 7}});
      expect(body.messages[0]).toEqual({role: 'system', content: SYSTEM_PROMPTS.photogrammetry});
      expect(body.messages[1].images).toEqual(['aGVsbG8=']);
      expect(body.messages[1].content).toContain('ring 2 of 3 (camera from about 30 degrees above), shot 5 of 12; 16 good photos so far');
      return new Response(
        JSON.stringify({message: {content: '{"objectName":"teapot","tags":["Ceramic"],"issues":["reflective"],"suitability":"fair","tips":["Use soft light so the glaze reflects less"],"reason":"glossy glaze"}'}}),
      );
    });
    const result = await new OllamaClient({url: 'http://o', model: 'qwen3.5:4b', keepAlive: '2m'}, fetchImpl as never).describe('aGVsbG8=', {
      mode: 'photogrammetry',
      ring: 2,
      rings: 3,
      shotInRing: 5,
      perRing: 12,
      shotsTaken: 16,
    });
    expect(result).toEqual({
      mode: 'photogrammetry',
      objectName: 'Teapot',
      tags: ['ceramic'],
      issues: ['reflective'],
      suitability: 'fair',
      tips: ['Use soft light so the glaze reflects less'],
      photogrammetryFriendly: true,
      reason: 'glossy glaze',
      model: 'qwen3.5:4b',
    });
  });

  it('tells you which model to pull when it is missing', async () => {
    const fetchImpl = jest.fn(async () => new Response('model "qwen3.5:4b" not found', {status: 404}));
    await expect(new OllamaClient({url: 'http://o', model: 'qwen3.5:4b', keepAlive: '2m'}, fetchImpl as never).describe('x')).rejects.toThrow('ollama pull qwen3.5:4b');
  });

  it('evicts the model with keep_alive 0', async () => {
    const fetchImpl = jest.fn(async () => new Response('{}'));
    await new OllamaClient({url: 'http://o', model: 'm', keepAlive: '2m'}, fetchImpl as never).unload();
    expect(JSON.parse(String((fetchImpl.mock.calls[0] as any)[1].body))).toEqual({model: 'm', keep_alive: 0});
  });

  const cfg = {url: 'http://127.0.0.1:11434', model: 'qwen3.5:4b', keepAlive: '2m'};
  const refused = () => Promise.reject(Object.assign(new TypeError('fetch failed'), {cause: {code: 'ECONNREFUSED'}}));
  const ollamaServer = (models: string[]) =>
    jest.fn(async (url: string) =>
      url.endsWith('/api/version') ? new Response('{"version":"0.12.6"}') : new Response(JSON.stringify({models: models.map(name => ({name}))})),
    );

  it('diagnose: running with the model pulled → ready', async () => {
    const d = await new OllamaClient(cfg, ollamaServer(['qwen3.5:4b', 'gemma4:e2b']) as never).diagnose();
    expect(d).toMatchObject({reachable: true, version: '0.12.6', modelPresent: true, installed: ['qwen3.5:4b', 'gemma4:e2b']});
    expect(explainOllama(d)).toEqual({ok: true, lines: ['✅ Ollama 0.12.6 at http://127.0.0.1:11434 — model qwen3.5:4b is ready']});
  });

  it('diagnose: running but model missing → tells you what to pull and what is installed', async () => {
    const d = await new OllamaClient(cfg, ollamaServer(['qwen3.5:2b']) as never).diagnose();
    expect(d).toMatchObject({reachable: true, modelPresent: false});
    const {ok, lines} = explainOllama(d);
    expect(ok).toBe(false);
    expect(lines.join('\n')).toMatch(/ollama pull qwen3\.5:4b/);
    expect(lines.join('\n')).toMatch(/OLLAMA_MODEL=qwen3\.5:2b/);
  });

  it('diagnose: nothing listening on localhost → open the app / ollama serve', async () => {
    const d = await new OllamaClient(cfg, jest.fn(refused) as never).diagnose();
    expect(d).toMatchObject({reachable: false, failure: 'refused'});
    expect(explainOllama(d).lines.join('\n')).toMatch(/ollama serve/);
  });

  it('diagnose: remote Ollama refused → explains OLLAMA_HOST on that machine', async () => {
    const d = await new OllamaClient({...cfg, url: 'http://192.168.1.50:11434'}, jest.fn(refused) as never).diagnose();
    expect(explainOllama(d).lines.join('\n')).toMatch(/OLLAMA_HOST=0\.0\.0\.0:11434/);
  });

  it('diagnose: OLLAMA_URL pointing at something else → http failure', async () => {
    const d = await new OllamaClient(cfg, jest.fn(async () => new Response('nope', {status: 404})) as never).diagnose();
    expect(d).toMatchObject({reachable: false, failure: 'http'});
  });

  it('matches untagged names to :latest', () => {
    expect(modelMatches('llava:latest', 'llava')).toBe(true);
    expect(modelMatches('llava', 'llava:latest')).toBe(true);
    expect(modelMatches('qwen3.5:2b', 'qwen3.5:4b')).toBe(false);
  });

  it('describe: a refused connection becomes a message the phone can show', async () => {
    await expect(new OllamaClient(cfg, jest.fn(refused) as never).describe('x')).rejects.toThrow(/open the Ollama app on your Mac/);
  });

  it('testAnswer: asks for JSON, unloads right after, reports success', async () => {
    const fetchImpl = jest.fn(async (_u: string, init?: RequestInit) => {
      expect(JSON.parse(String(init!.body))).toMatchObject({model: 'qwen3.5:4b', keep_alive: 0, think: false, stream: false});
      return new Response(JSON.stringify({message: {content: '{"ok": true}'}}));
    });
    await expect(new OllamaClient(cfg, fetchImpl as never).testAnswer()).resolves.toMatchObject({ok: true});
    const bad = jest.fn(async () => new Response('{"message":{"content":"hello"}}'));
    await expect(new OllamaClient(cfg, bad as never).testAnswer()).resolves.toMatchObject({ok: false});
  });

  it.each([
    ['```json\n{"objectName":"Mug","tags":[],"tips":[],"photogrammetryFriendly":true,"reason":""}\n```', 'Mug'],
    ['not json at all', 'Unknown object'],
    ['{"objectName":"  ","tags":"oops"}', 'Unknown object'],
  ])('normaliseAssist(%p)', (content, name) => {
    const r = normaliseAssist(content);
    expect(r.objectName).toBe(name);
    expect(Array.isArray(r.tags)).toBe(true);
  });
});

describe('local AI prompts (single photo vs. 3 rings × 12 photo set)', () => {
  it('uses a different prompt and schema per mode', () => {
    expect(SYSTEM_PROMPTS['single-image']).toContain('Hunyuan3D-2');
    expect(SYSTEM_PROMPTS['single-image']).toContain('three-quarter angle');
    expect(SYSTEM_PROMPTS.photogrammetry).toContain('3 rings of 12 shots');
    expect(SYSTEM_PROMPTS.photogrammetry).not.toContain('Hunyuan');
    // every allowed issue code is defined for the model
    for (const code of assistSchema('photogrammetry').properties.issues.items.enum) expect(SYSTEM_PROMPTS.photogrammetry).toContain(`  ${code} = `);
    for (const code of assistSchema('single-image').properties.issues.items.enum) expect(SYSTEM_PROMPTS['single-image']).toContain(`  ${code} = `);
    expect(assistSchema('single-image').required).toContain('viewAngle');
    expect(assistSchema('photogrammetry').required).not.toContain('viewAngle');
    expect(assistSchema('single-image').properties.issues.items.enum).not.toContain('plain-surface'); // irrelevant for image-to-3D
  });

  it('passes the phone measurements as exact facts', () => {
    const msg = buildUserMessage({mode: 'single-image', measured: {sharp: true, exposure: 'ok', objectArea: 0.342, cutOff: ['left'], objects: 1}});
    expect(msg).toBe(
      'This is the photo for a single-photo 3D model.\nMeasured on the phone: sharp: yes; exposure: ok; main object fills 34% of the photo; object cut off at the left edge.\nFill the JSON for this photo.',
    );
    expect(buildUserMessage({mode: 'single-image', measured: {cutOff: [], objectFound: false}})).toContain('main object: not found; object fully inside the photo');
  });

  it('parses the context field defensively (old apps send none)', () => {
    expect(parseAssistContext(undefined)).toMatchObject({mode: 'photogrammetry', rings: 3, perRing: 12});
    expect(parseAssistContext('not json').mode).toBe('photogrammetry');
    const c = parseAssistContext(JSON.stringify({mode: 'photogrammetry', ring: 9, shotInRing: 4, measured: {objectArea: 4, cutOff: ['left', 'nowhere'], exposure: 'weird', sharp: 'yes'}}));
    expect(c).toMatchObject({ring: undefined, shotInRing: 4, measured: {objectArea: undefined, cutOff: ['left'], exposure: undefined, sharp: undefined}});
    expect(parseAssistContext(JSON.stringify({mode: 'single-image', ring: 2})).ring).toBeUndefined();
  });

  const answer = (o: object) => JSON.stringify({objectName: 'mug', tags: [], issues: [], suitability: 'good', tips: [], reason: '', ...o});

  it('drops tips that contradict what the phone measured', () => {
    const r = normaliseAssist(
      answer({tips: ['Hold the phone steady to avoid blur', 'Move closer to fill the frame', 'Make sure the whole object is in frame', 'Turn the handle towards the camera']}),
      {mode: 'single-image', measured: {sharp: true, exposure: 'ok', objectArea: 0.3, cutOff: []}},
    );
    expect(r.tips).toEqual(['Turn the handle towards the camera']);
  });

  it('adds measured issues, removes ruled-out ones, and keeps suitability consistent', () => {
    let r = normaliseAssist(answer({issues: ['cut-off', 'plain-surface', 'bogus'], suitability: 'good'}), {mode: 'single-image', measured: {cutOff: [], objects: 4}});
    expect(r.issues).toEqual(['multiple-objects']); // plain-surface isn't a single-photo issue; cut-off ruled out
    expect(r.suitability).toBe('fair');
    r = normaliseAssist(answer({issues: ['transparent'], suitability: 'good'}), {mode: 'photogrammetry'});
    expect(r).toMatchObject({suitability: 'poor', photogrammetryFriendly: false});
    expect(r.tips).toEqual(['Transparent objects fail; pick a solid, matte object.']); // fallback tip for an issue without one
    r = normaliseAssist(answer({}), {mode: 'photogrammetry', measured: {texture: 'low'}});
    expect(r.issues).toEqual(['textureless']);
    expect(normaliseAssist(answer({}), {mode: 'single-image', measured: {objectFound: false}}).suitability).toBe('poor');
  });

  it('cleans tips: bullets, duplicates, length, at most 3', () => {
    const r = normaliseAssist(answer({tips: ['- Lay a cloth under it.', 'lay a cloth under it', '2) ' + 'Shoot slowly '.repeat(20), 'Crouch for ring 3', 'Fourth tip']}), {mode: 'photogrammetry'});
    expect(r.tips).toHaveLength(3);
    expect(r.tips[0]).toBe('Lay a cloth under it.');
    expect(r.tips[1]!.length).toBeLessThanOrEqual(110);
    expect(r.tips[1]).toMatch(/^Shoot slowly.*…$/);
    expect(r.tips[2]).toBe('Crouch for ring 3');
    // a copied placeholder from the prompt's example becomes the real object
    expect(normaliseAssist(answer({objectName: 'leather boot', tips: ['Turn the <object> so one side shows too']}), {mode: 'single-image'}).tips).toEqual(['Turn the boot so one side shows too']);
  });

  it('keeps a valid view angle for single photos only', () => {
    expect(normaliseAssist(answer({viewAngle: 'three-quarter'}), {mode: 'single-image'}).viewAngle).toBe('three-quarter');
    expect(normaliseAssist(answer({viewAngle: 'diagonal'}), {mode: 'single-image'}).viewAngle).toBeUndefined();
    expect(normaliseAssist(answer({viewAngle: 'front'}), {mode: 'photogrammetry'}).viewAngle).toBeUndefined();
  });
});

describe('JobQueue', () => {
  it('runs one heavy job at a time, evicting memory before and after', async () => {
    const order: string[] = [];
    const q = new JobQueue({beforeJob: async k => void order.push(`before:${k}`), afterJob: async k => void order.push(`after:${k}`)});
    const run = (name: string) => async () => {
      order.push(`start:${name}`);
      await new Promise(r => setTimeout(r, 10));
      order.push(`end:${name}`);
      return {modelId: name};
    };
    const a = q.enqueue('c1', 'photogrammetry', run('a'));
    const b = q.enqueue('c2', 'image-to-3d', run('b'));
    expect(q.get(b.jobId)!.queuePosition).toBe(1);
    await q.idle();
    expect(order).toEqual(['before:photogrammetry', 'start:a', 'end:a', 'after:photogrammetry', 'before:image-to-3d', 'start:b', 'end:b', 'after:image-to-3d']);
    expect(q.get(a.jobId)).toMatchObject({state: 'succeeded', modelId: 'a', progress: 1});
  });

  it('a report without a number keeps the last progress (never undefined/NaN)', async () => {
    const q = new JobQueue();
    const seen: Array<number | undefined> = [];
    q.on('update', (j: {progress?: number}) => seen.push(j.progress));
    const job = q.enqueue('c', 'photogrammetry', async ({report}) => {
      report({progress: 0.5, stage: 'Meshing'});
      report({stage: 'Saving model'});
      report({progress: NaN, stage: 'Still saving'});
      return {modelId: 'm'};
    });
    await q.idle();
    expect(seen.every(p => typeof p === 'number' && Number.isFinite(p))).toBe(true);
    expect(seen.slice(-4, -1)).toEqual([0.5, 0.5, 0.5]);
    expect(q.get(job.jobId)).toMatchObject({state: 'succeeded', progress: 1});
  });

  it('records failures and keeps processing', async () => {
    const q = new JobQueue();
    const bad = q.enqueue('c', 'photogrammetry', async () => Promise.reject(new Error('Not enough features')));
    const good = q.enqueue('c', 'photogrammetry', async () => ({modelId: 'm'}));
    await q.idle();
    expect(q.get(bad.jobId)).toMatchObject({state: 'failed', message: 'Not enough features'});
    expect(q.get(good.jobId)!.state).toBe('succeeded');
  });

  it('cancels queued and running jobs', async () => {
    const q = new JobQueue();
    const running = q.enqueue('c', 'photogrammetry', ({signal}) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))));
    const queued = q.enqueue('c', 'photogrammetry', async () => ({modelId: 'x'}));
    await new Promise(r => setTimeout(r, 5));
    expect(q.cancel(queued.jobId)).toBe(true);
    expect(q.cancel(running.jobId)).toBe(true);
    await q.idle();
    expect(q.get(running.jobId)!.state).toBe('cancelled');
    expect(q.get(queued.jobId)!.state).toBe('cancelled');
    expect(q.cancel(running.jobId)).toBe(false);
  });
});

describe('Object Capture runner (Swift CLI protocol)', () => {
  async function fakeCli(script: string) {
    const dir = await tempDir('threed-oc-');
    const file = path.join(dir, 'ObjectCaptureCLI');
    await fs.writeFile(file, `#!/usr/bin/env node\n${script}\n`);
    await fs.chmod(file, 0o755);
    return file;
  }

  it('streams JSON-line progress and resolves with the outputs', async () => {
    const bin = await fakeCli(`
      const out = (o) => console.log(JSON.stringify(o));
      out({event: 'progress', fraction: 0.25, stage: 'Reconstructing'});
      out({event: 'stage', stage: 'meshGeneration'});
      console.log('noise that is not json');
      out({event: 'complete', usdz: '/tmp/m.usdz', obj: '/tmp/obj/m.obj'});
    `);
    const runner = new ObjectCaptureRunner({binary: bin, detail: 'medium'});
    expect(runner.available()).toBe(true);
    const progress: Array<[number, string]> = [];
    const result = await runner.run('/in', '/out', (f, s) => progress.push([f, s]));
    expect(result).toEqual({usdz: '/tmp/m.usdz', obj: '/tmp/obj/m.obj'});
    expect(progress).toEqual([[0.25, 'Reconstructing'], [-1, 'meshGeneration']]);
  });

  it('rejects with the CLI error message', async () => {
    const bin = await fakeCli(`console.log(JSON.stringify({event: 'error', message: 'Not enough overlapping images'})); process.exit(1);`);
    await expect(new ObjectCaptureRunner({binary: bin, detail: 'medium'}).run('/in', '/out', () => {})).rejects.toThrow('Not enough overlapping images');
  });

  it('passes --sequential always and --high-sensitivity only when asked', async () => {
    const bin = await fakeCli(`console.log(JSON.stringify({event: 'complete', usdz: process.argv.slice(2).join(' '), obj: '/o.obj'}));`);
    const runner = new ObjectCaptureRunner({binary: bin, detail: 'full'});
    expect((await runner.run('/in', '/out', () => {})).usdz).toBe('--input /in --output /out --detail full --sequential');
    expect((await runner.run('/in', '/out', () => {}, undefined, undefined, {highSensitivity: true})).usdz).toMatch(/--sequential --high-sensitivity$/);
  });

  it('retries with high sensitivity only for failures it can fix', () => {
    const {isRetryableCaptureError} = require('../src/services') as typeof import('../src/services');
    expect(isRetryableCaptureError(new Error('Not enough overlapping images'))).toBe(true);
    expect(isRetryableCaptureError(new Error('Cancelled'))).toBe(false);
    expect(isRetryableCaptureError(new Error('Object Capture was killed (SIGKILL) — only 2.1 GB free on the Mac'))).toBe(false);
    expect(isRetryableCaptureError(new Error('Cannot start Object Capture: ENOENT'))).toBe(false);
  });

  it('reports a missing binary', async () => {
    expect(new ObjectCaptureRunner({binary: '/nope/ObjectCaptureCLI', detail: 'medium'}).available()).toBe(false);
    await expect(new ObjectCaptureRunner({binary: null, detail: 'medium'}).run('/in', '/out', () => {})).rejects.toThrow(/OBJECT_CAPTURE_BIN/);
  });
});

describe('3D viewer page', () => {
  const html = viewerHtml({title: 'Mug <b>"1"</b>', glbUrl: '/api/v1/models/m1/files/glb?token=t&x=1', usdzUrl: null});

  it('orbits over the full sphere: top and underneath included, any direction, zoom close', () => {
    expect(html).toContain('min-camera-orbit="auto 0deg auto"');
    expect(html).toContain('max-camera-orbit="auto 180deg auto"');
    expect(html).toContain('touch-action="none"'); // vertical drags orbit instead of scrolling the page
    expect(html).not.toContain('pan-y');
    expect(html).toContain('min-field-of-view="10deg"');
    expect(html).toContain('camera-controls');
    expect(html).not.toContain('disable-pan');
  });

  it('has a preset for every side and a reset, callable from the app', () => {
    expect(Object.keys(VIEW_PRESETS)).toEqual(['front', 'right', 'back', 'left', 'top', 'bottom', 'three-quarter']);
    expect(VIEW_PRESETS.top).toBe('0deg 0deg auto');
    expect(VIEW_PRESETS.bottom).toBe('0deg 180deg auto');
    for (const v of [...Object.keys(VIEW_PRESETS), 'reset']) expect(html).toContain(`data-view="${v}"`);
    expect(html).toContain('window.threedViewer = {view: view, setAutoRotate: setAutoRotate, snapshot: snapshot}');
    expect(html).toContain('<a class="dl" href="/api/v1/models/m1/files/glb?token=t&amp;x=1" download>Download .glb</a>');
    expect(html).toContain("post({type: 'ready'})");
  });

  it('escapes the title and URLs; embed mode hides the page toolbar', () => {
    expect(html).toContain('<title>Mug &lt;b&gt;&quot;1&quot;&lt;/b&gt;</title>');
    expect(html).toContain('src="/api/v1/models/m1/files/glb?token=t&amp;x=1"');
    expect(html).not.toContain('.bar,.hint{display:none}');
    expect(viewerHtml({title: 'x', glbUrl: '/g', embed: true})).toContain('.bar,.hint{display:none}');
  });

  it('the page script is valid JavaScript', () => {
    const script = html.split(/<script nonce="[^"]*">/)[1]!.split('</script>')[0]!;
    expect(() => new Function(script)).not.toThrow();
  });
});

describe('ShareStore', () => {
  it('expires links after their lifetime and clamps it to 1 h … 7 days', async () => {
    const dir = await tempDir('shares-');
    let now = Date.parse('2026-10-18T10:00:00Z');
    const store = new ShareStore(dir, () => now);
    const a = await store.create('mdl_aaaaaaaaaaaa', 2);
    const b = await store.create('mdl_aaaaaaaaaaaa', 9999);
    expect(b.expiresAt).toBe('2026-10-25T10:00:00.000Z');
    expect(await store.resolve(a.shareId)).toBe('mdl_aaaaaaaaaaaa');
    now += 3 * 3_600_000;
    expect(await store.resolve(a.shareId)).toBeNull();
    expect(await store.resolve(b.shareId)).toBe('mdl_aaaaaaaaaaaa');
    // persisted and reloaded
    expect(await new ShareStore(dir, () => now).resolve(b.shareId)).toBe('mdl_aaaaaaaaaaaa');
    expect(await store.resolve('nope')).toBeNull();
    await fs.rm(dir, {recursive: true, force: true});
  });
});

describe('mock GLB', () => {
  it('is a structurally valid glTF 2.0 binary', () => {
    const glb = createCubeGlb();
    expect(glb.readUInt32LE(0)).toBe(0x46546c67);
    expect(glb.readUInt32LE(4)).toBe(2);
    expect(glb.readUInt32LE(8)).toBe(glb.length);
    const jsonLength = glb.readUInt32LE(12);
    expect(glb.readUInt32LE(16)).toBe(0x4e4f534a);
    const json = JSON.parse(glb.subarray(20, 20 + jsonLength).toString('utf8'));
    expect(json.asset.version).toBe('2.0');
    const binLength = glb.readUInt32LE(20 + jsonLength);
    expect(binLength).toBe(json.buffers[0].byteLength);
    expect(glb.length % 4).toBe(0);
  });
});

describe('credentials', () => {
  it('reads bearer headers, and ?token= separately', () => {
    expect(bearerToken({authorization: 'Bearer abc'})).toBe('abc');
    expect(bearerToken({authorization: 'Basic x'})).toBeNull();
    expect(bearerToken({authorization: 'Bearer '})).toBeNull();
    expect(queryToken({token: 'q'})).toBe('q');
    expect(queryToken({token: ['a', 'b']})).toBeNull();
    expect(queryToken(undefined)).toBeNull();
  });

  it('a ticket opens one model, until it expires', () => {
    let now = Date.parse('2026-12-01T10:20:00Z');
    const tickets = new FileTickets(() => now);
    const {ticket, expiresAt} = tickets.issue('mdl_a');
    expect(expiresAt).toBe('2026-12-01T12:00:00.000Z');
    expect(tickets.issue('mdl_a').ticket).toBe(ticket); // same hour, same address: cached files are reused
    expect(tickets.verify(ticket, 'mdl_a')).toBe(true);
    expect(tickets.verify(ticket, 'mdl_b')).toBe(false);
    const [exp, mac] = ticket.split('.') as [string, string];
    expect(tickets.verify(`${Number(exp) + 3_600_000}.${mac}`, 'mdl_a')).toBe(false); // expiry is signed
    expect(tickets.verify(`${ticket}x`, 'mdl_a')).toBe(false);
    expect(tickets.verify([ticket], 'mdl_a')).toBe(false);
    expect(tickets.verify(undefined, 'mdl_a')).toBe(false);
    expect(new FileTickets(() => now).verify(ticket, 'mdl_a')).toBe(false); // another run has another key
    now = Date.parse('2026-12-01T12:00:00Z');
    expect(tickets.verify(ticket, 'mdl_a')).toBe(false);
  });
});

describe('PairingManager', () => {
  let dir: string;
  let now: number;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pair-'));
    now = Date.parse('2026-12-01T10:00:00Z');
  });
  afterEach(() => fs.rm(dir, {recursive: true, force: true}));
  const create = (opts: ConstructorParameters<typeof PairingManager>[1] = {}) => new PairingManager(dir, {now: () => now, ...opts});
  const wrongFor = (m: PairingManager) => (m.currentCode() === '000000' ? '111111' : '000000');

  it('one code pairs one phone, even when sent several times at once', async () => {
    const m = create();
    await m.load();
    const code = m.currentCode();
    const results = await Promise.all(['a', 'b', 'c'].map(id => m.pair(code, id, id, `10.0.0.${id}`)));
    expect(results.filter(r => 'token' in r)).toHaveLength(1);
    expect(m.pairedDevices).toHaveLength(1);
  });

  it('guesses from many addresses together replace the code and pause pairing, longer each time', async () => {
    const lockouts: number[] = [];
    const m = create({onLockout: s => lockouts.push(s)});
    await m.load();
    const first = m.currentCode();
    for (let i = 0; i < 10; i++) expect(await m.pair(wrongFor(m), 'x', 'x', `10.0.0.${i}`)).toEqual({error: 'invalid-code'});
    expect(lockouts).toEqual([30]);
    expect(m.currentCode()).not.toBe(first);
    expect(await m.pair(m.currentCode(), 'me', 'me', '10.0.0.99')).toEqual({error: 'rate-limited'});
    now += 30_000;
    for (let i = 0; i < 10; i++) await m.pair(wrongFor(m), 'x', 'x', `10.0.1.${i}`);
    expect(lockouts).toEqual([30, 60]);
    now += 60_000;
    expect(await m.pair(m.currentCode(), 'me', 'me', '10.0.0.99')).toHaveProperty('token'); // the real phone still gets in
  });

  it('forgets old failed attempts instead of remembering every address forever', async () => {
    const m = create({maxFailuresPerCode: 1000});
    await m.load();
    for (let i = 0; i < 50; i++) await m.pair(wrongFor(m), 'x', 'x', `10.0.0.${i}`);
    now += 60_000;
    await m.pair(wrongFor(m), 'x', 'x', '10.0.1.1');
    expect((m as unknown as {failures: Map<string, unknown>}).failures.size).toBe(1);
  });

  it('a removed phone is locked out, also when another process removed it', async () => {
    const running = create();
    await running.load();
    const pair = async (id: string) => {
      const r = await running.pair(running.currentCode(), id, id, '10.0.0.1');
      if (!('token' in r)) throw new Error('not paired');
      return r.token;
    };
    const [a, b] = [await pair('a'), await pair('b')];
    expect(await running.verify(a)).toBe(true);
    expect(await running.revokeToken(a)).toBe(true);
    expect(await running.revokeToken(a)).toBe(false);
    expect(await running.verify(a)).toBe(false);
    expect(await running.verify(b)).toBe(true);

    const cli = create(); // `pnpm devices remove 1` while the gateway runs
    await cli.load();
    await new Promise(r => setTimeout(r, 1100));
    expect((await cli.revokeAt(0))?.deviceName).toBe('b');
    expect(await cli.revokeAt(5)).toBeNull();
    expect(await running.verify(b)).toBe(false);
  });
});

describe('GLB texture shrinking (Scene Viewer)', () => {
  const {buildGlb, parseGlb, shrinkGlbImages} = require('../src/util/glbTextures') as typeof import('../src/util/glbTextures');
  const sample = () => {
    const positions = Buffer.alloc(36, 7); // 3 vec3 floats' worth of bytes
    const png = Buffer.from('PNG-BYTES-THAT-ARE-LONG');
    const bin = Buffer.concat([positions, png, Buffer.alloc(1)]);
    const json = {
      asset: {version: '2.0'},
      buffers: [{byteLength: bin.length}],
      bufferViews: [
        {buffer: 0, byteOffset: 0, byteLength: 36},
        {buffer: 0, byteOffset: 36, byteLength: png.length},
      ],
      accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3'}],
      images: [{bufferView: 1, mimeType: 'image/png'}],
    };
    return buildGlb(json as never, bin);
  };

  it('replaces embedded images and repacks the binary chunk', async () => {
    const out = await shrinkGlbImages(sample(), async () => ({data: Buffer.from('jpg!!'), mimeType: 'image/jpeg'}));
    const {json, bin} = parseGlb(out!);
    expect(json.images![0]!.mimeType).toBe('image/jpeg');
    const [geo, img] = json.bufferViews;
    expect(bin.subarray(geo!.byteOffset!, geo!.byteOffset! + geo!.byteLength)).toEqual(Buffer.alloc(36, 7));
    expect(bin.subarray(img!.byteOffset!, img!.byteOffset! + img!.byteLength).toString()).toBe('jpg!!');
    expect(img!.byteOffset! % 4).toBe(0);
    expect(bin.length - json.buffers[0]!.byteLength).toBeLessThan(4); // chunk is padded to 4 bytes
    expect(out!.readUInt32LE(8)).toBe(out!.length);
  });

  it('returns null when no image changes', async () => {
    expect(await shrinkGlbImages(sample(), async () => null)).toBeNull();
  });
});

describe('GLB vertex colours from the source photo (single-photo AI)', () => {
  const {decodeBmp, paintGlbFromPhoto} = require('../src/util/glbVertexColors') as typeof import('../src/util/glbVertexColors');
  const {parseGlb} = require('../src/util/glbTextures') as typeof import('../src/util/glbTextures');
  // 40×40 white photo with a red left half and a blue right half inside a 20×20 square.
  const photo = () => {
    const w = 40;
    const data = new Uint8Array(w * w * 3).fill(255);
    for (let y = 10; y < 30; y++)
      for (let x = 10; x < 30; x++) data.set(x < 20 ? [200, 0, 0] : [0, 0, 200], (y * w + x) * 3);
    return {width: w, height: w, data};
  };
  const accessor = (glb: Buffer, attr: string) => {
    const {json, bin} = parseGlb(glb) as unknown as {json: any; bin: Buffer};
    const a = json.accessors[json.meshes[0].primitives[0].attributes[attr]];
    const v = json.bufferViews[a.bufferView];
    return {json, a, data: bin.subarray(v.byteOffset, v.byteOffset + v.byteLength)};
  };

  it('projects the photo onto the front of the mesh and whitens the material', () => {
    const out = paintGlbFromPhoto(createCubeGlb(), photo())!;
    const {json, a, data} = accessor(out, 'COLOR_0');
    expect(a).toMatchObject({componentType: 5121, normalized: true, type: 'VEC4', count: 24});
    expect(json.materials[0].pbrMetallicRoughness.baseColorFactor).toEqual([1, 1, 1, 1]);
    const pos = accessor(out, 'POSITION').data;
    for (let v = 0; v < 24; v++) {
      const x = pos.readFloatLE(v * 12), z = pos.readFloatLE(v * 12 + 8);
      const [r, , bl] = [data[v * 4]!, data[v * 4 + 1]!, data[v * 4 + 2]!];
      if (z > 0) {
        // The face the camera saw: -x is the photo's left (red), +x its right (blue); never the white background.
        expect([r > 100, bl > 100]).toEqual(x < 0 ? [true, false] : [false, true]);
      } else {
        // Hidden: mirrored from the front, then blended at the seam — still leaning the right way.
        expect(x < 0 ? r > bl : bl > r).toBe(true);
      }
    }
    expect(out.readUInt32LE(8)).toBe(out.length);
  });

  it('only colours what the camera saw: a part hidden behind another takes no colour through it', () => {
    const {colorsFromViews} = require('../src/util/glbVertexColors') as typeof import('../src/util/glbVertexColors');
    // Two quads facing the camera: a near one in front of (and hiding) a far one, plus a side strip linking them.
    const positions = new Float32Array([
      -1, -1, 1,  1, -1, 1,  1, 1, 1,  -1, 1, 1, // near, z = 1
      -1, -1, -1,  1, -1, -1,  1, 1, -1,  -1, 1, -1, // far, z = -1 (hidden)
    ]);
    const indices = new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 1, 5, 6, 1, 6, 2]);
    const normals = new Float32Array(Array.from({length: 8}, () => [0, 0, 1]).flat());
    const img = photo();
    const box = {x0: 10, y0: 10, x1: 29, y1: 29};
    const two = colorsFromViews(positions, indices, normals, [{img, box, yaw: 0}, {img, box, yaw: 180}]);
    // Seen: the near quad's left corner is red, its right corner blue.
    expect(two[0]! > two[2]!).toBe(true);
    expect(two[3 + 2]! > two[3]!).toBe(true);
    // The far quad faces +z too, so the back camera can't see it and the near quad blocks the front one.
    // Shot straight through, its left corner (vertex 4, x = -1) would be red; instead it takes the
    // colour reaching it over the mesh from the blue side strip.
    expect(two[4 * 3 + 2]! > two[4 * 3]!).toBe(true);
  });

  it('leaves a mesh alone when the photo is blank or it is already coloured', () => {
    const blank = {width: 8, height: 8, data: new Uint8Array(8 * 8 * 3).fill(255)};
    expect(paintGlbFromPhoto(createCubeGlb(), blank)).toBeNull();
    expect(paintGlbFromPhoto(paintGlbFromPhoto(createCubeGlb(), photo())!, photo())).toBeNull();
  });

  it('decodes bottom-up 24-bit BMPs', () => {
    // 1×2: bottom row stored first (blue), then top (red); rows padded to 4 bytes.
    const header = Buffer.alloc(54);
    header.write('BM', 0, 'latin1');
    header.writeUInt32LE(54, 10);
    header.writeInt32LE(1, 18);
    header.writeInt32LE(2, 22);
    header.writeUInt16LE(24, 28);
    const pixels = Buffer.from([255, 0, 0, 0, 0, 0, 255, 0]); // BGR + pad
    expect(Array.from(decodeBmp(Buffer.concat([header, pixels])).data)).toEqual([255, 0, 0, 0, 0, 255]);
  });
});

describe('quality by Mac memory', () => {
  const {qualityFor} = require('../src/config') as typeof import('../src/config');

  it('keeps 8 GB Macs on the proven settings and spends extra memory on detail', () => {
    expect(qualityFor(8)).toMatchObject({tier: 'standard', objectCaptureDetail: 'medium', textureMax: 2048, octreeResolution: null, steps: null, meshTriangles: 80_000});
    expect(qualityFor(16)).toMatchObject({tier: 'high', objectCaptureDetail: 'full', textureMax: 4096, octreeResolution: 384, steps: 30});
    expect(qualityFor(64)).toMatchObject({tier: 'max', octreeResolution: 512, steps: 50, meshTriangles: 250_000});
  });

  it('lets env vars override the tier', () => {
    const c = loadConfig({THREED_MEMORY_GB: '32', OBJECT_CAPTURE_DETAIL: 'medium', COMFYUI_OCTREE: '256', THREED_TEXTURE_MAX: '2048'});
    expect(c.quality.tier).toBe('max');
    expect(c.objectCapture).toMatchObject({detail: 'medium', textureMax: 2048});
    expect(c.comfy).toMatchObject({octreeResolution: 256, steps: 50});
  });
});

describe('AI mesh clean-up', () => {
  const m = require('../src/util/meshCleanup') as typeof import('../src/util/meshCleanup');
  const {parseGlb} = require('../src/util/glbTextures') as typeof import('../src/util/glbTextures');
  // An octahedron (closed, outward) + a tiny far-away floater; vertices duplicated per triangle like marching output.
  const octa = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const faces = [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]];
  const soup = (tris: number[][], pts: number[][], shift = 0) => {
    const positions: number[] = [];
    for (const t of tris) for (const i of t) positions.push(...pts[i]!.map(c => c + shift));
    return positions;
  };
  const meshOf = (positions: number[]): import('../src/util/meshCleanup').Mesh => ({
    positions: new Float32Array(positions),
    indices: Uint32Array.from({length: positions.length / 3}, (_, i) => i),
  });

  it('welds repeated vertices and orients the surface outward', () => {
    const welded = m.weld(meshOf(soup(faces, octa)));
    expect(welded.positions.length / 3).toBe(6);
    expect(m.signedVolume(welded)).toBeGreaterThan(0);
    const inverted = {...welded, indices: Uint32Array.from(welded.indices).reverse()};
    expect(m.signedVolume(inverted)).toBeLessThan(0);
    expect(m.signedVolume(m.orientOutward(inverted))).toBeGreaterThan(0);
  });

  it('drops small floating parts but keeps the object', () => {
    const big = soup(faces, octa.map(p => p.map(c => c * 10)));
    const floater = soup(faces.slice(0, 1), octa, 50).map(c => c * 0.1);
    // 1 stray triangle next to an 8-triangle object (real meshes: ~80k), so a cut-off that fits this tiny mesh.
    const out = m.removeFloaters(m.weld(meshOf([...big, ...floater])), 0.2);
    expect(out.indices.length / 3).toBe(8);
    expect(m.removeFloaters(m.weld(meshOf(big)), 0.2).indices.length / 3).toBe(8);
  });

  it('closes a small hole with a patch that winds like its neighbours', () => {
    const open = m.weld(meshOf(soup(faces.slice(1), octa))); // one face missing
    const closed = m.fillSmallHoles(open);
    expect(closed.indices.length / 3).toBe(7 + 3); // fan of 3 around the hole's centre
    expect(m.signedVolume(closed)).toBeGreaterThan(m.signedVolume(open)); // the patch adds volume, so it faces out
  });

  it('gives smooth, unit, outward normals', () => {
    const n = m.smoothNormals(m.weld(meshOf(soup(faces, octa))));
    // Vertex 0 is (1, 0, 0): its normal points along +x.
    expect(n[0]).toBeCloseTo(1, 5);
    expect(Math.hypot(n[3]!, n[4]!, n[5]!)).toBeCloseTo(1, 5);
  });

  it('rewrites an AI GLB with welded geometry, normals and the simplifier result, keeping the material', async () => {
    const simplify = jest.fn(async (mesh: import('../src/util/meshCleanup').Mesh) => mesh);
    const glb = createCubeGlb(); // POSITION + NORMAL, 24 vertices
    const out = await m.cleanupGlb(glb, {simplify, targetTriangles: 10});
    expect(simplify).toHaveBeenCalledWith(expect.objectContaining({}), 10);
    const {json} = parseGlb(out!.glb) as unknown as {json: any};
    expect(json.meshes[0].primitives[0].attributes).toEqual({POSITION: 0, NORMAL: 1});
    expect(json.accessors[0].count).toBe(8); // corners welded
    expect(json.materials[0].pbrMetallicRoughness.baseColorFactor).toEqual([0.3, 0.43, 0.96, 1]);
    expect(out!.report).toMatchObject({trianglesBefore: 12, trianglesAfter: 12});
  });

  it('leaves textured or coloured models alone', async () => {
    const {paintGlbFromPhoto} = require('../src/util/glbVertexColors') as typeof import('../src/util/glbVertexColors');
    const w = 20;
    const data = new Uint8Array(w * w * 3).fill(255);
    for (let i = 5 * w; i < 15 * w; i++) data.set([200, 0, 0], i * 3);
    const coloured = paintGlbFromPhoto(createCubeGlb(), {width: w, height: w, data})!;
    expect(await m.cleanupGlb(coloured)).toBeNull();
  });
});

describe('multi-view (Hunyuan3D-2mv) workflow', () => {
  const mv: ApiWorkflow = JSON.parse(require('fs').readFileSync(path.join(__dirname, '../workflows/hunyuan3d-multiview.api.json'), 'utf8'));
  const {MV_VIEWS, rankMultiViewCheckpoints} = require('../src/services/comfy') as typeof import('../src/services/comfy');

  it('fills each view into its own LoadImage and feeds them to the multi-view conditioning', () => {
    const images = {front: 'f.jpg', left: 'l.jpg', back: 'b.jpg', right: 'r.jpg'};
    const {workflow} = prepareWorkflow(mv, {imageName: '', images, seed: 7, filenamePrefix: 'threed/job', steps: 8, cfg: 1});
    const node = (title: string) => Object.values(workflow).find(n => n._meta?.title === title)!;
    for (const v of MV_VIEWS) expect(node(`THREED_INPUT_${v.toUpperCase()}`).inputs.image).toBe(images[v]);
    const cond = Object.values(workflow).find(n => n.class_type === 'Hunyuan3Dv2ConditioningMultiView')!;
    // Each input goes through its own CLIP vision encode, wired to the matching view.
    for (const v of MV_VIEWS) {
      const enc = workflow[(cond.inputs[v] as [string, number])[0]]!;
      expect(workflow[(enc.inputs.image as [string, number])[0]]!._meta!.title).toBe(`THREED_INPUT_${v.toUpperCase()}`);
    }
    expect(Object.values(workflow).find(n => n.class_type === 'KSampler')!.inputs).toMatchObject({seed: 7, steps: 8, cfg: 1});
  });

  it('refuses to build with a view missing', () => {
    expect(() => prepareWorkflow(mv, {imageName: '', images: {front: 'f', left: 'l', back: 'b'}, seed: 1, filenamePrefix: 'x'})).toThrow(/right photo/);
  });

  it('picks only -mv models, turbo first on small Macs', () => {
    const files = ['hunyuan3d-dit-v2-mini_fp16.safetensors', 'hunyuan3d-dit-v2-mv_fp16.safetensors', 'hunyuan3d-dit-v2-mv-turbo_fp16.safetensors', 'v1-5-pruned-emaonly.safetensors'];
    expect(rankMultiViewCheckpoints(files, true)).toEqual(['hunyuan3d-dit-v2-mv-turbo_fp16.safetensors', 'hunyuan3d-dit-v2-mv_fp16.safetensors']);
    expect(rankMultiViewCheckpoints(files, false)[0]).toBe('hunyuan3d-dit-v2-mv_fp16.safetensors');
    expect(rankMultiViewCheckpoints(['hunyuan3d-dit-v2-mini_fp16.safetensors'], true)).toEqual([]);
    // …and single-photo builds still never pick them.
    expect(rankHunyuanCheckpoints(files, true)).not.toContain('hunyuan3d-dit-v2-mv-turbo_fp16.safetensors');
  });
});
