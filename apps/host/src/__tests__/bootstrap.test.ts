import {STORAGE_KEY} from '@threed/store';
import {createMemoryStorage, createTestServices, createTestStore} from '@test/utils';
import {bootstrapApp} from '../bootstrap';

const fakeOta = (impl?: () => Promise<any>) => {
  const sync = jest.fn((): any => async (..._args: any[]) => (impl ? impl() : {source: 'manifest', registered: {profile: '1.0.0', gallery: '1.0.0'}}));
  // createAppAsyncThunk-compatible shape: dispatch(ota.sync()).unwrap()
  return {
    sync: () => {
      const thunk = (dispatch: any, getState: any, extra: any) => {
        const p = sync()(dispatch, getState, extra);
        return Object.assign(p, {unwrap: () => p});
      };
      return thunk;
    },
    spy: sync,
  } as any;
};

describe('bootstrapApp (Splash)', () => {
  it('restores state, assigns a device id, finds the Mac and syncs OTA', async () => {
    const services = createTestServices({discovery: {discover: jest.fn(async () => [{name: 'Mac', url: 'http://10.0.0.2:8787'}])}});
    const store = createTestStore({services});
    const storage = createMemoryStorage({[STORAGE_KEY]: JSON.stringify({user: {name: 'Ada', analyticsConsent: true}})});
    const phases: string[] = [];
    const ota = fakeOta();
    const result = await store.dispatch(bootstrapApp({deps: {storage, ota}, onPhase: p => phases.push(p)})).unwrap();

    expect(phases).toEqual(['restoring', 'connecting', 'updating', 'ready']);
    expect(store.getState().user).toMatchObject({name: 'Ada', deviceId: expect.stringMatching(/^id-/)});
    expect(store.getState().connection).toMatchObject({gatewayUrl: 'http://10.0.0.2:8787', status: 'online'});
    expect(result).toEqual({online: true, otaSource: 'manifest', miniApps: {profile: '1.0.0', gallery: '1.0.0'}, timedOut: false});
    expect(services.analytics.identify).toHaveBeenCalledWith(store.getState().user.deviceId);
    expect(services.analytics.track).toHaveBeenCalledWith('app_bootstrapped', {online: true, ota_source: 'manifest', timed_out: false});
  });

  it('uses a configured gateway URL instead of mDNS', async () => {
    const services = createTestServices();
    const store = createTestStore({services});
    await store.dispatch(bootstrapApp({deps: {storage: createMemoryStorage(), ota: fakeOta(), defaultGatewayUrl: '10.0.0.7:8787'}})).unwrap();
    expect(services.discovery!.discover).not.toHaveBeenCalled();
    expect(store.getState().connection.gatewayUrl).toBe('http://10.0.0.7:8787');
  });

  it('never blocks the splash longer than its budget', async () => {
    const store = createTestStore();
    const slow = fakeOta(() => new Promise(() => {}));
    const started = Date.now();
    const result = await store.dispatch(bootstrapApp({deps: {storage: createMemoryStorage(), ota: slow, defaultGatewayUrl: '10.0.0.7:8787', budgetMs: 50}})).unwrap();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(result.timedOut).toBe(true);
    expect(result.miniApps).toEqual({profile: 'pending', gallery: 'pending'});
  });

  it('honours a persisted "no analytics" choice before anything is tracked', async () => {
    const services = createTestServices();
    const store = createTestStore({services});
    const storage = createMemoryStorage({[STORAGE_KEY]: JSON.stringify({user: {analyticsConsent: false, deviceId: 'd'}})});
    await store.dispatch(bootstrapApp({deps: {storage, ota: fakeOta()}}));
    expect(services.analytics.setConsent).toHaveBeenCalledWith(false);
    expect(services.analytics.setConsent.mock.invocationCallOrder[0]).toBeLessThan(services.analytics.track.mock.invocationCallOrder[0]!);
  });
});
