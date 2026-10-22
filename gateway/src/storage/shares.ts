import {createHash, randomBytes} from 'node:crypto';
import path from 'node:path';
import {readJson, writeJson} from '../util/fsx';

/** A view-only link to one model. The id is the secret (128 random bits); only its hash is stored. */
export interface ShareRecord {
  hash: string;
  modelId: string;
  createdAt: string;
  expiresAt: string;
}

export const SHARE_TTL_HOURS = {default: 24, max: 24 * 7} as const;
const hash = (id: string) => createHash('sha256').update(id).digest('hex');
export const isShareId = (id: string) => /^[A-Za-z0-9_-]{22}$/.test(id);

/** shares.json in the data dir. Small (one entry per link), rewritten on change. */
export class ShareStore {
  private records: ShareRecord[] | null = null;
  constructor(
    private readonly root: string,
    private readonly now: () => number = Date.now,
  ) {}

  private get file() {
    return path.join(this.root, 'shares.json');
  }
  private async load(): Promise<ShareRecord[]> {
    this.records ??= await readJson<ShareRecord[]>(this.file, []);
    const live = this.records.filter(r => Date.parse(r.expiresAt) > this.now());
    if (live.length !== this.records.length) await this.save(live);
    return this.records;
  }
  private async save(records: ShareRecord[]) {
    this.records = records;
    await writeJson(this.file, records);
  }

  /** New link for a model, valid for `ttlHours` (1 h … 7 days). */
  async create(modelId: string, ttlHours: number = SHARE_TTL_HOURS.default): Promise<{shareId: string; expiresAt: string}> {
    const hours = Math.min(SHARE_TTL_HOURS.max, Math.max(1, Math.round(ttlHours)));
    const shareId = randomBytes(16).toString('base64url');
    const now = this.now();
    const record = {hash: hash(shareId), modelId, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + hours * 3_600_000).toISOString()};
    await this.save([...(await this.load()), record]);
    return {shareId, expiresAt: record.expiresAt};
  }

  /** The model a live link points to, or null (unknown or expired). */
  async resolve(shareId: string): Promise<string | null> {
    if (!isShareId(shareId)) return null;
    const h = hash(shareId);
    return (await this.load()).find(r => r.hash === h)?.modelId ?? null;
  }

  /** Revokes every link to a model (also called when the model is deleted). */
  async revokeAll(modelId: string): Promise<number> {
    const records = await this.load();
    const keep = records.filter(r => r.modelId !== modelId);
    if (keep.length !== records.length) await this.save(keep);
    return records.length - keep.length;
  }

  async count(modelId: string): Promise<number> {
    return (await this.load()).filter(r => r.modelId === modelId).length;
  }
}
