import {
  compareSemver,
  MINI_APP_DEV_PORTS,
  MINI_APP_EXPOSED_MODULE,
  MINI_APP_MIN_VERSIONS,
  parseSemver,
  pickEntry,
  ROUTES,
  type MiniAppName,
  type OtaEntry,
  type OtaManifest,
  type OtaManifestApp,
  type OtaPlatform,
} from '@threed/contracts';
import {
  createAppAsyncThunk,
  otaSyncFinished,
  otaSyncStarted,
  remoteFailed,
  remoteLoaded,
  remoteLoading,
  remoteRegistered,
  type RootState,
} from '@threed/store';
import type {FederationRuntime} from './runtime';

export interface OtaControllerOptions {
  runtime: FederationRuntime;
  platform: OtaPlatform;
  /** Version of the native shell binary (e.g. from DeviceInfo / app.json). */
  hostVersion: string;
  apps: readonly MiniAppName[];
  /** In dev, mini apps come from their rspack dev servers instead of the gateway. */
  useDevServers: boolean;
  devHost?: string;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  manifestTimeoutMs?: number;
  /** Oldest mini app versions this shell runs (default: MINI_APP_MIN_VERSIONS). */
  minVersions?: Partial<Record<string, string>>;
}

export type MiniAppModule = {default: React.ComponentType<Record<string, unknown>>};

export interface SyncResult {
  source: 'dev' | 'manifest' | 'cache' | 'none';
  registered: Record<string, string>;
  error?: string;
}

export function devEntry(app: MiniAppName, platform: OtaPlatform, host = 'localhost'): string {
  return `http://${host}:${MINI_APP_DEV_PORTS[app]}/${platform}/mf-manifest.json`;
}

/**
 * Where a version lives on the Mac. Built here from the Mac's address and the
 * version number; the address inside the manifest is ignored, so a manifest can
 * choose between released versions but can't send the app anywhere else.
 */
export function bundleEntry(gatewayUrl: string, app: string, version: string, platform: OtaPlatform): string {
  return `${gatewayUrl}${ROUTES.otaBundles}/${app}/${version}/${platform}/mf-manifest.json`;
}

/**
 * Owns the OTA lifecycle for mini apps:
 *  1. sync()      — fetch the manifest from the Mac gateway, choose a version per
 *                   app (skipping versions that already crashed on this device),
 *                   register it with the Module Federation runtime.
 *  2. load(app)   — loadRemote('<app>/App'); on failure, blacklist the version,
 *                   re-register the next fallback and retry once (auto-rollback).
 */
