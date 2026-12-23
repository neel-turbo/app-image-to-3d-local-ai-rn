import {EventEmitter} from 'node:events';
import type {JobKind, JobStatus} from '@threed/contracts';
import {shortId} from '../util/fsx';

export interface JobContext {
  job: JobStatus;
  report(update: {progress?: number; stage?: string; message?: string}): void;
  signal: AbortSignal;
}

export type JobRunner = (ctx: JobContext) => Promise<{modelId: string}>;

export interface ResourceArbiter {
  /** Free unified memory before a heavy job (e.g. unload the Ollama model). */
  beforeJob(kind: JobKind): Promise<void>;
  /** Give memory back afterwards (e.g. ComfyUI /free). */
  afterJob(kind: JobKind): Promise<void>;
}

/** Builds waiting behind the running one. More than this is a mistake or abuse, not a plan. */
export const MAX_PENDING_JOBS = 10;
/** Finished jobs kept for `GET /jobs/:id` (a phone that reconnects), so the list can't grow forever. */
const MAX_FINISHED_JOBS = 100;

/**
 * Serial job queue. On an 8 GB M1 the photogrammetry engine, a Hunyuan3D
 * diffusion model and an Ollama vision model cannot share unified memory, so
 * exactly one heavy job runs at a time and the arbiter evicts the others first.
 */
export class JobQueue extends EventEmitter {
  private jobs = new Map<string, JobStatus>();
  private pending: Array<{id: string; run: JobRunner}> = [];
  private running: {id: string; abort: AbortController} | null = null;

  constructor(private readonly arbiter: ResourceArbiter = {beforeJob: async () => {}, afterJob: async () => {}}) {
    super();
  }

  /** True when another build should wait before being queued. */
  get full(): boolean {
    return this.pending.length >= MAX_PENDING_JOBS;
  }

  get busy(): boolean {
    return this.running !== null;
  }

  get(id: string): JobStatus | undefined {
    return this.jobs.get(id);
  }

  list(): JobStatus[] {
    return [...this.jobs.values()];
  }

  enqueue(captureId: string, kind: JobKind, run: JobRunner): JobStatus {
    const now = new Date().toISOString();
    const job: JobStatus = {jobId: shortId('job'), captureId, kind, state: 'queued', progress: 0, stage: 'Waiting for your Mac', createdAt: now, updatedAt: now};
    this.jobs.set(job.jobId, job);
    this.pending.push({id: job.jobId, run});
    this.refreshQueuePositions();
    this.emit('update', {...job});
    void this.pump();
    return {...this.jobs.get(job.jobId)!};
  }

  cancel(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.state === 'succeeded' || job.state === 'failed' || job.state === 'cancelled') return false;
    if (this.running?.id === id) {
      this.running.abort.abort();
      return true;
    }
    this.pending = this.pending.filter(p => p.id !== id);
    this.update(id, {state: 'cancelled', stage: 'Cancelled'});
    this.refreshQueuePositions();
    return true;
  }

  /** Cancels everything (Ctrl-C): the running engine gets its abort signal instead of being orphaned. */
  cancelAll(): void {
    for (const p of [...this.pending]) this.cancel(p.id);
    if (this.running) this.cancel(this.running.id);
  }

  private forgetOldJobs() {
    const finished = [...this.jobs.values()].filter(j => j.state === 'succeeded' || j.state === 'failed' || j.state === 'cancelled');
    for (const job of finished.slice(0, Math.max(0, finished.length - MAX_FINISHED_JOBS))) this.jobs.delete(job.jobId);
  }

  /** Resolves when nothing is queued or running (tests, graceful shutdown). */
  async idle(): Promise<void> {
    while (this.running || this.pending.length) await new Promise(r => setTimeout(r, 5));
  }

  private update(id: string, patch: Partial<JobStatus>) {
    const job = this.jobs.get(id);
    if (!job) return;
    // A report without a number (e.g. {stage: 'Saving model'}) must not wipe the
    // last progress: undefined fields are skipped and only finite numbers count.
    const {progress, ...rest} = patch;
    for (const [key, value] of Object.entries(rest)) {
      if (value !== undefined) (job as unknown as Record<string, unknown>)[key] = value;
    }
    if (typeof progress === 'number' && Number.isFinite(progress)) job.progress = Math.max(0, Math.min(1, progress));
    job.updatedAt = new Date().toISOString();
    this.emit('update', {...job});
  }

  private refreshQueuePositions() {
    this.pending.forEach((p, i) => {
      const job = this.jobs.get(p.id);
      if (job) job.queuePosition = i + (this.running ? 1 : 0);
    });
  }

  private async pump(): Promise<void> {
    if (this.running || !this.pending.length) return;
    const next = this.pending.shift()!;
    const job = this.jobs.get(next.id)!;
    const abort = new AbortController();
    this.running = {id: next.id, abort};
    this.refreshQueuePositions();
    delete job.queuePosition;
    this.update(job.jobId, {state: 'running', stage: 'Preparing', progress: 0});
    try {
      await this.arbiter.beforeJob(job.kind);
      const result = await next.run({
        job: {...job},
        signal: abort.signal,
        report: ({progress, stage, message}) => this.update(job.jobId, {progress, stage: stage ?? job.stage, message}),
      });
      if (abort.signal.aborted) throw new Error('Cancelled');
      this.update(job.jobId, {state: 'succeeded', progress: 1, stage: 'Done', modelId: result.modelId});
    } catch (e) {
      const cancelled = abort.signal.aborted;
      this.update(job.jobId, {
        state: cancelled ? 'cancelled' : 'failed',
        stage: cancelled ? 'Cancelled' : 'Failed',
        message: cancelled ? undefined : e instanceof Error ? e.message : String(e),
      });
    } finally {
      await this.arbiter.afterJob(job.kind).catch(() => {});
      this.running = null;
      this.forgetOldJobs();
      this.refreshQueuePositions();
      void this.pump();
    }
  }
}
