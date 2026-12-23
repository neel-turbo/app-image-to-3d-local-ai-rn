import {createHash, createHmac, randomBytes, randomInt, timingSafeEqual} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {PAIRING_CODE_LENGTH} from '@threed/contracts';
import {readJson, writeJson} from './util/fsx';

export interface DeviceRecord {
  deviceId: string;
  deviceName: string;
  tokenHash: string;
  pairedAt: string;
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/** devices.json is re-read when it changed on disk (`pnpm devices remove`), at most this often. */
const RELOAD_EVERY_MS = 1000;

export interface PairingOptions {
  codeTtlMs?: number;
  /** Wrong guesses from one IP before it has to wait a minute. */
  maxFailuresPerMinute?: number;
  /** Wrong guesses from everyone together before the code is replaced and pairing pauses. */
  maxFailuresPerCode?: number;
  now?: () => number;
  onCode?: (code: string) => void;
  onLockout?: (seconds: number) => void;
}

/**
 * Bluetooth-style pairing: the Mac shows a 6-digit code in its terminal, the
 * phone sends it once and receives a long random token. Only SHA-256 hashes of
 * tokens are written to disk. Codes work once and rotate every 10 minutes.
 *
 * Guessing is limited twice: per IP, and for the whole network. A 6-digit code
 * alone would fall to someone rotating through many addresses, so after a few
 * wrong guesses in total the code is thrown away and pairing pauses, longer
 * each time (30 s, 1 min, 2 min … 15 min).
 */
export class PairingManager {
  private code = '';
  private codeIssuedAt = 0;
  private devices: DeviceRecord[] = [];
  private failures = new Map<string, {count: number; since: number}>();
  private failuresOnCode = 0;
  private lockouts = 0;
  private lockedUntil = 0;
  private loaded = false;
  private mtimeMs = 0;
  private checkedAt = 0;

  constructor(
    private readonly dataDir: string,
    private readonly opts: PairingOptions = {},
  ) {}

  private get file() {
    return path.join(this.dataDir, 'devices.json');
  }
  private now() {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    await this.readDevices();
    this.rotate();
  }

  private async readDevices() {
    this.mtimeMs = await fs.stat(this.file).then(s => s.mtimeMs, () => 0);
    const list = await readJson<DeviceRecord[]>(this.file, []);
    this.devices = Array.isArray(list) ? list.filter(d => typeof d?.tokenHash === 'string') : [];
  }

  private async saveDevices() {
    await writeJson(this.file, this.devices);
    this.mtimeMs = await fs.stat(this.file).then(s => s.mtimeMs, () => 0);
  }

  /** Picks up devices removed with `pnpm devices` while the gateway runs. */
  private async refresh() {
    const t = Date.now();
    if (t - this.checkedAt < RELOAD_EVERY_MS) return;
    this.checkedAt = t;
    const mtimeMs = await fs.stat(this.file).then(s => s.mtimeMs, () => 0);
    if (mtimeMs !== this.mtimeMs) await this.readDevices();
  }

  /** Current code (rotates when expired). */
  currentCode(): string {
    if (!this.code || this.now() - this.codeIssuedAt > (this.opts.codeTtlMs ?? 10 * 60_000)) this.rotate();
    return this.code;
  }

  rotate(): string {
    this.code = String(randomInt(0, 10 ** PAIRING_CODE_LENGTH)).padStart(PAIRING_CODE_LENGTH, '0');
    this.codeIssuedAt = this.now();
    this.failuresOnCode = 0;
    this.opts.onCode?.(this.code);
    return this.code;
  }

  private recordFailure(ip: string) {
    const now = this.now();
    // Old entries go, so the map can't grow with every address that ever guessed.
    for (const [key, f] of this.failures) if (now - f.since >= 60_000) this.failures.delete(key);
    const entry = this.failures.get(ip) ?? {count: 0, since: now};
    entry.count += 1;
    this.failures.set(ip, entry);
    if (++this.failuresOnCode < (this.opts.maxFailuresPerCode ?? 10)) return;
    const seconds = Math.min(15 * 60, 30 * 2 ** this.lockouts++);
    this.lockedUntil = now + seconds * 1000;
    this.rotate();
    this.opts.onLockout?.(seconds);
  }

