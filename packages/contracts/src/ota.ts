/**
 * OTA contract for Re.Pack Module Federation mini apps + the shared helpers
 * (semver compare, rollout bucketing, release selection) used by BOTH the
 * gateway (server-side selection) and the app (client-side fallback).
 */

export type OtaPlatform = 'ios' | 'android';

/** One entry in gateway/ota/releases.json, written by scripts/release-miniapp.mjs */
export interface OtaRelease {
  app: string;
  version: string;
  platforms: OtaPlatform[];
  /** Oldest shell (host) binary this bundle works with. */
  minHostVersion: string;
  /** 0..100 — percentage of devices that receive this release. */
  rollout: number;
  /** Set by `pnpm rollback:miniapp` — never served again. */
  disabled?: boolean;
  createdAt: string;
  notes?: string;
  sizeBytes?: Partial<Record<OtaPlatform, number>>;
}

export interface OtaReleaseFile {
  schema: 1;
  releases: OtaRelease[];
}

export interface OtaEntry {
  version: string;
  /** Absolute URL of the mini app's mf-manifest.json for this version/platform. */
  entry: string;
}

export interface OtaManifestApp extends OtaEntry {
  name: string;
  notes?: string;
  /** Older compatible versions, newest first — used for on-device rollback. */
  fallbacks: OtaEntry[];
}

export interface OtaManifest {
  schema: 1;
  generatedAt: string;
  platform: OtaPlatform;
  hostVersion: string;
  apps: Record<string, OtaManifestApp>;
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export function parseSemver(version: string): SemVer | null {
  const m = SEMVER.exec(version.trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ? m[4].split('.') : [],
  };
}

/** Returns <0, 0, >0 like a comparator. Invalid versions sort lowest. */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return pa ? 1 : pb ? -1 : 0;
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (pa[key] !== pb[key]) return pa[key] - pb[key];
  }
  // A version without prerelease is greater than one with (1.0.0 > 1.0.0-beta).
  if (!pa.prerelease.length || !pb.prerelease.length) {
    return pb.prerelease.length - pa.prerelease.length;
  }
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const x = pa.prerelease[i];
    const y = pb.prerelease[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x) ? Number(x) : NaN;
    const ny = /^\d+$/.test(y) ? Number(y) : NaN;
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) {
      if (nx !== ny) return nx - ny;
    } else if (!Number.isNaN(nx)) {
      return -1;
    } else if (!Number.isNaN(ny)) {
      return 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/** FNV-1a 32-bit — tiny, deterministic, identical in Node and Hermes. */
export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** Stable 0..99 bucket per (device, app) so rollouts don't flap between launches. */
export function rolloutBucket(deviceId: string, app: string): number {
  return fnv1a32(`${deviceId}:${app}`) % 100;
}

export interface SelectOptions {
  app: string;
  platform: OtaPlatform;
  hostVersion: string;
  deviceId: string;
  maxFallbacks?: number;
}

/**
 * Picks the newest eligible release for a device, plus older eligible
 * versions as fallbacks. Eligible = same app, platform supported, not
 * disabled, host new enough. The rollout percentage only gates the *newest*
 * candidates: a device outside a 10% rollout simply gets the previous version.
 */
export function selectReleases(releases: OtaRelease[], opts: SelectOptions): OtaRelease[] {
  const eligible = releases
    .filter(
      r =>
        r.app === opts.app &&
        !r.disabled &&
        r.platforms.includes(opts.platform) &&
        parseSemver(r.version) !== null &&
        compareSemver(opts.hostVersion, r.minHostVersion) >= 0,
    )
    .sort((a, b) => compareSemver(b.version, a.version));
  const bucket = rolloutBucket(opts.deviceId, opts.app);
  const inRollout = eligible.filter(r => bucket < Math.max(0, Math.min(100, r.rollout)));
  return inRollout.slice(0, 1 + (opts.maxFallbacks ?? 2));
}

/** Client side: first manifest entry whose version is not known-bad on this device. */
export function pickEntry(app: OtaManifestApp, badVersions: readonly string[] = []): OtaEntry | null {
  const candidates: OtaEntry[] = [{version: app.version, entry: app.entry}, ...app.fallbacks];
  return candidates.find(c => !badVersions.includes(c.version)) ?? null;
}
