import {createSelector, createSlice, type PayloadAction} from '@reduxjs/toolkit';
import type {HealthResponse} from '@threed/contracts';
import {stateHydrated} from '../hydration';
import type {DiscoveredGateway} from '../ports';

export type ConnectionStatus = 'unknown' | 'checking' | 'online' | 'offline';

export interface ConnectionState {
  gatewayUrl: string | null;
  token: string | null;
  gatewayName: string | null;
  status: ConnectionStatus;
  health: HealthResponse | null;
  lastCheckedAt: string | null;
  error: string | null;
  discovered: DiscoveredGateway[];
}

export const initialConnectionState: ConnectionState = {
  gatewayUrl: null,
  token: null,
  gatewayName: null,
  status: 'unknown',
  health: null,
  lastCheckedAt: null,
  error: null,
  discovered: [],
};

/** "192.168.1.20:8787/" -> "http://192.168.1.20:8787" ; returns null when unusable. */
export function normalizeGatewayUrl(input: string): string | null {
  const trimmed = input.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  const match = /^(https?):\/\/([A-Za-z0-9.-]+|\[[0-9a-fA-F:]+\])(?::(\d{1,5}))?$/i.exec(withScheme);
  if (!match) return null;
  const port = match[3] ? Number(match[3]) : null;
  if (port !== null && (port < 1 || port > 65535)) return null;
  return `${match[1]!.toLowerCase()}://${match[2]}${port ? `:${port}` : ''}`;
}

export const connectionSlice = createSlice({
  name: 'connection',
  initialState: initialConnectionState,
  reducers: {
    gatewaysDiscovered(state, action: PayloadAction<DiscoveredGateway[]>) {
      state.discovered = action.payload;
    },
    gatewayUrlSet(state, action: PayloadAction<string>) {
      const url = normalizeGatewayUrl(action.payload);
      if (!url) {
        state.error = 'That address does not look like host:port (e.g. 192.168.1.20:8787).';
        return;
      }
      if (url !== state.gatewayUrl) {
        // A different Mac needs its own pairing.
        state.token = null;
        state.gatewayName = null;
        state.health = null;
        state.status = 'unknown';
      }
      state.gatewayUrl = url;
      state.error = null;
    },
    healthChecking(state) {
      state.status = 'checking';
    },
    healthSucceeded(state, action: PayloadAction<{health: HealthResponse; at: string}>) {
      state.status = 'online';
      state.health = action.payload.health;
      state.gatewayName = action.payload.health.name;
      state.lastCheckedAt = action.payload.at;
      state.error = null;
    },
    healthFailed(state, action: PayloadAction<{error: string; at: string}>) {
      state.status = 'offline';
      state.error = action.payload.error;
      state.lastCheckedAt = action.payload.at;
    },
    paired(state, action: PayloadAction<{token: string; gatewayName: string}>) {
      state.token = action.payload.token;
      state.gatewayName = action.payload.gatewayName;
      state.error = null;
    },
    unpaired(state) {
      state.token = null;
    },
    pairingFailed(state, action: PayloadAction<string>) {
      state.error = action.payload;
    },
  },
  extraReducers: builder => {
    builder.addCase(stateHydrated, (state, {payload}) => {
      if (payload.connection) Object.assign(state, payload.connection);
    });
  },
  selectors: {
    selectIsPaired: state => !!state.gatewayUrl && !!state.token,
    selectConnectionStatus: state => state.status,
  },
});

export const {gatewaysDiscovered, gatewayUrlSet, healthChecking, healthSucceeded, healthFailed, paired, unpaired, pairingFailed} =
  connectionSlice.actions;
export const {selectIsPaired, selectConnectionStatus} = connectionSlice.selectors;

/** Memoised so components using it don't re-render on unrelated state changes. */
export const selectGatewayTarget = createSelector(
  [(s: {connection: ConnectionState}) => s.connection.gatewayUrl, (s: {connection: ConnectionState}) => s.connection.token],
  (baseUrl, token) => (baseUrl ? {baseUrl, token} : null),
);
