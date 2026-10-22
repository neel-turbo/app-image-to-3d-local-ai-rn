import {createAction} from '@reduxjs/toolkit';

export const STORAGE_KEY = 'threed/state/v1';

/** Shape persisted to AsyncStorage (a subset of RootState). */
export interface PersistedState {
  user?: {name?: string; deviceId?: string; analyticsConsent?: boolean; createdAt?: string | null};
  connection?: {gatewayUrl?: string | null; token?: string | null; gatewayName?: string | null};
  ota?: {apps?: Record<string, {version: string | null; entry: string | null}>; badVersions?: Record<string, string[]>};
}

export const stateHydrated = createAction<PersistedState>('app/stateHydrated');
