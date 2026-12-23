import type {OtaManifest} from '@threed/contracts';
import {stateHydrated} from '@threed/store';
import {createTestStore} from '@test/utils';
import {bundleEntry, createOtaController, devEntry, type FederationRuntime} from '..';

const MAC = 'http://192.168.1.20:8787'; // the paired gateway in createTestStore

const manifest: OtaManifest = {
  schema: 1,
  generatedAt: '2026-10-14T10:00:00Z',
  platform: 'ios',
  hostVersion: '1.0.0',
  apps: {
    profile: {
      name: 'profile',
      version: '1.2.0',
      entry: 'http://mac:8787/ota/bundles/profile/1.2.0/ios/mf-manifest.json',
      fallbacks: [{version: '1.1.0', entry: 'http://mac:8787/ota/bundles/profile/1.1.0/ios/mf-manifest.json'}],
    },
    gallery: {name: 'gallery', version: '1.2.0', entry: 'http://mac:8787/ota/bundles/gallery/1.2.0/ios/mf-manifest.json', fallbacks: []},
  },
};

const okFetch = (body: unknown = manifest) => jest.fn(async () => ({ok: true, status: 200, json: async () => body}) as Response);
const Component = () => null;

function setup({fetch = okFetch(), runtime, useDevServers = false}: {fetch?: jest.Mock; runtime?: Partial<FederationRuntime>; useDevServers?: boolean} = {}) {
  const rt: jest.Mocked<FederationRuntime> = {
    registerRemotes: jest.fn(),
    loadRemote: jest.fn(async () => ({default: Component})) as never,
    ...(runtime as object),
  } as jest.Mocked<FederationRuntime>;
  const ota = createOtaController({runtime: rt, platform: 'ios', hostVersion: '1.0.0', apps: ['profile', 'gallery'], useDevServers, fetch});
  const store = createTestStore({paired: true});
  return {ota, store, rt, fetch};
}

describe('OTA sync', () => {
  it('uses rspack dev servers in development', async () => {
    const {ota, store, rt, fetch} = setup({useDevServers: true});
    const result = await store.dispatch(ota.sync()).unwrap();
    expect(result.source).toBe('dev');
    expect(fetch).not.toHaveBeenCalled();
    expect(rt.registerRemotes).toHaveBeenCalledWith([{name: 'profile', entry: devEntry('profile', 'ios')}], {force: true});
    expect(devEntry('gallery', 'android', '10.0.2.2')).toBe('http://10.0.2.2:9002/android/mf-manifest.json');
  });

  it('fetches the manifest with platform, shell version and device id', async () => {
    const {ota, store, rt, fetch} = setup();
    const result = await store.dispatch(ota.sync()).unwrap();
    expect(fetch.mock.calls[0]![0]).toBe('http://192.168.1.20:8787/ota/v1/manifest?platform=ios&host=1.0.0&device=device-1');
    expect(result).toEqual({source: 'manifest', registered: {profile: '1.2.0', gallery: '1.2.0'}});
    expect(rt.registerRemotes).toHaveBeenCalledWith([{name: 'profile', entry: `${MAC}/ota/bundles/profile/1.2.0/ios/mf-manifest.json`}], {force: true});
    expect(store.getState().ota.apps.profile).toMatchObject({version: '1.2.0', status: 'ready'});
    expect(store.getState().ota.lastSyncError).toBeNull();
  });

  it('skips versions that already failed on this device', async () => {
    const {ota, store} = setup();
    store.dispatch(stateHydrated({ota: {badVersions: {profile: ['1.2.0']}}}));
    const result = await store.dispatch(ota.sync()).unwrap();
    expect(result.registered.profile).toBe('1.1.0');
  });

  it('falls back to the cached versions when the Mac is unreachable', async () => {
    const fetch = jest.fn(async () => Promise.reject(new Error('Network request failed')));
    const {ota, store, rt} = setup({fetch});
    store.dispatch(stateHydrated({ota: {apps: {profile: {version: '1.1.0', entry: 'cached-entry'}}}}));
    const result = await store.dispatch(ota.sync()).unwrap();
    expect(result).toMatchObject({source: 'cache', registered: {profile: '1.1.0'}, error: 'Network request failed'});
    expect(rt.registerRemotes).toHaveBeenCalledWith([{name: 'profile', entry: 'cached-entry'}], {force: true});
    expect(store.getState().ota.lastSyncError).toBe('Network request failed');
  });

  it('a manifest cannot send the app to another address', async () => {
    const hostile = {...manifest, apps: {profile: {name: 'profile', version: '9.0.0', entry: 'http://evil.example/mf-manifest.json', fallbacks: [{version: '1.1.0', entry: 'file:///sdcard/x'}]}}};
    const {ota, store, rt} = setup({fetch: okFetch(hostile)});
    await store.dispatch(ota.sync());
    expect(rt.registerRemotes.mock.calls.map(c => c[0][0]!.entry)).toEqual([`${MAC}/ota/bundles/profile/9.0.0/ios/mf-manifest.json`]);
  });

  it.each([['../../x'], ['1.0.0/../../evil'], ['v1.3.0'], [''], [undefined], [{}]])('refuses the version %p', async version => {
    const {ota, store, rt} = setup({fetch: okFetch({...manifest, apps: {profile: {name: 'profile', version, entry: 'x', fallbacks: []}}})});
    await store.dispatch(ota.sync());
    expect(rt.registerRemotes).not.toHaveBeenCalled();
  });

  it('refuses signed but outdated releases, as fallback and offline too, and says what to do', async () => {
    const old = {name: 'gallery', version: '1.1.0', entry: 'x', fallbacks: [{version: '1.0.0', entry: 'x'}]};
    const {ota, store, rt} = setup({fetch: okFetch({...manifest, apps: {...manifest.apps, gallery: old}})});
    const result = await store.dispatch(ota.sync()).unwrap();
    expect(result.registered).toEqual({profile: '1.2.0'});
    expect(rt.registerRemotes).toHaveBeenCalledTimes(1);
    await expect(store.dispatch(ota.load('gallery')).unwrap()).rejects.toMatchObject({message: expect.stringContaining('pnpm release:miniapp gallery')});

    const offline = setup({fetch: jest.fn(async () => Promise.reject(new Error('offline')))});
    offline.store.dispatch(stateHydrated({ota: {apps: {gallery: {version: '1.1.0', entry: 'cached'}}}}));
    expect((await offline.store.dispatch(offline.ota.sync()).unwrap()).registered).toEqual({});

    // The newest version fails on this phone: an outdated fallback is still not an option.
    const rolled = setup({fetch: okFetch({...manifest, apps: {gallery: {...manifest.apps.gallery!, fallbacks: [{version: '1.1.0', entry: 'x'}]}}}), runtime: {loadRemote: jest.fn().mockRejectedValue(new Error('crash'))}});
    await rolled.store.dispatch(rolled.ota.sync());
    await expect(rolled.store.dispatch(rolled.ota.load('gallery')).unwrap()).rejects.toMatchObject({message: 'crash'});
    expect(rolled.rt.registerRemotes).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed manifests', async () => {
    const {ota, store} = setup({fetch: okFetch({schema: 2})});
    const result = await store.dispatch(ota.sync()).unwrap();
    expect(result).toMatchObject({source: 'none', error: 'Invalid OTA manifest'});
  });
});

