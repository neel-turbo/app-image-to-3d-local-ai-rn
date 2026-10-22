import {spawn} from 'node:child_process';
import fs from 'node:fs';
import readline from 'node:readline';

export interface ObjectCaptureResult {
  usdz: string;
  obj: string | null;
}

export type SpawnFn = typeof spawn;

/** Object Capture needs several GB of scratch space; a full disk kills it without a clear error. */
function lowDiskHint(dir: string): string | null {
  try {
    const s = fs.statfsSync(dir);
    const freeGb = (s.bavail * s.bsize) / 1e9;
    return freeGb < 5 ? `only ${freeGb.toFixed(1)} GB free on the Mac's disk; free up space and try again` : null;
  } catch {
    return null;
  }
}

/** Runs native/object-capture-cli (Apple PhotogrammetrySession) and streams progress. */
export class ObjectCaptureRunner {
  constructor(
    private readonly cfg: {binary: string | null; detail: string},
    private readonly spawnImpl: SpawnFn = spawn,
  ) {}

  available(): boolean {
    return !!this.cfg.binary && fs.existsSync(this.cfg.binary);
  }

  /**
   * `highSensitivity` finds more features on plain, low-texture objects, but is
   * slower: the engine uses it only to retry a failed build.
   */
  run(
    input: string,
    output: string,
    onProgress: (fraction: number, stage: string) => void,
    signal?: AbortSignal,
    detail = this.cfg.detail,
    {highSensitivity = false}: {highSensitivity?: boolean} = {},
  ): Promise<ObjectCaptureResult> {
    return new Promise((resolve, reject) => {
      if (!this.cfg.binary) return reject(new Error('OBJECT_CAPTURE_BIN is not configured'));
      // --sequential: the app's photos are taken in order, walking around the object (faster, steadier alignment).
      const args = ['--input', input, '--output', output, '--detail', detail, '--sequential', ...(highSensitivity ? ['--high-sensitivity'] : [])];
      const child = this.spawnImpl(this.cfg.binary, args, {stdio: ['ignore', 'pipe', 'pipe']});
      let result: ObjectCaptureResult | null = null;
      let lastError = '';
      const abort = () => child.kill('SIGTERM');
      signal?.addEventListener('abort', abort);

      readline.createInterface({input: child.stdout!}).on('line', line => {
        let msg: {event?: string; fraction?: number; stage?: string; message?: string; usdz?: string; obj?: string};
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.event === 'progress' && typeof msg.fraction === 'number') onProgress(msg.fraction, msg.stage ?? 'Reconstructing');
        else if (msg.event === 'stage' && msg.stage) onProgress(-1, msg.stage);
        else if (msg.event === 'error') lastError = msg.message ?? 'Object Capture failed';
        else if (msg.event === 'complete' && msg.usdz) result = {usdz: msg.usdz, obj: msg.obj ?? null};
      });
      // USD prints non-fatal warnings to stderr while packaging the USDZ (e.g. "_EnqueueDependency …
      // failed to resolve reference"). Keep them for the log, but never show one as the failure reason.
      let stderrTail = '';
      child.stderr?.on('data', d => (stderrTail = (stderrTail + String(d)).slice(-2000)));
      child.on('error', e => reject(new Error(`Cannot start Object Capture: ${e.message}`)));
      child.on('close', (code, sig) => {
        signal?.removeEventListener('abort', abort);
        if (code === 0 && result) return resolve(result);
        if (stderrTail.trim()) console.warn(`[object-capture] stderr:\n${stderrTail.trim()}`);
        const how = sig ? `was killed (${sig})` : `exited with code ${code}`;
        const disk = lowDiskHint(output);
        reject(new Error([lastError || `Object Capture ${how}`, disk].filter(Boolean).join(' — ')));
      });
    });
  }
}
