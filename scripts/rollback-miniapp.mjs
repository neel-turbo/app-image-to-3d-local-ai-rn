#!/usr/bin/env node
/**
 * Instantly stop serving a bad mini app version (phones fall back to the
 * previous one on next launch; devices that already crashed on it have
 * blacklisted it locally anyway).
 *
 *   pnpm rollback:miniapp profile 1.3.0            # disable 1.3.0
 *   pnpm rollback:miniapp profile 1.3.0 --enable   # re-enable
 *   pnpm rollback:miniapp gallery 1.2.0 --rollout 10
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [app, version, ...rest] = process.argv.slice(2);
const otaIndex = rest.indexOf('--ota-dir');
const otaDir = otaIndex >= 0 ? path.resolve(rest[otaIndex + 1]) : path.join(root, 'gateway', 'ota');
const file = path.join(otaDir, 'releases.json');

if (!app || !version) {
  console.error('usage: rollback-miniapp <app> <version> [--enable] [--rollout <0-100>]');
  process.exit(1);
}
const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
const release = doc.releases.find(r => r.app === app && r.version === version);
if (!release) {
  console.error(`✖ ${app}@${version} not found in ${file}`);
  process.exit(1);
}
const rolloutIndex = rest.indexOf('--rollout');
if (rolloutIndex >= 0) release.rollout = Number(rest[rolloutIndex + 1]);
else if (rest.includes('--enable')) delete release.disabled;
else release.disabled = true;
fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n');
console.log(`✅ ${app}@${version}: ${release.disabled ? 'disabled' : 'enabled'}, rollout ${release.rollout}%`);
