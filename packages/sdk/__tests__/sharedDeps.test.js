const fs = require('fs');
const path = require('path');
const {getSharedDependencies, sharedDependencyNames, dependencies} = require('..');

const repoRoot = path.resolve(__dirname, '../../..');
const resolvePkg = name => {
  for (const base of [repoRoot, path.join(repoRoot, 'apps/host')]) {
    const p = path.join(base, 'node_modules', name, 'package.json');
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  }
  return null;
};

/** A package's folder, even when its "exports" hide package.json (e.g. lucide-react-native). */
function packageDir(name) {
  const paths = [path.join(repoRoot, 'apps/host')];
  try {
    return path.dirname(require.resolve(`${name}/package.json`, {paths}));
  } catch {
    let dir = path.dirname(require.resolve(name, {paths}));
    while (!fs.existsSync(path.join(dir, 'package.json')) || JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name !== name) dir = path.dirname(dir);
    return dir;
  }
}

describe('Module Federation shared dependency contract', () => {
  it('host shares eagerly, mini apps lazily, everything as singleton', () => {
    const host = getSharedDependencies({eager: true});
    const mini = getSharedDependencies({eager: false});
    for (const name of sharedDependencyNames) {
      expect(host[name]).toMatchObject({singleton: true, eager: true});
      expect(mini[name]).toMatchObject({singleton: true, eager: false});
      expect(mini[name].requiredVersion).toBe(dependencies[name].version);
    }
  });

  it('declared versions match what is actually installed (no silent drift)', () => {
    for (const name of sharedDependencyNames) {
      const installed = resolvePkg(name);
      expect({name, version: installed && installed.version}).toEqual({name, version: dependencies[name].version});
    }
  });

  it('shares every native dependency of the shell binary', () => {
    const hostPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'apps/host/package.json'), 'utf8'));
    const nativeDeps = Object.keys(hostPkg.dependencies).filter(name => {
      if (name.startsWith('@threed/') || name === '@module-federation/enhanced' || name === 'react-native-bootsplash') return false;
      const dir = packageDir(name);
      return fs.existsSync(path.join(dir, 'android')) || fs.existsSync(path.join(dir, 'ios'));
    });
    for (const dep of nativeDeps) expect(sharedDependencyNames).toContain(dep);
  });
});
