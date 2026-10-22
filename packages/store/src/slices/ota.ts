import {createSlice, type PayloadAction} from '@reduxjs/toolkit';
import {stateHydrated} from '../hydration';

export type RemoteStatus = 'unknown' | 'ready' | 'loading' | 'loaded' | 'failed';

export interface OtaAppState {
  /** Version registered with Module Federation for this launch. */
  version: string | null;
  entry: string | null;
  status: RemoteStatus;
  /** Newer version the manifest offered after this app's remote was already loaded. */
  pendingVersion: string | null;
  error: string | null;
}

export interface OtaState {
  apps: Record<string, OtaAppState>;
  /** Versions that failed to load/render on THIS device; never retried. */
  badVersions: Record<string, string[]>;
  syncing: boolean;
  lastSyncAt: string | null;
  lastSyncError: string | null;
}

export const initialOtaState: OtaState = {apps: {}, badVersions: {}, syncing: false, lastSyncAt: null, lastSyncError: null};

const EMPTY_LIST: string[] = [];

const emptyApp = (): OtaAppState => ({version: null, entry: null, status: 'unknown', pendingVersion: null, error: null});

export const otaSlice = createSlice({
  name: 'ota',
  initialState: initialOtaState,
  reducers: {
    otaSyncStarted(state) {
      state.syncing = true;
    },
    otaSyncFinished(state, action: PayloadAction<{at: string; error?: string | null}>) {
      state.syncing = false;
      state.lastSyncAt = action.payload.at;
      state.lastSyncError = action.payload.error ?? null;
    },
    remoteRegistered(state, action: PayloadAction<{app: string; version: string; entry: string}>) {
      const {app, version, entry} = action.payload;
      const current = state.apps[app] ?? emptyApp();
      if (current.status === 'loaded' && current.version !== version) {
        // Code already executing can't be swapped: apply on next launch.
        current.pendingVersion = version;
      } else {
        current.version = version;
        current.entry = entry;
        current.status = 'ready';
        current.pendingVersion = null;
        current.error = null;
      }
      state.apps[app] = current;
    },
    remoteLoading(state, action: PayloadAction<{app: string}>) {
      const current = state.apps[action.payload.app] ?? emptyApp();
      current.status = 'loading';
      state.apps[action.payload.app] = current;
    },
    remoteLoaded(state, action: PayloadAction<{app: string}>) {
      const current = state.apps[action.payload.app] ?? emptyApp();
      current.status = 'loaded';
      current.error = null;
      state.apps[action.payload.app] = current;
    },
    remoteFailed(state, action: PayloadAction<{app: string; version: string | null; error: string}>) {
      const {app, version, error} = action.payload;
      const current = state.apps[app] ?? emptyApp();
      current.status = 'failed';
      current.error = error;
      state.apps[app] = current;
      if (version) {
        const bad = state.badVersions[app] ?? [];
        if (!bad.includes(version)) bad.push(version);
        state.badVersions[app] = bad;
      }
    },
    badVersionsCleared(state, action: PayloadAction<{app?: string}>) {
      if (action.payload.app) delete state.badVersions[action.payload.app];
      else state.badVersions = {};
    },
  },
  extraReducers: builder => {
    builder.addCase(stateHydrated, (state, {payload}) => {
      if (payload.ota?.badVersions) state.badVersions = payload.ota.badVersions;
      if (payload.ota?.apps) {
        for (const [app, saved] of Object.entries(payload.ota.apps)) {
          state.apps[app] = {...emptyApp(), version: saved.version, entry: saved.entry};
        }
      }
    });
  },
  selectors: {
    selectOtaApp: (state, app: string): OtaAppState | undefined => state.apps[app],
    selectBadVersions: (state, app: string): string[] => state.badVersions[app] ?? EMPTY_LIST,
    selectRestartRequired: state => Object.values(state.apps).some(a => !!a.pendingVersion),
  },
});

export const {otaSyncStarted, otaSyncFinished, remoteRegistered, remoteLoading, remoteLoaded, remoteFailed, badVersionsCleared} =
  otaSlice.actions;
export const {selectOtaApp, selectBadVersions, selectRestartRequired} = otaSlice.selectors;
