#!/usr/bin/env node
/**
 * Build a mini app with Re.Pack and publish it as an OTA release on the Mac gateway.
 *
 *   pnpm release:miniapp profile                      # ios + android, 100% rollout
 *   pnpm release:miniapp gallery --rollout 20 --notes "New AR button"
 *   pnpm release:miniapp --all --dry-run              # build only, no publish
 *
 * Output: gateway/ota/bundles/<app>/<version>/<platform>/ (immutable) and a new
 * entry in gateway/ota/releases.json. Bump apps/<app>/package.json "version" first.
 */
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MINI_APPS = ['profile', 'gallery'];

function parseArgs(argv) {
  const opts = {apps: [], platforms: ['ios', 'android'], rollout: 100, notes: undefined, dryRun: false, force: false, allowUnsigned: false, otaDir: path.join(root, 'gateway', 'ota')};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--all') opts.apps = [...MINI_APPS];
    else if (a === '--platform') opts.platforms = argv[++i].split(',');
    else if (a === '--rollout') opts.rollout = Number(argv[++i]);
    else if (a === '--notes') opts.notes = argv[++i];
    else if (a === '--ota-dir') opts.otaDir = path.resolve(argv[++i]);
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--force') opts.force = true;
    else if (a === '--allow-unsigned') opts.allowUnsigned = true;
    else if (MINI_APPS.includes(a)) opts.apps.push(a);
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.apps.length) throw new Error(`Which mini app? (${MINI_APPS.join(', ')} or --all)`);
  if (!(opts.rollout >= 0 && opts.rollout <= 100)) throw new Error('--rollout must be 0..100');
  for (const p of opts.platforms) if (!['ios', 'android'].includes(p)) throw new Error(`Unknown platform ${p}`);
  return opts;
}

function copyDir(src, dest, filter) {
  fs.mkdirSync(dest, {recursive: true});
  let bytes = 0;
  for (const entry of fs.readdirSync(src, {withFileTypes: true})) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) bytes += copyDir(from, to, filter);
    else if (filter(entry.name)) {
      fs.copyFileSync(from, to);
      bytes += fs.statSync(to).size;
    }
  }
  return bytes;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const signed = fs.existsSync(path.join(root, 'code-signing.pem'));
  if (!signed && !opts.dryRun && !opts.allowUnsigned) {
    throw new Error('code-signing.pem not found. Run `pnpm keys:codesign` first (release builds verify signatures strictly).');
  }
  const releasesFile = path.join(opts.otaDir, 'releases.json');
  const releaseDoc = fs.existsSync(releasesFile) ? JSON.parse(fs.readFileSync(releasesFile, 'utf8')) : {schema: 1, releases: []};

  for (const app of opts.apps) {
    const appDir = path.join(root, 'apps', app);
    const pkg = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
    const version = pkg.version;
    const exists = releaseDoc.releases.some(r => r.app === app && r.version === version);
    if (exists && !opts.force && !opts.dryRun) throw new Error(`${app}@${version} is already released — bump apps/${app}/package.json "version" (releases are immutable).`);

    const sizeBytes = {};
    for (const platform of opts.platforms) {
      console.log(`\n▶ Building ${app}@${version} for ${platform} with Re.Pack…`);
      const outDir = path.join(appDir, 'build', 'generated', platform);
      fs.rmSync(outDir, {recursive: true, force: true});
      execFileSync('pnpm', ['--filter', `@threed/${app}`, 'exec', 'react-native', 'bundle', '--platform', platform, '--entry-file', 'index.js', '--dev', 'false'], {
        cwd: root,
        stdio: 'inherit',
        env: {...process.env, NODE_ENV: 'production'},
      });
      if (!fs.existsSync(path.join(outDir, 'mf-manifest.json'))) throw new Error(`Re.Pack produced no mf-manifest.json in ${outDir}`);

      // Source maps stay on your machine (upload them to Datadog for symbolication).
      copyDir(outDir, path.join(root, 'build', 'sourcemaps', app, version, platform), name => name.endsWith('.map'));
      if (opts.dryRun) {
        console.log(`  ✓ built ${outDir} (dry run, not published)`);
        continue;
      }
      const dest = path.join(opts.otaDir, 'bundles', app, version, platform);
      fs.rmSync(dest, {recursive: true, force: true});
      sizeBytes[platform] = copyDir(outDir, dest, name => !name.endsWith('.map') && !name.endsWith('mf-stats.json'));
      console.log(`  ✓ published ${path.relative(root, dest)} (${(sizeBytes[platform] / 1024).toFixed(0)} KB${signed ? ', signed' : ', UNSIGNED'})`);
    }

    if (!opts.dryRun) {
      releaseDoc.releases = releaseDoc.releases.filter(r => !(r.app === app && r.version === version));
      releaseDoc.releases.push({
        app,
        version,
        platforms: opts.platforms,
        minHostVersion: pkg.threed?.minHostVersion ?? '1.0.0',
        rollout: opts.rollout,
        createdAt: new Date().toISOString(),
        notes: opts.notes,
        sizeBytes,
      });
    }
  }

  if (!opts.dryRun) {
    fs.mkdirSync(opts.otaDir, {recursive: true});
    fs.writeFileSync(releasesFile, JSON.stringify(releaseDoc, null, 2) + '\n');
    console.log(`\n✅ ${releasesFile} updated. Phones pick it up on next launch (or Profile → Check for updates).`);
  }
}

try {
  main();
} catch (e) {
  console.error(`\n✖ ${e.message}`);
  process.exit(1);
}
