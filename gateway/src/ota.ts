import fs from 'node:fs';
import path from 'node:path';
import {MINI_APPS, OTA_PREFIX, selectReleases, type OtaManifest, type OtaPlatform, type OtaReleaseFile} from '@threed/contracts';
import {readJson} from './util/fsx';

/**
 * Serves the OTA manifest. Releases are written by scripts/release-miniapp.mjs
 * into ota/releases.json, bundles into ota/bundles/<app>/<version>/<platform>/.
 * Versioned paths are immutable, so phones can cache them forever.
 */
export class OtaService {
  constructor(private readonly otaDir: string) {}

  get bundlesDir() {
    return path.join(this.otaDir, 'bundles');
  }

  async releaseFile(): Promise<OtaReleaseFile> {
    return readJson<OtaReleaseFile>(path.join(this.otaDir, 'releases.json'), {schema: 1, releases: []});
  }

  private bundleExists(app: string, version: string, platform: OtaPlatform) {
    return fs.existsSync(path.join(this.bundlesDir, app, version, platform, 'mf-manifest.json'));
  }

  async manifest(opts: {platform: OtaPlatform; hostVersion: string; deviceId: string; baseUrl: string}): Promise<OtaManifest> {
    const {releases} = await this.releaseFile();
    const available = releases.filter(r => this.bundleExists(r.app, r.version, opts.platform));
    const entry = (app: string, version: string) => `${opts.baseUrl}${OTA_PREFIX}/bundles/${app}/${version}/${opts.platform}/mf-manifest.json`;
    const apps: OtaManifest['apps'] = {};
    for (const app of MINI_APPS) {
      const [latest, ...fallbacks] = selectReleases(available, {app, platform: opts.platform, hostVersion: opts.hostVersion, deviceId: opts.deviceId});
      if (!latest) continue;
      apps[app] = {
        name: app,
        version: latest.version,
        entry: entry(app, latest.version),
        notes: latest.notes,
        fallbacks: fallbacks.map(r => ({version: r.version, entry: entry(app, r.version)})),
      };
    }
    return {schema: 1, generatedAt: new Date().toISOString(), platform: opts.platform, hostVersion: opts.hostVersion, apps};
  }
}
