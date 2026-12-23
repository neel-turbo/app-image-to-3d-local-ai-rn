/* eslint-env jest */
/**
 * Shared test helpers (aliased as `@test/utils`): fake adapters for every port,
 * a store factory and a render helper with the same providers as the shell.
 */
import React from 'react';
import {NavigationContainer} from '@react-navigation/native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {Provider} from 'react-redux';
import {render} from '@testing-library/react-native';
import type {GatewayEvent, HealthResponse, JobStatus, ModelSummary} from '@threed/contracts';
import {AnalyticsContextProvider} from '@threed/analytics';
import {createFakeMath} from '@threed/native-math';
import {createFakeSegmenter} from '@threed/native-vision';
import {createAppStore, type AnalyticsPort, type AppServices, type AppStore, type GatewayPort, type KeyValueStorage, type RootState, type SecretStore, type SharePort} from '@threed/store';
import {ThemeProvider} from '@threed/theme';

export const HEALTH: HealthResponse = {
  ok: true,
  name: 'Test Mac',
  version: '1.0.0',
  time: '2026-10-14T10:00:00.000Z',
  services: {ollama: 'up', comfyui: 'up', objectCapture: 'up'},
  ollamaModel: 'qwen3.5:4b',
  busy: false,
};

export const sampleModel = (over: Partial<ModelSummary> = {}): ModelSummary => ({
  id: 'm1',
  title: 'Ceramic mug',
  kind: 'photogrammetry',
  createdAt: '2026-10-13T09:00:00.000Z',
  sourcePhotos: 36,
  tags: ['mug'],
  files: {glb: {sizeBytes: 2_400_000, sha256: 'a'.repeat(64)}, thumbnail: {sizeBytes: 20_000, sha256: 'b'.repeat(64)}},
  ...over,
});

export const sampleJob = (over: Partial<JobStatus> = {}): JobStatus => ({
  jobId: 'job-1',
  captureId: 'cap-1',
  kind: 'photogrammetry',
  state: 'queued',
  progress: 0,
  stage: 'Queued',
  createdAt: '2026-10-14T10:00:00.000Z',
  updatedAt: '2026-10-14T10:00:00.000Z',
  ...over,
});

export type FakeGateway = jest.Mocked<GatewayPort> & {emit(event: GatewayEvent): void; models: ModelSummary[]};

export function createFakeGateway(): FakeGateway {
  const listeners = new Set<(e: GatewayEvent) => void>();
  const models: ModelSummary[] = [sampleModel()];
  const gw = {
    models,
    health: jest.fn(async () => HEALTH),
    pair: jest.fn(async (_t, code: string) => {
      if (code !== '123456') throw new Error('Invalid pairing code');
      return {token: 'tok-1', gatewayName: 'Test Mac'};
    }),
    createCapture: jest.fn(async () => ({captureId: 'cap-1'})),
    uploadPhoto: jest.fn(async (_t, _c, photo: {index: number}) => ({photoId: `p${photo.index}`, duplicate: false, count: photo.index + 1})),
    startBuild: jest.fn(async () => sampleJob()),
    getJob: jest.fn(async () => sampleJob({state: 'running', progress: 0.5, stage: 'Meshing'})),
    subscribe: jest.fn((_t, cb: (e: GatewayEvent) => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    }),
    listModels: jest.fn(async () => [...models]),
    deleteModel: jest.fn(async (_t, id: string) => {
      const i = models.findIndex(m => m.id === id);
      if (i >= 0) models.splice(i, 1);
    }),
    describePhoto: jest.fn(async () => ({
      objectName: 'Ceramic mug',
      tags: ['mug', 'ceramic'],
      tips: ['Shoot from above too', 'Avoid the glossy glare'],
      photogrammetryFriendly: true,
      reason: 'Matte texture',
      model: 'qwen3.5:4b',
    })),
    createShareLink: jest.fn(async (t, id: string) => ({url: `${t.baseUrl}/s/share-${id}`, expiresAt: '2026-10-15T10:00:00.000Z'})),
    revokeShareLinks: jest.fn(async () => undefined),
    checkPairing: jest.fn(async () => true),
    unpair: jest.fn(async () => undefined),
    fileSource: jest.fn((t, id: string, kind: string) => ({uri: `${t.baseUrl}/api/v1/models/${id}/files/${kind}`, headers: {authorization: `Bearer ${t.token}`}})),
    modelLinks: jest.fn(async (t, id: string) => ({
      viewer: `${t.baseUrl}/viewer/${id}?ticket=ticket-${id}`,
      file: (kind: string) => `${t.baseUrl}/api/v1/models/${id}/files/${kind}?ticket=ticket-${id}`,
    })),
    emit: (event: GatewayEvent) => listeners.forEach(l => l(event)),
  };
  return gw as unknown as FakeGateway;
}

