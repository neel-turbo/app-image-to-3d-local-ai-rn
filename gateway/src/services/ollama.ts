import type {AssistContext, AssistResponse} from '@threed/contracts';
import {assistSchema, buildUserMessage, normaliseAssist, SYSTEM_PROMPTS} from './assistPrompt';

export {normaliseAssist} from './assistPrompt';

export type Fetch = typeof fetch;

/** What the gateway found when it tried to reach Ollama (printed at startup and by `pnpm check-setup`). */
export interface OllamaDiagnosis {
  url: string;
  model: string;
  reachable: boolean;
  /** Ollama server version, when reachable. */
  version?: string;
  /** Models already pulled on this Mac. */
  installed: string[];
  modelPresent: boolean;
  /** Why it isn't reachable: 'refused' = nothing listening, 'timeout', 'dns' = bad host in OLLAMA_URL. */
  failure?: 'refused' | 'timeout' | 'dns' | 'http' | 'other';
  detail?: string;
}

/** `qwen3.5` and `qwen3.5:latest` are the same model to Ollama. */
export const modelMatches = (installed: string, wanted: string) =>
  installed === wanted || installed === `${wanted}:latest` || `${installed}:latest` === wanted;

function classify(e: unknown): Pick<OllamaDiagnosis, 'failure' | 'detail'> {
  const err = e as {name?: string; message?: string; cause?: {code?: string; message?: string}};
  const code = err?.cause?.code;
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return {failure: 'timeout', detail: 'timed out'};
  if (code === 'ECONNREFUSED') return {failure: 'refused', detail: 'nothing is listening on that address'};
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return {failure: 'dns', detail: `unknown host (${code})`};
  return {failure: 'other', detail: err?.cause?.message ?? err?.message ?? String(e)};
}

