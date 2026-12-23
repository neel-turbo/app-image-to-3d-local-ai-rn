import {MINI_APPS} from '@threed/contracts';
import {
  checkGateway,
  createAppAsyncThunk,
  deviceIdAssigned,
  discoverGateways,
  gatewayUrlSet,
  loadPersistedState,
  stateHydrated,
  type KeyValueStorage,
  type SecretStore,
} from '@threed/store';
import type {OtaController} from '@threed/ota';

export interface BootstrapDeps {
  storage: KeyValueStorage;
  secrets?: SecretStore | null;
  ota: OtaController;
  defaultGatewayUrl?: string | null;
  /** Splash must never hang: whatever isn't done by then continues in background. */
  budgetMs?: number;
}

export type BootPhase = 'restoring' | 'connecting' | 'updating' | 'ready';

export interface BootstrapResult {
  online: boolean;
  otaSource: string;
  miniApps: Record<string, string>;
  timedOut: boolean;
}

const withBudget = <T,>(promise: Promise<T>, ms: number, fallback: T): Promise<{value: T; timedOut: boolean}> =>
  Promise.race([
    promise.then(value => ({value, timedOut: false})),
    new Promise<{value: T; timedOut: boolean}>(resolve => setTimeout(() => resolve({value: fallback, timedOut: true}), ms)),
  ]);

/**
 * Everything the Splash screen waits for:
 *   restore persisted state -> identify device -> find/ping the Mac -> OTA sync.
 */
export const bootstrapApp = createAppAsyncThunk(
  'app/bootstrap',
  async ({deps, onPhase}: {deps: BootstrapDeps; onPhase?: (phase: BootPhase) => void}, {dispatch, getState, extra}) => {
    onPhase?.('restoring');
    dispatch(stateHydrated(await loadPersistedState(deps.storage, deps.secrets)));

    if (!getState().user.deviceId) {
      const now = extra.now ? extra.now() : Date.now();
      dispatch(deviceIdAssigned({deviceId: extra.randomId ? extra.randomId() : String(now), createdAt: new Date(now).toISOString()}));
    }
    const {user} = getState();
    extra.analytics.setConsent(user.analyticsConsent);
    extra.analytics.identify(user.deviceId);

    const work = (async () => {
      onPhase?.('connecting');
      if (!getState().connection.gatewayUrl) {
        if (deps.defaultGatewayUrl) dispatch(gatewayUrlSet(deps.defaultGatewayUrl));
        else await dispatch(discoverGateways(1500));
      }
      const online = await dispatch(checkGateway()).unwrap();
      onPhase?.('updating');
      const ota = await dispatch(deps.ota.sync()).unwrap();
      return {online, otaSource: ota.source, miniApps: ota.registered};
    })();

    const {value, timedOut} = await withBudget(work, deps.budgetMs ?? 4000, {
      online: false,
      otaSource: 'pending',
      miniApps: Object.fromEntries(MINI_APPS.map(a => [a, 'pending'])),
    });
    onPhase?.('ready');
    extra.analytics.track('app_bootstrapped', {online: value.online, ota_source: value.otaSource, timed_out: timedOut});
    return {...value, timedOut} satisfies BootstrapResult;
  },
);