export type FakeShare = jest.Mocked<SharePort>;

/** The phone's share sheet: every call "shares" successfully unless a test says otherwise. */
export function createFakeShare(canShareFiles = true): FakeShare {
  return {
    canShareFiles,
    shareFile: jest.fn(async () => 'shared' as const),
    shareImage: jest.fn(async () => 'shared' as const),
    shareLink: jest.fn(async () => 'shared' as const),
  } as unknown as FakeShare;
}

export type SpyAnalytics = jest.Mocked<AnalyticsPort>;

export function createSpyAnalytics(): SpyAnalytics {
  return {track: jest.fn(), screen: jest.fn(), error: jest.fn(), identify: jest.fn(), setConsent: jest.fn()};
}

export function createMemoryStorage(initial: Record<string, string> = {}): KeyValueStorage & {data: Map<string, string>} {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: jest.fn(async (k: string) => data.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => void data.set(k, v)),
    removeItem: jest.fn(async (k: string) => void data.delete(k)),
  };
}

let idCounter = 0;
export function createTestServices(overrides: Partial<AppServices> = {}): AppServices & {gateway: FakeGateway; analytics: SpyAnalytics; share: FakeShare} {
  return {
    math: createFakeMath(),
    segmenter: createFakeSegmenter(),
    share: createFakeShare(),
    gateway: createFakeGateway(),
    analytics: createSpyAnalytics(),
    discovery: {discover: jest.fn(async () => [])},
    now: () => Date.parse('2026-10-14T10:00:00.000Z'),
    randomId: () => `id-${++idCounter}`,
    ...overrides,
  } as AppServices & {gateway: FakeGateway; analytics: SpyAnalytics; share: FakeShare};
}

export const PAIRED_CONNECTION: Partial<RootState['connection']> = {
  gatewayUrl: 'http://192.168.1.20:8787',
  token: 'tok-1',
  gatewayName: 'Test Mac',
  status: 'online',
};

type Saved = {owner: string; secret: string} | null;
/** The phone's vault; `value` is what it holds. */
export function createMemorySecrets(initial: Saved = null): jest.Mocked<SecretStore> & {value: Saved} {
  const vault: jest.Mocked<SecretStore> & {value: Saved} = {
    value: initial,
    get: jest.fn(async (): Promise<Saved> => vault.value),
    set: jest.fn(async (owner: string, secret: string) => void (vault.value = {owner, secret})),
    clear: jest.fn(async () => void (vault.value = null)),
  };
  return vault;
}

export function createTestStore({
  services = createTestServices(),
  paired = false,
  storage,
  secrets,
}: {services?: AppServices; paired?: boolean; storage?: KeyValueStorage; secrets?: SecretStore} = {}): AppStore {
  const store = createAppStore({services, storage, secrets, persistDebounceMs: 0});
  if (paired) {
    store.dispatch({type: 'connection/gatewayUrlSet', payload: PAIRED_CONNECTION.gatewayUrl});
    store.dispatch({type: 'connection/paired', payload: {token: 'tok-1', gatewayName: 'Test Mac'}});
    store.dispatch({type: 'user/deviceIdAssigned', payload: {deviceId: 'device-1', createdAt: '2026-10-14T10:00:00.000Z'}});
  }
  return store;
}

export interface RenderOptions {
  store?: AppStore;
  services?: AppServices;
  navigation?: boolean;
  wrapper?: React.ComponentType<{children: React.ReactNode}>;
}

export async function renderWithProviders(ui: React.ReactElement, {store, services, navigation = false, wrapper: Extra}: RenderOptions = {}) {
  const svc = services ?? createTestServices();
  const appStore = store ?? createTestStore({services: svc});
  const content = navigation ? <NavigationContainer>{ui}</NavigationContainer> : ui;
  const tree = (
    <Provider store={appStore}>
      <ThemeProvider scheme="dark">
        <AnalyticsContextProvider analytics={svc.analytics}>
          <SafeAreaProvider>{Extra ? <Extra>{content}</Extra> : content}</SafeAreaProvider>
        </AnalyticsContextProvider>
      </ThemeProvider>
    </Provider>
  );
  const rendered = await render(tree);
  return {store: appStore, services: svc, rendered};
}

export const flushPromises = () => new Promise<void>(resolve => setTimeout(() => resolve(), 0));