export function createOtaController(opts: OtaControllerOptions) {
  const fetchImpl = opts.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const loading = new Map<string, Promise<MiniAppModule>>();
  let lastManifest: OtaManifest | null = null;
  /** Mini apps the Mac only has in versions this shell refuses. */
  let outdated: string[] = [];
  const tooOld = (app: string) => `“${app}” on your Mac is too old for this app. Publish the current one there: pnpm release:miniapp ${app}`;
  const minVersions: Partial<Record<string, string>> = opts.minVersions ?? MINI_APP_MIN_VERSIONS;

  /** Old releases keep a valid signature forever, so the shell itself refuses the ones with known problems. */
  const isAllowed = (app: string, version: unknown): version is string =>
    typeof version === 'string' && !version.startsWith('v') && parseSemver(version) !== null && compareSemver(version, minVersions[app] ?? '0.0.0') >= 0;

  const pick = (state: RootState, app: string, offered: OtaManifestApp): OtaEntry | null => {
    const base = state.connection.gatewayUrl;
    const versions = [offered, ...(Array.isArray(offered.fallbacks) ? offered.fallbacks : [])].filter(e => isAllowed(app, e?.version));
    if (!base || !versions.length) return null;
    const [first, ...fallbacks] = versions.map(e => ({version: e.version, entry: bundleEntry(base, app, e.version, opts.platform)}));
    return pickEntry({name: app, ...first!, fallbacks}, state.ota.badVersions[app] ?? []);
  };

  const register = (app: string, version: string, entry: string, dispatch: (a: unknown) => unknown) => {
    opts.runtime.registerRemotes([{name: app, entry}], {force: true});
    dispatch(remoteRegistered({app, version, entry}));
  };

  async function fetchManifest(state: RootState): Promise<OtaManifest> {
    const base = state.connection.gatewayUrl;
    if (!base) throw new Error('No gateway configured');
    const query = `platform=${opts.platform}&host=${encodeURIComponent(opts.hostVersion)}&device=${encodeURIComponent(state.user.deviceId)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.manifestTimeoutMs ?? 3000);
    try {
      const res = await fetchImpl(`${base}${ROUTES.otaManifest}?${query}`, {signal: controller.signal});
      if (!res.ok) throw new Error(`Manifest HTTP ${res.status}`);
      const manifest = (await res.json()) as OtaManifest;
      if (manifest?.schema !== 1 || !manifest.apps || typeof manifest.apps !== 'object') throw new Error('Invalid OTA manifest');
      return manifest;
    } finally {
      clearTimeout(timer);
    }
  }

  let syncInFlight: Promise<void> | null = null;

  const sync = createAppAsyncThunk('ota/sync', async (_: void, api): Promise<SyncResult> => {
    let done: () => void = () => {};
    syncInFlight = new Promise<void>(resolve => (done = resolve));
    try {
      return await runSync(api.getState, api.dispatch);
    } finally {
      done();
      syncInFlight = null;
    }
  });

  async function runSync(getState: () => RootState, dispatch: (a: any) => any): Promise<SyncResult> {
    dispatch(otaSyncStarted());
    const registered: Record<string, string> = {};
    outdated = [];
    const at = () => new Date().toISOString();

    if (opts.useDevServers) {
      for (const app of opts.apps) {
        register(app, 'dev', devEntry(app, opts.platform, opts.devHost), dispatch);
        registered[app] = 'dev';
      }
      dispatch(otaSyncFinished({at: at()}));
      return {source: 'dev', registered};
    }

    try {
      const manifest = await fetchManifest(getState());
      lastManifest = manifest;
      for (const app of opts.apps) {
        const entry = manifest.apps[app];
        if (!entry) continue;
        const chosen = pick(getState(), app, entry);
        if (!chosen) {
          if (!isAllowed(app, entry.version)) outdated.push(app);
          continue;
        }
        register(app, chosen.version, chosen.entry, dispatch);
        registered[app] = chosen.version;
      }
      const error = outdated.length ? outdated.map(tooOld).join('\n') : undefined;
      dispatch(otaSyncFinished({at: at(), error}));
      return error ? {source: 'manifest', registered, error} : {source: 'manifest', registered};
    } catch (e) {
      // Offline launch: reuse the last versions we registered (ScriptManager has
      // the signed bundles cached on disk), unless they are known-bad.
      const message = e instanceof Error ? e.message : String(e);
      const state = getState();
      for (const app of opts.apps) {
        const saved = state.ota.apps[app];
        const bad = state.ota.badVersions[app] ?? [];
        if (saved?.entry && isAllowed(app, saved.version) && !bad.includes(saved.version)) {
          register(app, saved.version, saved.entry, dispatch);
          registered[app] = saved.version;
        }
      }
      dispatch(otaSyncFinished({at: at(), error: message}));
      return {source: Object.keys(registered).length ? 'cache' : 'none', registered, error: message};
    }
  }

  async function loadOnce(app: string): Promise<MiniAppModule> {
    const mod = await opts.runtime.loadRemote<MiniAppModule>(`${app}/${MINI_APP_EXPOSED_MODULE.replace('./', '')}`);
    if (!mod || (typeof mod.default !== 'function' && typeof mod.default !== 'object')) {
      throw new Error(`Mini app "${app}" did not expose a default component`);
    }
    return mod;
  }

  /** Marks a version bad and registers the next fallback; returns false when none is left. */
  const rollback = createAppAsyncThunk(
    'ota/rollback',
    async ({app, error}: {app: string; error: string}, {getState, dispatch}) => {
      const version = getState().ota.apps[app]?.version ?? null;
      dispatch(remoteFailed({app, version, error}));
      loading.delete(app);
      const manifestApp = lastManifest?.apps[app];
      if (!manifestApp || opts.useDevServers) return false;
      const next = pick(getState(), app, manifestApp);
      if (!next) return false;
      register(app, next.version, next.entry, dispatch);
      return true;
    },
  );

  const load = createAppAsyncThunk('ota/load', async (app: string, {dispatch, getState}) => {
    const existing = loading.get(app);
    if (existing) return existing;
    // Opening a tab while the splash's OTA sync is still running: wait for it.
    if (!getState().ota.apps[app]?.entry && syncInFlight) await syncInFlight;
    if (!getState().ota.apps[app]?.entry) {
      throw new Error(outdated.includes(app) ? tooOld(app) : `"${app}" is not available yet — connect to your Mac to download it.`);
    }
    dispatch(remoteLoading({app}));
    const attempt = loadOnce(app)
      .catch(async firstError => {
        const message = firstError instanceof Error ? firstError.message : String(firstError);
        const rolledBack = await dispatch(rollback({app, error: message})).unwrap();
        if (!rolledBack) throw firstError;
        dispatch(remoteLoading({app}));
        return loadOnce(app);
      })
      .then(mod => {
        dispatch(remoteLoaded({app}));
        return mod;
      })
      .catch(error => {
        loading.delete(app);
        throw error;
      });
    loading.set(app, attempt);
    return attempt;
  });

  return {sync, load, rollback, getLastManifest: () => lastManifest, options: opts};
}

export type OtaController = ReturnType<typeof createOtaController>;
