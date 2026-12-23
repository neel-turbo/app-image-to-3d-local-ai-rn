import {createAppAsyncThunk} from '../hooks';
import {
  gatewaysDiscovered,
  gatewayUrlSet,
  healthChecking,
  healthFailed,
  healthSucceeded,
  paired,
  pairingFailed,
  selectGatewayTarget,
  unpaired,
} from '../slices/connection';
import type {GatewayTarget} from '../ports';
import {PAIRING_CODE_LENGTH} from '@threed/contracts';

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));
const nowIso = (now?: () => number) => new Date(now ? now() : Date.now()).toISOString();

/** Removed on the Mac (`pnpm devices remove`)? Then say so, instead of failing on every tap. */
const checkStillPaired = createAppAsyncThunk('connection/checkStillPaired', async (target: GatewayTarget, {getState, dispatch, extra}) => {
  const known = await extra.gateway.checkPairing(target).catch(() => true); // unreachable now: nothing to conclude
  if (known || getState().connection.token !== target.token) return;
  dispatch(unpaired());
  dispatch(pairingFailed('This phone was removed on your Mac. Pair again with the code in the gateway terminal.'));
});

/** Pings /health; never rejects (offline is a normal state on a phone). */
export const checkGateway = createAppAsyncThunk('connection/check', async (_: void, {getState, dispatch, extra}) => {
  const {gatewayUrl, token} = getState().connection;
  if (!gatewayUrl) return false;
  dispatch(healthChecking());
  try {
    const health = await extra.gateway.health({baseUrl: gatewayUrl, token});
    dispatch(healthSucceeded({health, at: nowIso(extra.now)}));
    if (token) await dispatch(checkStillPaired({baseUrl: gatewayUrl, token}));
    return true;
  } catch (e) {
    dispatch(healthFailed({error: errorMessage(e), at: nowIso(extra.now)}));
    return false;
  }
});

/** mDNS discovery; auto-selects the gateway when exactly one Mac answers and none is configured. */
export const discoverGateways = createAppAsyncThunk(
  'connection/discover',
  async (timeoutMs: number | undefined, {getState, dispatch, extra}) => {
    if (!extra.discovery) return [];
    const found = await extra.discovery.discover(timeoutMs ?? 2500).catch(() => []);
    dispatch(gatewaysDiscovered(found));
    if (!getState().connection.gatewayUrl && found.length === 1) {
      dispatch(gatewayUrlSet(found[0]!.url));
    }
    return found;
  },
);

export const pairWithGateway = createAppAsyncThunk(
  'connection/pair',
  async ({code, deviceName}: {code: string; deviceName: string}, {getState, dispatch, extra, rejectWithValue}) => {
    const {gatewayUrl} = getState().connection;
    const cleaned = code.replace(/\D/g, '');
    if (!gatewayUrl) {
      dispatch(pairingFailed('Choose your Mac first.'));
      return rejectWithValue('no-gateway');
    }
    if (cleaned.length !== PAIRING_CODE_LENGTH) {
      dispatch(pairingFailed(`Enter the ${PAIRING_CODE_LENGTH}-digit code shown in the gateway terminal.`));
      return rejectWithValue('bad-code');
    }
    try {
      const result = await extra.gateway.pair(
        {baseUrl: gatewayUrl, token: null},
        cleaned,
        deviceName,
        getState().user.deviceId,
      );
      dispatch(paired(result));
      extra.analytics.track('gateway_paired');
      return result.gatewayName;
    } catch (e) {
      dispatch(pairingFailed(errorMessage(e)));
      return rejectWithValue(errorMessage(e));
    }
  },
);

export const forgetGateway = createAppAsyncThunk('connection/forget', async (_: void, {getState, dispatch, extra}) => {
  const target = selectGatewayTarget(getState());
  dispatch(unpaired());
  extra.analytics.track('gateway_unpaired');
  if (!target?.token) return;
  // Forgetting the token here is not enough: whoever copied it could keep using it.
  try {
    await extra.gateway.unpair(target);
  } catch (e) {
    if ((e as {status?: number | null}).status === 401) return; // the Mac had already removed it
    dispatch(pairingFailed("Unpaired on this phone, but your Mac didn't answer. To remove it there too, run “pnpm devices” on the Mac."));
  }
});