describe('OTA load + automatic rollback', () => {
  it('loads the exposed App module once and caches the promise', async () => {
    const {ota, store, rt} = setup();
    await store.dispatch(ota.sync());
    const [a, b] = await Promise.all([store.dispatch(ota.load('profile')).unwrap(), store.dispatch(ota.load('profile')).unwrap()]);
    expect(a.default).toBe(Component);
    expect(b).toBe(a);
    expect(rt.loadRemote).toHaveBeenCalledTimes(1);
    expect(rt.loadRemote).toHaveBeenCalledWith('profile/App');
    expect(store.getState().ota.apps.profile!.status).toBe('loaded');
  });

  it('rolls back to the previous version when the new one fails to load', async () => {
    const loadRemote = jest.fn().mockRejectedValueOnce(new Error('Signature mismatch')).mockResolvedValueOnce({default: Component});
    const {ota, store, rt} = setup({runtime: {loadRemote}});
    await store.dispatch(ota.sync());
    const mod = await store.dispatch(ota.load('profile')).unwrap();
    expect(mod.default).toBe(Component);
    expect(store.getState().ota.badVersions.profile).toEqual(['1.2.0']);
    expect(store.getState().ota.apps.profile).toMatchObject({version: '1.1.0', status: 'loaded'});
    expect(rt.registerRemotes).toHaveBeenLastCalledWith([{name: 'profile', entry: bundleEntry(MAC, 'profile', '1.1.0', 'ios')}], {force: true});
  });

  it('gives up when no fallback is left', async () => {
    const loadRemote = jest.fn().mockRejectedValue(new Error('404'));
    const {ota, store} = setup({runtime: {loadRemote}});
    await store.dispatch(ota.sync());
    await expect(store.dispatch(ota.load('gallery')).unwrap()).rejects.toMatchObject({message: '404'});
    expect(store.getState().ota.apps.gallery!.status).toBe('failed');
  });

  it('rejects modules without a default export', async () => {
    const {ota, store} = setup({runtime: {loadRemote: jest.fn(async () => ({})) as never}});
    await store.dispatch(ota.sync());
    await expect(store.dispatch(ota.load('gallery')).unwrap()).rejects.toMatchObject({message: expect.stringMatching(/default component/)});
  });

  it('waits for an in-flight sync before loading (tab opened during splash)', async () => {
    let release: () => void = () => {};
    const slowFetch = jest.fn(() => new Promise<Response>(resolve => (release = () => resolve({ok: true, status: 200, json: async () => manifest} as Response))));
    const {ota, store} = setup({fetch: slowFetch});
    const syncing = store.dispatch(ota.sync());
    const loading = store.dispatch(ota.load('gallery')).unwrap();
    release();
    await syncing;
    await expect(loading).resolves.toEqual({default: Component});
  });

  it('explains when a mini app has never been downloaded', async () => {
    const {ota, store} = setup();
    await expect(store.dispatch(ota.load('profile')).unwrap()).rejects.toMatchObject({message: expect.stringMatching(/connect to your Mac/)});
  });
});
