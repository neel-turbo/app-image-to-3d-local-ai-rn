import {createListenerMiddleware, isAnyOf} from '@reduxjs/toolkit';
import {STORAGE_KEY, type PersistedState} from './hydration';
import type {KeyValueStorage} from './ports';
import type {RootState} from './rootReducer';
import {consentChanged, deviceIdAssigned, nameChanged} from './slices/user';
import {gatewayUrlSet, paired, unpaired, healthSucceeded} from './slices/connection';
import {remoteFailed, remoteRegistered, badVersionsCleared} from './slices/ota';

export function selectPersisted(state: RootState): PersistedState {
  return {
    user: {
      name: state.user.name,
      deviceId: state.user.deviceId,
      analyticsConsent: state.user.analyticsConsent,
      createdAt: state.user.createdAt,
    },
    connection: {
      gatewayUrl: state.connection.gatewayUrl,
      token: state.connection.token,
      gatewayName: state.connection.gatewayName,
    },
    ota: {
      apps: Object.fromEntries(
        Object.entries(state.ota.apps).map(([app, a]) => [app, {version: a.version, entry: a.entry}]),
      ),
      badVersions: state.ota.badVersions,
    },
  };
}

/** Reads persisted state; corrupt or missing data yields `{}` (never throws). */
export async function loadPersistedState(storage: KeyValueStorage): Promise<PersistedState> {
  try {
    const raw = await storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as PersistedState) : {};
  } catch {
    return {};
  }
}

const persistTriggers = isAnyOf(
  nameChanged,
  consentChanged,
  deviceIdAssigned,
  gatewayUrlSet,
  paired,
  unpaired,
  healthSucceeded,
  remoteRegistered,
  remoteFailed,
  badVersionsCleared,
);

/**
 * Listener middleware that writes the persisted subset after relevant actions,
 * debounced so a burst (e.g. typing a name) results in one write.
 */
export function createPersistenceMiddleware(storage: KeyValueStorage, debounceMs = 250) {
  const listener = createListenerMiddleware();
  const startListening = listener.startListening.withTypes<RootState>();
  startListening({
    matcher: persistTriggers,
    effect: async (_action, api) => {
      api.cancelActiveListeners();
      await api.delay(debounceMs);
      const snapshot = selectPersisted(api.getState());
      await storage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    },
  });
  return listener.middleware;
}