/** Talks to the local Ollama server (http://127.0.0.1:11434). Nothing leaves the Mac. */
export class OllamaClient {
  constructor(
    private readonly cfg: {url: string; model: string; keepAlive: string},
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  async isUp(): Promise<boolean> {
    try {
      const res = await this.fetchImpl(`${this.cfg.url}/api/tags`, {signal: AbortSignal.timeout(1500)});
      return res.ok;
    } catch {
      return false;
    }
  }

  async hasModel(): Promise<boolean> {
    return (await this.diagnose()).modelPresent;
  }

  /** Is Ollama reachable, which version, and is the configured model pulled? Never throws. */
  async diagnose(): Promise<OllamaDiagnosis> {
    const base = {url: this.cfg.url, model: this.cfg.model, installed: [] as string[], modelPresent: false};
    let tags: Response;
    try {
      tags = await this.fetchImpl(`${this.cfg.url}/api/tags`, {signal: AbortSignal.timeout(3000)});
    } catch (e) {
      return {...base, reachable: false, ...classify(e)};
    }
    if (!tags.ok) return {...base, reachable: false, failure: 'http', detail: `GET /api/tags answered ${tags.status} — is this really Ollama?`};
    const body = (await tags.json().catch(() => ({}))) as {models?: Array<{name: string}>};
    const installed = (body.models ?? []).map(m => m.name);
    const version = await this.fetchImpl(`${this.cfg.url}/api/version`, {signal: AbortSignal.timeout(3000)})
      .then(r => (r.ok ? (r.json() as Promise<{version?: string}>) : ({} as {version?: string})))
      .then(v => v.version)
      .catch(() => undefined);
    return {...base, reachable: true, version, installed, modelPresent: installed.some(n => modelMatches(n, this.cfg.model))};
  }

  /** Mode-specific advice for one photo (see assistPrompt.ts). */
  async describe(imageBase64: string, ctx: AssistContext = {mode: 'photogrammetry'}): Promise<AssistResponse> {
    const res = await this.chat(imageBase64, ctx).catch((e: unknown) => {
      const {failure} = classify(e);
      if (failure === 'timeout') throw new Error(`Ollama took longer than 3 minutes — try the smaller model (OLLAMA_MODEL=qwen3.5:2b)`);
      throw new Error(`Can't reach Ollama at ${this.cfg.url} — open the Ollama app on your Mac or run "ollama serve"`);
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Ollama ${res.status}: ${text.slice(0, 200) || 'request failed'}${res.status === 404 ? ` — run "ollama pull ${this.cfg.model}"` : ''}`);
    }
    const body = (await res.json()) as {message?: {content?: string}};
    return {...normaliseAssist(body.message?.content ?? '', ctx), model: this.cfg.model};
  }

  /** The exact /api/chat request for a photo (exported for tests and for tuning prompts). */
  chatRequest(imageBase64: string, ctx: AssistContext) {
    return {
      model: this.cfg.model,
      stream: false,
      think: false, // qwen3.5 / gemma4 support thinking; skip it for snappy UI answers
      keep_alive: this.cfg.keepAlive,
      format: assistSchema(ctx.mode),
      // Deterministic: the same photo gets the same advice (greedy decoding, fixed seed).
      options: {temperature: 0, seed: 7, num_ctx: 4096, num_predict: 400},
      messages: [
        {role: 'system', content: SYSTEM_PROMPTS[ctx.mode]},
        {role: 'user', content: buildUserMessage(ctx), images: [imageBase64]},
      ],
    };
  }

  private chat(imageBase64: string, ctx: AssistContext): Promise<Response> {
    return this.fetchImpl(`${this.cfg.url}/api/chat`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(this.chatRequest(imageBase64, ctx)),
      signal: AbortSignal.timeout(180_000),
    });
  }

  /**
   * Proves the model really loads and answers with structured JSON (used by `pnpm check-setup`).
   * Unloads it right after (keep_alive 0) so the 8 GB stay free for 3D jobs.
   */
  async testAnswer(timeoutMs = 180_000): Promise<{ok: boolean; ms: number; detail: string}> {
    const started = Date.now();
    try {
      const res = await this.fetchImpl(`${this.cfg.url}/api/chat`, {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({
          model: this.cfg.model,
          stream: false,
          think: false,
          keep_alive: 0,
          format: {type: 'object', properties: {ok: {type: 'boolean'}}, required: ['ok']},
          messages: [{role: 'user', content: 'Health check. Reply with {"ok": true}.'}],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const ms = Date.now() - started;
      if (!res.ok) return {ok: false, ms, detail: `HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}`};
      const content = ((await res.json()) as {message?: {content?: string}}).message?.content ?? '';
      const ok = /"ok"\s*:\s*true/.test(content);
      return {ok, ms, detail: ok ? 'answered with valid JSON' : `unexpected answer: ${content.slice(0, 120)}`};
    } catch (e) {
      return {ok: false, ms: Date.now() - started, detail: classify(e).detail ?? String(e)};
    }
  }

  /** keep_alive: 0 evicts the model from unified memory immediately. */
  async unload(): Promise<void> {
    await this.fetchImpl(`${this.cfg.url}/api/generate`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({model: this.cfg.model, keep_alive: 0}),
      signal: AbortSignal.timeout(5000),
    }).catch(() => undefined);
  }
}

/**
 * Human-readable status + the exact fix, for the gateway console and `pnpm check-setup`.
 * `ok` is false when the assistant can't answer yet.
 */
export function explainOllama(d: OllamaDiagnosis): {ok: boolean; lines: string[]} {
  const local = /\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/.test(d.url);
  if (!d.reachable) {
    const why: Record<NonNullable<OllamaDiagnosis['failure']>, string[]> = {
      refused: local
        ? ['Ollama is not running on this Mac.', 'Fix: open the Ollama app (menu-bar llama icon), or run `ollama serve` in a terminal.']
        : ['Nothing is listening at that address.', 'Fix: on that machine start Ollama with OLLAMA_HOST=0.0.0.0:11434, and allow port 11434 in its firewall.'],
      timeout: ['Ollama did not answer in time.', 'Fix: check OLLAMA_URL; if Ollama is on another machine, check both are on the same network.'],
      dns: ['The host name in OLLAMA_URL does not resolve.', 'Fix: use an IP address, e.g. OLLAMA_URL=http://127.0.0.1:11434'],
      http: [d.detail ?? 'Unexpected HTTP answer.', 'Fix: point OLLAMA_URL at Ollama (default port 11434), not at ComfyUI or the gateway.'],
      other: [d.detail ?? 'Unknown error.', 'Fix: run `curl http://127.0.0.1:11434/api/tags` to see what Ollama says.'],
    };
    return {ok: false, lines: [`❌ Ollama: can't reach ${d.url} (${d.detail ?? d.failure})`, ...why[d.failure ?? 'other'].map(l => `   ${l}`)]};
  }
  const head = `Ollama ${d.version ?? ''} at ${d.url}`.replace(/\s+/g, ' ');
  if (!d.modelPresent) {
    return {
      ok: false,
      lines: [
        `⚠️  ${head} is running, but the model "${d.model}" is not downloaded.`,
        `   Fix: ollama pull ${d.model}`,
        `   Installed now: ${d.installed.length ? d.installed.join(', ') : 'none'}`,
        ...(d.installed.length ? [`   Or use one of them: OLLAMA_MODEL=${d.installed[0]} pnpm gateway`] : []),
      ],
    };
  }
  return {ok: true, lines: [`✅ ${head} — model ${d.model} is ready`]};
}

