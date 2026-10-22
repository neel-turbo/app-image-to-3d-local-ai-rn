/**
 * In-process stand-in for ComfyUI with the same routes, JSON shapes and
 * websocket messages as comfyanonymous/ComfyUI (server.py, execution.py,
 * api_server/routes/internal), plus the input schemas of the nodes our
 * workflow uses (comfy_extras/nodes_hunyuan3d.py, nodes_save_3d.py) so
 * validation errors look exactly like the real server's.
 *
 * Checkpoints are real files with a safetensors header, so the gateway's
 * header-based model detection is exercised end to end.
 */
import fs from 'node:fs/promises';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {WebSocketServer, type WebSocket} from 'ws';
import {createCubeGlb} from '../src/util/glb';

type Prompt = Record<string, {class_type: string; inputs: Record<string, any>}>;
type Spec = {required: Record<string, [string | string[], Record<string, unknown>?]>};

/** Writes a .safetensors file whose header lists `keys` (zero-size F16 tensors). */
export async function writeSafetensors(file: string, keys: string[]): Promise<void> {
  const header: Record<string, unknown> = {__metadata__: {format: 'pt'}};
  for (const k of keys) header[k] = {dtype: 'F16', shape: [0], data_offsets: [0, 0]};
  const json = Buffer.from(JSON.stringify(header));
  const len = Buffer.alloc(8);
  len.writeBigUInt64LE(BigInt(json.length));
  await fs.mkdir(path.dirname(file), {recursive: true});
  await fs.writeFile(file, Buffer.concat([len, json]));
}

/** Tensor names that identify each model the way ComfyUI's model_detection.py does. */
export const MODEL_KEYS = {
  mini: hunyuanKeys(8),
  full: hunyuanKeys(16),
  fast: [...hunyuanKeys(16), 'model.guidance_in.in_layer.weight'],
  v21: ['model.t_embedder.mlp.2.weight', 'model.blocks.0.attn1.k_norm.weight', 'model.x_embedder.weight', 'vae.post_kl.weight'],
  sd15: ['model.diffusion_model.input_blocks.0.0.weight', 'first_stage_model.decoder.conv_in.weight', 'cond_stage_model.transformer.text_model.embeddings.position_embedding.weight'],
};

function hunyuanKeys(depth: number): string[] {
  const keys = ['model.latent_in.weight', 'model.cond_in.weight', 'vae.post_kl.weight', 'conditioner.main_image_encoder.model.embeddings.cls_token'];
  for (let i = 0; i < depth; i++) keys.push(`model.double_blocks.${i}.img_attn.qkv.weight`);
  for (let i = 0; i < depth * 2; i++) keys.push(`model.single_blocks.${i}.linear1.weight`);
  return keys;
}

export interface FakeComfyOptions {
  /** file name -> tensor names; written into a temp checkpoints folder. */
  checkpoints?: Record<string, string[]>;
  /** Node id that fails with an MPS out-of-memory error. */
  failAt?: string;
  /** Node id at which the server drops every websocket (a crash). */
  crashAt?: string;
  /** Node types this ComfyUI doesn't have (an old version). */
  withoutNodes?: string[];
  /** Hide /internal/folder_paths (ComfyUI on another machine). */
  hideFolders?: boolean;
}

