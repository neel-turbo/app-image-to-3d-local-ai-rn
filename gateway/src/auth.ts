import {createHash, randomBytes, randomInt, timingSafeEqual} from 'node:crypto';
import path from 'node:path';
import {PAIRING_CODE_LENGTH} from '@threed/contracts';
import {readJson, writeJson} from './util/fsx';

interface DeviceRecord {
  deviceId: string;
  deviceName: string;
  tokenHash: string;
  pairedAt: string;
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Bluetooth-style pairing: the Mac shows a 6-digit code in its terminal, the
 * phone sends it once and receives a long random token. Only SHA-256 hashes of
 * tokens are written to disk. Codes rotate after every pairing and every 10
 * minutes, and wrong guesses are rate-limited per IP.
 */
export class PairingManager {
  private code = '';
  private codeIssuedAt = 0;
  private devices: DeviceRecord[] = [];
  private failures = new Map<string, {count: number; since: number}>();
  private loaded = false;

  constructor(
    private readonly dataDir: string,
    private readonly opts: {codeTtlMs?: number; maxFailuresPerMinute?: number; now?: () => number; onCode?: (code: string) => void} = {},
  ) {}

  private get file() {
    return path.join(this.dataDir, 'devices.json');
  }
  private now() {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    this.devices = await readJson<DeviceRecord[]>(this.file, []);
    this.loaded = true;
    this.rotate();
  }

  /** Current code (rotates when expired). */
  currentCode(): string {
    if (!this.code || this.now() - this.codeIssuedAt > (this.opts.codeTtlMs ?? 10 * 60_000)) this.rotate();
    return this.code;
  }

  rotate(): string {
    this.code = String(randomInt(0, 10 ** PAIRING_CODE_LENGTH)).padStart(PAIRING_CODE_LENGTH, '0');
    this.codeIssuedAt = this.now();
    this.opts.onCode?.(this.code);
    return this.code;
  }

  async pair(code: string, deviceId: string, deviceName: string, ip: string): Promise<{token: string} | {error: 'rate-limited' | 'invalid-code'}> {
    await this.load();
    const f = this.failures.get(ip);
    if (f && this.now() - f.since < 60_000 && f.count >= (this.opts.maxFailuresPerMinute ?? 5)) return {error: 'rate-limited'};
    const expected = Buffer.from(this.currentCode());
    const given = Buffer.from(String(code).replace(/\D/g, '').padEnd(expected.length, 'x').slice(0, expected.length));
    if (!timingSafeEqual(expected, given)) {
      const entry = f && this.now() - f.since < 60_000 ? f : {count: 0, since: this.now()};
      entry.count += 1;
      this.failures.set(ip, entry);
      return {error: 'invalid-code'};
    }
    this.failures.delete(ip);
    const token = randomBytes(32).toString('base64url');
    this.devices = this.devices.filter(d => d.deviceId !== deviceId || !deviceId);
    this.devices.push({deviceId, deviceName: deviceName.slice(0, 60), tokenHash: hash(token), pairedAt: new Date(this.now()).toISOString()});
    await writeJson(this.file, this.devices);
    this.rotate();
    return {token};
  }

  async verify(token: string | undefined | null): Promise<boolean> {
    if (!token) return false;
    await this.load();
    const h = hash(token);
    return this.devices.some(d => d.tokenHash === h);
  }

  async revokeAll(): Promise<void> {
    this.devices = [];
    await writeJson(this.file, this.devices);
  }

  get pairedDevices(): ReadonlyArray<Omit<DeviceRecord, 'tokenHash'>> {
    return this.devices.map(({tokenHash: _t, ...d}) => d);
  }
}

/** Accepts `Authorization: Bearer <token>` or `?token=` (WebView/Image/WebSocket can't set headers). */
export function extractToken(headers: Record<string, unknown>, query: Record<string, unknown> | undefined): string | null {
  const auth = headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const q = query?.token;
  return typeof q === 'string' && q ? q : null;
}
