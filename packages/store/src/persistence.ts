import {createListenerMiddleware, isAnyOf} from '@reduxjs/toolkit';
import {STORAGE_KEY, type PersistedState} from './hydration';
import type {KeyValueStorage, SecretStore} from './ports';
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

/**
 * Reads persisted state; corrupt or missing data yields `{}` (never throws).
 * The pairing token comes from the phone's vault (`secrets`). A token still in
 * plain storage (saved by an app before 1.2) works too and moves on the next save.
 */
export async function loadPersistedState(storage: KeyValueStorage, secrets?: SecretStore | null): Promise<PersistedState> {
  let state: PersistedState = {};
  try {
    const parsed = JSON.parse((await storage.getItem(STORAGE_KEY)) ?? '{}') as unknown;
    if (parsed && typeof parsed === 'object') state = parsed as PersistedState;
  } catch {
    return {};
  }
  const {connection} = state;
  if (!secrets || !connection?.gatewayUrl) return state;
  const saved = await secrets.get().catch(() => null);
  // Only for the same Mac: the iOS Keychain outlives a deleted app.
  if (saved?.owner !== connection.gatewayUrl) return state;
  return {...state, connection: {...connection, token: saved.secret}};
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
export function createPersistenceMiddleware(storage: KeyValueStorage, debounceMs = 250, secrets?: SecretStore | null) {
  let vaultHas: string | null = null; // what this run already saved, to skip needless vault writes
  let forget = false;

  /** Moves the token to the vault. False: the vault can't be used, so the token stays in the app's private storage. */
  const saveToken = async (owner: string | null, token: string | null): Promise<boolean> => {
    if (!secrets) return false;
    try {
      if (owner && token) {
        if (vaultHas !== `${owner} ${token}`) await secrets.set(owner, token);
        vaultHas = `${owner} ${token}`;
      } else if (forget) {
        await secrets.clear();
        vaultHas = null;
      }
      forget = false;
      return true;
    } catch {
      return false;
    }
  };

  const listener = createListenerMiddleware();
  const startListening = listener.startListening.withTypes<RootState>();
  startListening({
    matcher: persistTriggers,
    effect: async (action, api) => {
      // Noted before the debounce, so a quick second action can't swallow an unpair.
      if (unpaired.match(action) || gatewayUrlSet.match(action)) forget = true;
      api.cancelActiveListeners();
      await api.delay(debounceMs);
      const snapshot = selectPersisted(api.getState());
      const {connection} = snapshot;
      if (connection && (await saveToken(connection.gatewayUrl ?? null, connection.token ?? null))) connection.token = null;
      await storage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    },
  });
  return listener.middleware;
}