export async function startFakeComfy(opts: FakeComfyOptions = {}) {
  const root = await fs.mkdtemp(path.join((await import('node:os')).tmpdir(), 'fake-comfy-'));
  const ckptDir = path.join(root, 'models', 'checkpoints');
  await fs.mkdir(ckptDir, {recursive: true});
  for (const [name, keys] of Object.entries(opts.checkpoints ?? {'hunyuan3d-dit-v2-mini_fp16.safetensors': MODEL_KEYS.mini})) {
    await writeSafetensors(path.join(ckptDir, name), keys);
  }
  const ckpts = Object.keys(opts.checkpoints ?? {'hunyuan3d-dit-v2-mini_fp16.safetensors': 1}).sort();

  const SPECS: Record<string, Spec> = {
    ImageOnlyCheckpointLoader: {required: {ckpt_name: [ckpts]}},
    LoadImage: {required: {image: [[] as string[], {image_upload: true}]}},
    CLIPVisionEncode: {required: {clip_vision: ['CLIP_VISION'], image: ['IMAGE'], crop: [['center', 'none']]}},
    Hunyuan3Dv2Conditioning: {required: {clip_vision_output: ['CLIP_VISION_OUTPUT']}},
    EmptyLatentHunyuan3Dv2: {required: {resolution: ['INT', {min: 1, max: 8192}], batch_size: ['INT', {min: 1, max: 4096}]}},
    ModelSamplingAuraFlow: {required: {model: ['MODEL'], shift: ['FLOAT', {min: 0, max: 100}]}},
    KSampler: {
      required: {
        model: ['MODEL'],
        seed: ['INT', {min: 0, max: Number.MAX_SAFE_INTEGER}],
        steps: ['INT', {min: 1, max: 10000}],
        cfg: ['FLOAT', {min: 0, max: 100}],
        sampler_name: [['euler', 'euler_ancestral', 'dpmpp_2m']],
        scheduler: [['normal', 'karras', 'simple']],
        positive: ['CONDITIONING'],
        negative: ['CONDITIONING'],
        latent_image: ['LATENT'],
        denoise: ['FLOAT', {min: 0, max: 1}],
      },
    },
    VAEDecodeHunyuan3D: {required: {samples: ['LATENT'], vae: ['VAE'], num_chunks: ['INT', {min: 1000, max: 500000}], octree_resolution: ['INT', {min: 16, max: 512}]}},
    VoxelToMesh: {required: {voxel: ['VOXEL'], algorithm: [['surface net', 'basic']], threshold: ['FLOAT', {min: -1, max: 1}]}},
    SaveGLB: {required: {mesh: ['MESH'], filename_prefix: ['STRING']}},
  };
  for (const n of opts.withoutNodes ?? []) delete SPECS[n];

  const uploaded = new Set<string>();
  const outputs = new Map<string, Buffer>();
  const history: Record<string, unknown> = {};
  const sockets = new Map<string, WebSocket>();
  const state = {prompts: [] as Prompt[], freed: 0, uploads: 0};

  const validate = (prompt: Prompt) => {
    const nodeErrors: Record<string, unknown> = {};
    for (const [id, node] of Object.entries(prompt)) {
      const spec = SPECS[node.class_type];
      if (!spec) {
        return {error: {type: 'invalid_prompt', message: `Cannot execute because node ${node.class_type} does not exist.`, details: `Node ID '#${id}'`, extra_info: {}}, node_errors: {}};
      }
      const errors: unknown[] = [];
      for (const [name, [type, o]] of Object.entries(spec.required)) {
        const v = node.inputs[name];
        if (v === undefined) {
          errors.push({type: 'required_input_missing', message: 'Required input is missing', details: name});
          continue;
        }
        if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string') continue; // link to another node
        const choices = Array.isArray(type) ? (node.class_type === 'LoadImage' ? [...uploaded] : type) : null;
        if (choices && !choices.includes(v as string)) errors.push({type: 'value_not_in_list', message: 'Value not in list', details: `${name}: '${v}' not in ${JSON.stringify(choices)}`});
        if (o && typeof v === 'number' && ((o.min as number) > v || (o.max as number) < v)) errors.push({type: 'value_bigger_than_max', message: 'Value out of range', details: `${name}: ${v}`});
      }
      if (errors.length) nodeErrors[id] = {errors, dependent_outputs: [], class_type: node.class_type};
    }
    return Object.keys(nodeErrors).length
      ? {error: {type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation', details: '', extra_info: {}}, node_errors: nodeErrors}
      : null;
  };

  const execute = async (promptId: string, clientId: string, prompt: Prompt) => {
    const ws = sockets.get(clientId);
    const send = (type: string, data: unknown) => ws?.send(JSON.stringify({type, data}));
    const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
    send('execution_start', {prompt_id: promptId, timestamp: Date.now()});
    send('execution_cached', {nodes: [], prompt_id: promptId, timestamp: Date.now()});
    for (const [id, node] of Object.entries(prompt)) {
      send('executing', {node: id, display_node: id, prompt_id: promptId});
      if (id === opts.crashAt) {
        for (const s of sockets.values()) s.terminate();
        return;
      }
      if (id === opts.failAt) {
        send('execution_error', {
          prompt_id: promptId,
          node_id: id,
          node_type: node.class_type,
          exception_message: 'MPS backend out of memory (MPS allocated: 7.20 GB, other allocations: 0.80 GB, max allowed: 9.07 GB).',
          exception_type: 'RuntimeError',
          traceback: [],
        });
        history[promptId] = {prompt: [0, promptId, prompt, {}, []], outputs: {}, status: {status_str: 'error', completed: false, messages: []}};
        return;
      }
      if (node.class_type === 'KSampler') {
        for (let i = 1; i <= node.inputs.steps; i++) send('progress', {value: i, max: node.inputs.steps, prompt_id: promptId, node: id});
      }
      if (node.class_type === 'SaveGLB') {
        const prefix = String(node.inputs.filename_prefix);
        const subfolder = prefix.includes('/') ? prefix.slice(0, prefix.lastIndexOf('/')) : '';
        const filename = `${prefix.slice(prefix.lastIndexOf('/') + 1)}_00001_.glb`;
        outputs.set(`${subfolder}/${filename}`, createCubeGlb());
        const ui = {'3d': [{filename, subfolder, type: 'output'}], camera_info: [null], model_3d_info: []};
        send('executed', {node: id, display_node: id, output: ui, prompt_id: promptId});
        history[promptId] = {prompt: [0, promptId, prompt, {}, [id]], outputs: {[id]: ui}, status: {status_str: 'success', completed: true, messages: []}, meta: {}};
      }
      await wait(1);
    }
    send('execution_success', {prompt_id: promptId, timestamp: Date.now()});
    send('executing', {node: null, prompt_id: promptId});
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://x');
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const json = (code: number, o: unknown) => {
      res.writeHead(code, {'content-type': 'application/json'});
      res.end(JSON.stringify(o));
    };
    if (url.pathname === '/system_stats') return json(200, {system: {os: 'darwin', ram_total: 8 * 2 ** 30}, devices: [{name: 'mps', type: 'mps'}]});
    if (url.pathname === '/internal/folder_paths' && !opts.hideFolders) return json(200, {checkpoints: [ckptDir], loras: [path.join(root, 'models', 'loras')]});
    if (url.pathname.startsWith('/object_info')) {
      const cls = decodeURIComponent(url.pathname.split('/')[2] ?? '');
      const info = (c: string) => ({input: {required: Object.fromEntries(Object.entries(SPECS[c]!.required).map(([k, [t, o]]) => [k, o ? [t, o] : [t]]))}, name: c});
      if (cls) return json(200, SPECS[cls] ? {[cls]: info(cls)} : {});
      return json(200, Object.fromEntries(Object.keys(SPECS).map(c => [c, info(c)])));
    }
    if (url.pathname === '/upload/image' && req.method === 'POST') {
      const form = await new Request('http://x', {method: 'POST', headers: req.headers as HeadersInit, body}).formData();
      const file = form.get('image');
      if (!(file instanceof File) || !file.name) return res.writeHead(400).end();
      uploaded.add(file.name);
      state.uploads++;
      return json(200, {name: file.name, subfolder: '', type: 'input'});
    }
    if (url.pathname === '/prompt' && req.method === 'POST') {
      const data = JSON.parse(body.toString()) as {prompt?: Prompt; client_id?: string};
      if (!data.prompt) return json(400, {error: {type: 'no_prompt', message: 'No prompt provided'}, node_errors: {}});
      const invalid = validate(data.prompt);
      if (invalid) return json(400, invalid);
      state.prompts.push(data.prompt);
      const promptId = randomUUID();
      setTimeout(() => void execute(promptId, data.client_id ?? '', data.prompt!), 5);
      return json(200, {prompt_id: promptId, number: 1, node_errors: {}});
    }
    if (url.pathname.startsWith('/history/')) {
      const id = url.pathname.split('/')[2]!;
      return json(200, history[id] ? {[id]: history[id]} : {});
    }
    if (url.pathname === '/view') {
      const file = outputs.get(`${url.searchParams.get('subfolder') ?? ''}/${url.searchParams.get('filename')}`);
      if (!file || url.searchParams.get('type') !== 'output') return res.writeHead(404).end();
      res.writeHead(200, {'content-type': 'model/gltf-binary'});
      return res.end(file);
    }
    if (url.pathname === '/free') {
      state.freed++;
      return res.writeHead(200).end();
    }
    if (url.pathname === '/interrupt') return res.writeHead(200).end();
    res.writeHead(404).end();
  });
  const wss = new WebSocketServer({server, path: '/ws'});
  wss.on('connection', (ws, req) => {
    const clientId = new URL(req.url!, 'http://x').searchParams.get('clientId') ?? randomUUID();
    sockets.set(clientId, ws);
    ws.send(JSON.stringify({type: 'status', data: {status: {exec_info: {queue_remaining: 0}}, sid: clientId}}));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url,
    ckptDir,
    state,
    async close() {
      for (const s of sockets.values()) s.terminate();
      wss.close();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await fs.rm(root, {recursive: true, force: true});
    },
  };
}
