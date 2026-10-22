import {compareSemver, fnv1a32, parseSemver, pickEntry, rolloutBucket, selectReleases, type OtaRelease} from '../ota';

describe('semver', () => {
  it('parses versions with prerelease and build metadata', () => {
    expect(parseSemver('1.2.3')).toEqual({major: 1, minor: 2, patch: 3, prerelease: []});
    expect(parseSemver('v2.0.0-beta.1+sha.abc')).toEqual({major: 2, minor: 0, patch: 0, prerelease: ['beta', '1']});
    expect(parseSemver('1.2')).toBeNull();
    expect(parseSemver('latest')).toBeNull();
  });

  it.each([
    ['1.0.0', '1.0.1', -1],
    ['1.10.0', '1.9.9', 1],
    ['2.0.0', '2.0.0', 0],
    ['1.0.0', '1.0.0-rc.1', 1],
    ['1.0.0-alpha', '1.0.0-alpha.1', -1],
    ['1.0.0-alpha.1', '1.0.0-alpha.beta', -1],
    ['1.0.0-beta.2', '1.0.0-beta.11', -1],
    ['1.0.0-rc.1', '1.0.0-beta', 1],
    ['garbage', '0.0.1', -1],
  ])('compareSemver(%s, %s) has sign %d', (a, b, sign) => {
    expect(Math.sign(compareSemver(a, b))).toBe(sign);
  });
});

describe('rollout bucketing', () => {
  it('matches the FNV-1a reference values', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968);
  });

  it('is stable per device+app and spreads devices across 0..99', () => {
    expect(rolloutBucket('device-1', 'profile')).toBe(rolloutBucket('device-1', 'profile'));
    const buckets = new Set(Array.from({length: 500}, (_, i) => rolloutBucket(`device-${i}`, 'gallery')));
    expect(Math.min(...buckets)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...buckets)).toBeLessThan(100);
    expect(buckets.size).toBeGreaterThan(80);
  });
});

describe('selectReleases', () => {
  const rel = (version: string, over: Partial<OtaRelease> = {}): OtaRelease => ({
    app: 'profile',
    version,
    platforms: ['ios', 'android'],
    minHostVersion: '1.0.0',
    rollout: 100,
    createdAt: '2026-10-01T00:00:00Z',
    ...over,
  });
  const base = {app: 'profile', platform: 'ios' as const, hostVersion: '1.2.0', deviceId: 'device-1'};

  it('returns newest first with up to two fallbacks', () => {
    const out = selectReleases([rel('1.0.0'), rel('1.3.0'), rel('1.1.0'), rel('1.2.0')], base);
    expect(out.map(r => r.version)).toEqual(['1.3.0', '1.2.0', '1.1.0']);
  });

  it('filters disabled, wrong platform, other apps and too-new host requirements', () => {
    const out = selectReleases(
      [
        rel('2.0.0', {disabled: true}),
        rel('1.9.0', {platforms: ['android']}),
        rel('1.8.0', {minHostVersion: '1.5.0'}),
        rel('1.7.0', {app: 'gallery'}),
        rel('1.6.0'),
      ],
      base,
    );
    expect(out.map(r => r.version)).toEqual(['1.6.0']);
  });

  it('gates staged rollouts by device bucket', () => {
    const bucket = rolloutBucket('device-1', 'profile');
    const staged = [rel('1.1.0'), rel('1.2.0', {rollout: bucket})];
    expect(selectReleases(staged, base)[0]!.version).toBe('1.1.0'); // bucket < rollout is false
    const widened = [rel('1.1.0'), rel('1.2.0', {rollout: bucket + 1})];
    expect(selectReleases(widened, base)[0]!.version).toBe('1.2.0');
  });
});

describe('pickEntry', () => {
  const app = {
    name: 'profile',
    version: '1.2.0',
    entry: 'http://mac/ota/bundles/profile/1.2.0/ios/mf-manifest.json',
    fallbacks: [
      {version: '1.1.0', entry: 'http://mac/ota/bundles/profile/1.1.0/ios/mf-manifest.json'},
      {version: '1.0.0', entry: 'http://mac/ota/bundles/profile/1.0.0/ios/mf-manifest.json'},
    ],
  };
  it('prefers the newest version that is not known-bad on this device', () => {
    expect(pickEntry(app)!.version).toBe('1.2.0');
    expect(pickEntry(app, ['1.2.0'])!.version).toBe('1.1.0');
    expect(pickEntry(app, ['1.2.0', '1.1.0', '1.0.0'])).toBeNull();
  });
});
