import {consentChanged, loadPersistedState, nameChanged, paired, gatewayUrlSet, STORAGE_KEY, healthChecking} from '..';
import {createMemoryStorage, createTestServices, createTestStore, flushPromises} from '@test/utils';

describe('persistence', () => {
  it('writes the persisted subset after relevant actions only', async () => {
    const storage = createMemoryStorage();
    const store = createTestStore({services: createTestServices(), storage});
    store.dispatch(healthChecking()); // transient -> not persisted
    await flushPromises();
    expect(storage.setItem).not.toHaveBeenCalled();

    store.dispatch(nameChanged('Ada'));
    store.dispatch(consentChanged(false));
    store.dispatch(gatewayUrlSet('10.0.0.2:8787'));
    store.dispatch(paired({token: 'secret', gatewayName: 'Mac'}));
    await new Promise<void>(r => setTimeout(() => r(), 10));
    const saved = JSON.parse(storage.data.get(STORAGE_KEY)!);
    expect(saved.user).toMatchObject({name: 'Ada', analyticsConsent: false});
    expect(saved.connection).toEqual({gatewayUrl: 'http://10.0.0.2:8787', token: 'secret', gatewayName: 'Mac'});
    expect(saved.capture).toBeUndefined();
  });

  it('debounces bursts into a single write', async () => {
    const storage = createMemoryStorage();
    const store = createTestStore({storage});
    for (const n of ['A', 'Ad', 'Ada']) store.dispatch(nameChanged(n));
    await new Promise<void>(r => setTimeout(() => r(), 10));
    expect(storage.setItem).toHaveBeenCalledTimes(1);
  });

  it('tolerates missing and corrupt data', async () => {
    expect(await loadPersistedState(createMemoryStorage())).toEqual({});
    expect(await loadPersistedState(createMemoryStorage({[STORAGE_KEY]: '{not json'}))).toEqual({});
    expect(await loadPersistedState(createMemoryStorage({[STORAGE_KEY]: '42'}))).toEqual({});
    const failing = {getItem: jest.fn(async () => Promise.reject(new Error('disk'))), setItem: jest.fn()};
    expect(await loadPersistedState(failing)).toEqual({});
  });
});
