import {checkGateway, discoverGateways, forgetGateway, gatewayUrlSet, pairWithGateway} from '..';
import {createTestServices, createTestStore, HEALTH} from '@test/utils';

describe('connection thunks', () => {
  it('checkGateway marks the Mac online with its health', async () => {
    const services = createTestServices();
    const store = createTestStore({services});
    expect(await store.dispatch(checkGateway()).unwrap()).toBe(false); // nothing configured
    store.dispatch(gatewayUrlSet('10.0.0.2:8787'));
    expect(await store.dispatch(checkGateway()).unwrap()).toBe(true);
    expect(store.getState().connection).toMatchObject({status: 'online', gatewayName: 'Test Mac', health: HEALTH});
  });

  it('checkGateway reports offline instead of throwing', async () => {
    const services = createTestServices();
    services.gateway.health.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const store = createTestStore({services});
    store.dispatch(gatewayUrlSet('10.0.0.2:8787'));
    expect(await store.dispatch(checkGateway()).unwrap()).toBe(false);
    expect(store.getState().connection).toMatchObject({status: 'offline', error: 'ECONNREFUSED'});
  });

  it('pairing validates the code before calling the Mac', async () => {
    const services = createTestServices();
    const store = createTestStore({services});
    await expect(store.dispatch(pairWithGateway({code: '123456', deviceName: 'p'})).unwrap()).rejects.toBe('no-gateway');
    store.dispatch(gatewayUrlSet('10.0.0.2:8787'));
    await expect(store.dispatch(pairWithGateway({code: '12 3', deviceName: 'p'})).unwrap()).rejects.toBe('bad-code');
    expect(services.gateway.pair).not.toHaveBeenCalled();
  });

  it('pairs, stores the token and tracks the event', async () => {
    const services = createTestServices();
    const store = createTestStore({services});
    store.dispatch(gatewayUrlSet('10.0.0.2:8787'));
    await store.dispatch(pairWithGateway({code: '123-456', deviceName: 'Ada phone'})).unwrap();
    expect(services.gateway.pair).toHaveBeenCalledWith({baseUrl: 'http://10.0.0.2:8787', token: null}, '123456', 'Ada phone', '');
    expect(store.getState().connection.token).toBe('tok-1');
    expect(services.analytics.track).toHaveBeenCalledWith('gateway_paired');
    await store.dispatch(forgetGateway());
    expect(store.getState().connection.token).toBeNull();
  });

  it('Unpair ends the access on the Mac as well, or says how to', async () => {
    const services = createTestServices();
    const store = createTestStore({services, paired: true});
    await store.dispatch(forgetGateway());
    expect(services.gateway.unpair).toHaveBeenCalledWith({baseUrl: 'http://192.168.1.20:8787', token: 'tok-1'});
    expect(store.getState().connection).toMatchObject({token: null, error: null});

    const offline = createTestStore({services, paired: true});
    services.gateway.unpair.mockRejectedValueOnce(new Error('Network error'));
    await offline.dispatch(forgetGateway());
    expect(offline.getState().connection.token).toBeNull(); // forgotten here in any case
    expect(offline.getState().connection.error).toMatch(/pnpm devices/);

    const already = createTestStore({services, paired: true});
    services.gateway.unpair.mockRejectedValueOnce(Object.assign(new Error('Pair first'), {status: 401}));
    await already.dispatch(forgetGateway());
    expect(already.getState().connection.error).toBeNull();
  });

  it('notices when this phone was removed on the Mac', async () => {
    const services = createTestServices();
    const store = createTestStore({services, paired: true});
    await store.dispatch(checkGateway());
    expect(store.getState().connection.token).toBe('tok-1');
    services.gateway.checkPairing.mockRejectedValueOnce(new Error('timeout')); // says nothing about pairing
    await store.dispatch(checkGateway());
    expect(store.getState().connection.token).toBe('tok-1');
    services.gateway.checkPairing.mockResolvedValueOnce(false);
    expect(await store.dispatch(checkGateway()).unwrap()).toBe(true);
    expect(store.getState().connection).toMatchObject({token: null, status: 'online', error: expect.stringMatching(/removed on your Mac/)});
  });

  it('surfaces a wrong pairing code', async () => {
    const store = createTestStore();
    store.dispatch(gatewayUrlSet('10.0.0.2:8787'));
    await expect(store.dispatch(pairWithGateway({code: '000000', deviceName: 'p'})).unwrap()).rejects.toBe('Invalid pairing code');
    expect(store.getState().connection.error).toBe('Invalid pairing code');
  });

  it('auto-selects the only Mac found over mDNS', async () => {
    const services = createTestServices({discovery: {discover: jest.fn(async () => [{name: 'Studio', url: 'http://10.0.0.9:8787'}])}});
    const store = createTestStore({services});
    await store.dispatch(discoverGateways(100));
    expect(store.getState().connection.gatewayUrl).toBe('http://10.0.0.9:8787');
  });

  it('never auto-selects when several Macs answer', async () => {
    const services = createTestServices({
      discovery: {discover: jest.fn(async () => [{name: 'A', url: 'http://10.0.0.8:8787'}, {name: 'B', url: 'http://10.0.0.9:8787'}])},
    });
    const store = createTestStore({services});
    await store.dispatch(discoverGateways(100));
    expect(store.getState().connection.gatewayUrl).toBeNull();
    expect(store.getState().connection.discovered).toHaveLength(2);
  });
});
