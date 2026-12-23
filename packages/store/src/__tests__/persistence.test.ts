import {consentChanged, loadPersistedState, nameChanged, paired, gatewayUrlSet, STORAGE_KEY, healthChecking, stateHydrated, unpaired} from '..';
import {createMemorySecrets, createMemoryStorage, createTestServices, createTestStore, flushPromises} from '@test/utils';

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

describe('the pairing token lives in the phone’s vault', () => {
  const wait = () => new Promise<void>(r => setTimeout(() => r(), 10));
  const MAC = 'http://10.0.0.2:8787';
  const savedConnection = (storage: ReturnType<typeof createMemoryStorage>) => JSON.parse(storage.data.get(STORAGE_KEY)!).connection;

  it('is written to the vault, not to plain storage, and read back', async () => {
    const [storage, secrets] = [createMemoryStorage(), createMemorySecrets()];
    const store = createTestStore({storage, secrets});
    store.dispatch(gatewayUrlSet(MAC));
    store.dispatch(paired({token: 'secret', gatewayName: 'Mac'}));
    await wait();
    expect(secrets.value).toEqual({owner: MAC, secret: 'secret'});
    expect([...storage.data.values()].join()).not.toContain('secret');
    expect((await loadPersistedState(storage, secrets)).connection).toEqual({gatewayUrl: MAC, token: 'secret', gatewayName: 'Mac'});
    store.dispatch(nameChanged('Ada'));
    await wait();
    expect(secrets.set).toHaveBeenCalledTimes(1); // unchanged token: no needless vault writes
  });

  it('moves a token saved by an older app version', async () => {
    const storage = createMemoryStorage({[STORAGE_KEY]: JSON.stringify({connection: {gatewayUrl: MAC, token: 'old', gatewayName: 'Mac'}})});
    const secrets = createMemorySecrets();
    const store = createTestStore({storage, secrets});
    store.dispatch(stateHydrated(await loadPersistedState(storage, secrets)));
    expect(store.getState().connection.token).toBe('old');
    store.dispatch(nameChanged('Ada'));
    await wait();
    expect(secrets.value).toEqual({owner: MAC, secret: 'old'});
    expect(savedConnection(storage).token).toBeNull();
  });

  it('is gone after unpairing, even when something else happens right after', async () => {
    const [storage, secrets] = [createMemoryStorage(), createMemorySecrets()];
    const store = createTestStore({storage, secrets});
    store.dispatch(gatewayUrlSet(MAC));
    store.dispatch(paired({token: 'secret', gatewayName: 'Mac'}));
    await wait();
    store.dispatch(unpaired());
    store.dispatch(nameChanged('Ada')); // cancels the first, debounced save
    await wait();
    expect(secrets.value).toBeNull();
    expect((await loadPersistedState(storage, secrets)).connection?.token).toBeNull();
  });

  it('ignores a leftover token of another Mac, and survives a broken vault', async () => {
    const storage = createMemoryStorage({[STORAGE_KEY]: JSON.stringify({connection: {gatewayUrl: MAC, token: null}})});
    expect((await loadPersistedState(storage, createMemorySecrets({owner: 'http://10.0.0.9:8787', secret: 'x'}))).connection?.token).toBeNull();

    const broken = createMemorySecrets();
    broken.get.mockRejectedValue(new Error('locked'));
    broken.set.mockRejectedValue(new Error('locked'));
    expect((await loadPersistedState(storage, broken)).connection?.token).toBeNull();
    const store = createTestStore({storage, secrets: broken});
    store.dispatch(gatewayUrlSet(MAC));
    store.dispatch(paired({token: 'secret', gatewayName: 'Mac'}));
    await wait();
    expect(savedConnection(storage).token).toBe('secret'); // still paired after a restart
  });

  it('a vault that fails to read once does not lose the pairing', async () => {
    const storage = createMemoryStorage({[STORAGE_KEY]: JSON.stringify({connection: {gatewayUrl: MAC, token: null}})});
    const secrets = createMemorySecrets({owner: MAC, secret: 'secret'});
    secrets.get.mockRejectedValueOnce(new Error('busy'));
    const store = createTestStore({storage, secrets});
    store.dispatch(stateHydrated(await loadPersistedState(storage, secrets)));
    store.dispatch(nameChanged('Ada'));
    await wait();
    expect(secrets.value).toEqual({owner: MAC, secret: 'secret'});
  });
});
