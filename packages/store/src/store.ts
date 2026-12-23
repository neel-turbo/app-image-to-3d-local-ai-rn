import {configureStore, type Middleware, type Store, type ThunkDispatch, type UnknownAction} from '@reduxjs/toolkit';
import {createPersistenceMiddleware} from './persistence';
import type {AppServices, KeyValueStorage, SecretStore} from './ports';
import {rootReducer, type RootState} from './rootReducer';

export interface CreateStoreOptions {
  services: AppServices;
  storage?: KeyValueStorage;
  /** The phone's vault for the pairing token; without it the token goes into `storage`. */
  secrets?: SecretStore | null;
  preloadedState?: Partial<RootState>;
  /** e.g. the analytics middleware from @threed/analytics */
  middleware?: Middleware[];
  persistDebounceMs?: number;
}

export type AppDispatch = ThunkDispatch<RootState, AppServices, UnknownAction>;

export function createAppStore({services, storage, secrets, preloadedState, middleware = [], persistDebounceMs}: CreateStoreOptions): AppStore {
  const store = configureStore({
    reducer: rootReducer,
    preloadedState: preloadedState as RootState | undefined,
    middleware: getDefault => {
      const base = getDefault({
        thunk: {extraArgument: services},
        // `ota/load` resolves with the federated module (a component) — not state, never persisted.
        serializableCheck: {ignoredActions: ['ota/load/fulfilled']},
      });
      const persistence: Middleware[] = storage ? [createPersistenceMiddleware(storage, persistDebounceMs, secrets)] : [];
      return base.prepend(...persistence).concat(...middleware);
    },
  });
  return store as unknown as AppStore;
}

/** The store type everyone sees: thunk-aware dispatch with our services as `extra`. */
export type AppStore = Omit<Store<RootState>, 'dispatch'> & {dispatch: AppDispatch};