  async pair(code: string, deviceId: string, deviceName: string, ip: string): Promise<{token: string} | {error: 'rate-limited' | 'invalid-code'}> {
    await this.load();
    const f = this.failures.get(ip);
    if (this.now() < this.lockedUntil) return {error: 'rate-limited'};
    if (f && this.now() - f.since < 60_000 && f.count >= (this.opts.maxFailuresPerMinute ?? 5)) return {error: 'rate-limited'};
    const expected = Buffer.from(this.currentCode());
    const given = Buffer.from(String(code).replace(/\D/g, '').padEnd(expected.length, 'x').slice(0, expected.length));
    if (!timingSafeEqual(expected, given)) {
      this.recordFailure(ip);
      return {error: 'invalid-code'};
    }
    // Used up before anything asynchronous: the same code sent twice at once pairs one phone, not two.
    this.rotate();
    this.failures.delete(ip);
    this.lockouts = 0;
    const token = randomBytes(32).toString('base64url');
    await this.refresh();
    this.devices = this.devices.filter(d => d.deviceId !== deviceId || !deviceId);
    this.devices.push({deviceId, deviceName: deviceName.slice(0, 60), tokenHash: hash(token), pairedAt: new Date(this.now()).toISOString()});
    await this.saveDevices();
    return {token};
  }

  /** Is this token paired right now? (In memory; `verify` also looks for changes on disk.) */
  isPaired(token: string | undefined | null): boolean {
    if (!token) return false;
    const h = hash(token);
    return this.devices.some(d => d.tokenHash === h);
  }

  async verify(token: string | undefined | null): Promise<boolean> {
    if (!token) return false;
    await this.load();
    await this.refresh();
    return this.isPaired(token);
  }

  /** "Unpair" on the phone: the token stops working on the Mac too, not just on the phone. */
  async revokeToken(token: string): Promise<boolean> {
    await this.load();
    const h = hash(token);
    const keep = this.devices.filter(d => d.tokenHash !== h);
    if (keep.length === this.devices.length) return false;
    this.devices = keep;
    await this.saveDevices();
    return true;
  }

  /** Removes a phone by its position in `list()` (0-based). Used by `pnpm devices remove`. */
  async revokeAt(index: number): Promise<DeviceRecord | null> {
    await this.load();
    const [removed] = this.devices.splice(index, 1);
    if (!removed) return null;
    await this.saveDevices();
    return removed;
  }

  async revokeAll(): Promise<void> {
    this.devices = [];
    await this.saveDevices();
  }

  get pairedDevices(): ReadonlyArray<Omit<DeviceRecord, 'tokenHash'>> {
    return this.devices.map(({tokenHash: _t, ...d}) => d);
  }
}

/** How long a file ticket is good for: the rest of this hour plus one more. */
const TICKET_WINDOW_MS = 60 * 60_000;

/**
 * Short-lived, read-only tickets for the files of ONE model. They go into web
 * addresses (the 3D viewer page, Android's Scene Viewer, iOS Quick Look), where
 * the phone's own token must never appear: those addresses end up in the Google
 * app, in browser history and in logs.
 *
 * A ticket is `<expiry>.<HMAC of model + expiry>`, signed with a key that only
 * lives in this process, so nothing is stored and a restart cancels all of them.
 * Within one hour the ticket stays the same, so the viewer's cached file is reused.
 */
export class FileTickets {
  private readonly key = randomBytes(32);
  constructor(private readonly now: () => number = () => Date.now()) {}

  private sign(modelId: string, exp: number) {
    return createHmac('sha256', this.key).update(`${modelId}|${exp}`).digest('base64url');
  }

  issue(modelId: string): {ticket: string; expiresAt: string} {
    const exp = (Math.floor(this.now() / TICKET_WINDOW_MS) + 2) * TICKET_WINDOW_MS;
    return {ticket: `${exp}.${this.sign(modelId, exp)}`, expiresAt: new Date(exp).toISOString()};
  }

  verify(ticket: unknown, modelId: string): boolean {
    if (typeof ticket !== 'string') return false;
    const m = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(ticket);
    if (!m || Number(m[1]) <= this.now()) return false;
    return timingSafeEqual(Buffer.from(this.sign(modelId, Number(m[1]))), Buffer.from(m[2]!));
  }
}

/** The phone's token from `Authorization: Bearer <token>`. */
export function bearerToken(headers: Record<string, unknown>): string | null {
  const auth = headers.authorization;
  return typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7).trim() || null : null;
}

/** `?token=` in the address, sent by app builds before 1.2. Only accepted on a few read-only routes. */
export function queryToken(query: unknown): string | null {
  const q = (query as Record<string, unknown> | undefined)?.token;
  return typeof q === 'string' && q ? q : null;
}
