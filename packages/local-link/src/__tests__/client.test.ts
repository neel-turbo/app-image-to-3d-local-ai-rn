import {backoffDelay, createGatewayClient, createZeroconfDiscovery, describeGatewayError, GatewayError, subscribeEvents, type SocketLike} from '..';

const target = {baseUrl: 'http://10.0.0.2:8787', token: 'tok'};
const json = (status: number, body: unknown) => ({ok: status < 400, status, text: async () => JSON.stringify(body)}) as Response;

describe('gateway client', () => {
  it('sends JSON with the bearer token and parses the response', async () => {
    const fetch = jest.fn(async () => json(200, {captureId: 'cap-9'}));
    const client = createGatewayClient({fetch});
    await expect(client.createCapture(target, 'photogrammetry', 'Mug')).resolves.toEqual({captureId: 'cap-9'});
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://10.0.0.2:8787/api/v1/captures');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(JSON.parse(init.body as string)).toEqual({mode: 'photogrammetry', title: 'Mug'});
  });

  it('uploads photos as multipart with a file:// URI', async () => {
    // Use React Native's FormData (Jest's global is Node's, which stringifies objects).
    const RNFormData = require('react-native/Libraries/Network/FormData').default;
    const original = (globalThis as any).FormData;
    (globalThis as any).FormData = RNFormData;
    const fetch = jest.fn(async () => json(200, {photoId: 'p0', duplicate: false, count: 1}));
    await createGatewayClient({fetch}).uploadPhoto(target, 'cap-1', {path: '/data/shot.jpg', sha256: 'abc', index: 0});
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    const form = init.body as unknown as {_parts: Array<[string, unknown]>};
    const parts = Object.fromEntries(form._parts);
    expect(parts.sha256).toBe('abc');
    expect(parts.photo).toEqual({uri: 'file:///data/shot.jpg', name: 'shot-0.jpg', type: 'image/jpeg'});
    (globalThis as any).FormData = original;
  });

  it('asks the local AI with the mode context before the photo part', async () => {
    const RNFormData = require('react-native/Libraries/Network/FormData').default;
    const original = (globalThis as any).FormData;
    (globalThis as any).FormData = RNFormData;
    const fetch = jest.fn(async () => json(200, {objectName: 'Mug', tags: [], tips: [], photogrammetryFriendly: true, reason: '', model: 'm'}));
    const context = {mode: 'single-image' as const, measured: {sharp: true, objectArea: 0.3, cutOff: []}};
    await createGatewayClient({fetch}).describePhoto(target, '/data/shot.jpg', context);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://10.0.0.2:8787/api/v1/assist/describe');
    const parts = (init.body as unknown as {_parts: Array<[string, unknown]>})._parts;
    expect(parts.map(([k]) => k)).toEqual(['context', 'photo']);
    expect(JSON.parse(parts[0]![1] as string)).toEqual(context);
    (globalThis as any).FormData = original;
  });

  it('creates and revokes view-only share links', async () => {
    const fetch = jest.fn(async (_u: string, init?: RequestInit) =>
      init?.method === 'DELETE' ? ({ok: true, status: 204, text: async () => ''} as Response) : json(200, {shareId: 'abc', path: '/s/abc', expiresAt: '2026-10-19T10:00:00.000Z'}),
    );
    const client = createGatewayClient({fetch});
    await expect(client.createShareLink!(target, 'mdl_1', 24)).resolves.toEqual({url: 'http://10.0.0.2:8787/s/abc', expiresAt: '2026-10-19T10:00:00.000Z'});
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://10.0.0.2:8787/api/v1/models/mdl_1/shares');
    expect(JSON.parse(init.body as string)).toEqual({ttlHours: 24});
    await client.revokeShareLinks!(target, 'mdl_1');
    expect(fetch.mock.calls[1]![1]).toMatchObject({method: 'DELETE'});
  });

  it('maps HTTP errors to GatewayError with server messages', async () => {
    const fetch = jest.fn(async () => json(401, {error: 'unauthorized', message: 'Bad token'}));
    const err = await createGatewayClient({fetch}).listModels(target).catch(e => e);
    expect(err).toBeInstanceOf(GatewayError);
    expect(err).toMatchObject({status: 401, code: 'unauthorized', message: 'Bad token', isAuthError: true});
    expect(describeGatewayError(err)).toMatch(/Pair again/);
  });

  it('distinguishes timeouts from network failures', async () => {
    const abortingFetch = jest.fn((_u: string, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), {name: 'AbortError'})))),
    );
    jest.useFakeTimers();
    const pending = createGatewayClient({fetch: abortingFetch}).health(target).catch(e => e);
    jest.advanceTimersByTime(3001);
    const timeout = await pending;
    jest.useRealTimers();
    expect(timeout).toMatchObject({code: 'timeout', status: null});
    expect(describeGatewayError(timeout)).toMatch(/did not answer/);

    const offline = await createGatewayClient({fetch: jest.fn(async () => Promise.reject(new TypeError('Network request failed')))})
      .health(target)
      .catch(e => e);
    expect(offline).toMatchObject({code: 'network', isNetworkError: true});
    expect(describeGatewayError(offline)).toMatch(/same Wi-Fi/);
  });

  it('sends the token in headers and never puts it in an address', async () => {
    const fetch = jest.fn(async () => json(200, {ticket: '1.a+b', expiresAt: 'x'}));
    const createSocket = jest.fn((_url: string, _headers: Record<string, string>): SocketLike => ({onopen: null, onmessage: null, onclose: null, onerror: null, close: jest.fn()}));
    const client = createGatewayClient({fetch, createSocket});
    expect(client.fileSource(target, 'm 1', 'thumbnail')).toEqual({uri: 'http://10.0.0.2:8787/api/v1/models/m%201/files/thumbnail', headers: {authorization: 'Bearer tok'}});

    const links = await client.modelLinks(target, 'm1');
    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe('http://10.0.0.2:8787/api/v1/models/m1/ticket');
    expect(links.viewer).toBe('http://10.0.0.2:8787/viewer/m1?ticket=1.a%2Bb');
    expect(links.file('usdz')).toBe('http://10.0.0.2:8787/api/v1/models/m1/files/usdz?ticket=1.a%2Bb');

    client.subscribe(target, jest.fn())();
    expect(createSocket).toHaveBeenCalledWith('ws://10.0.0.2:8787/api/v1/events', {authorization: 'Bearer tok'});
  });

  it('asks the Mac whether this phone is still paired, and unpairs there', async () => {
    const answers: Array<() => Promise<Response>> = [
      async () => json(200, {paired: true}),
      async () => json(401, {error: 'unauthorized', message: 'no'}),
      async () => json(404, {error: 'not_found', message: 'old gateway'}),
      async () => Promise.reject(new TypeError('Network request failed')),
      async () => ({ok: true, status: 204, text: async () => ''}) as Response,
    ];
    const fetch = jest.fn((_u: string, _i?: RequestInit) => answers.shift()!());
    const client = createGatewayClient({fetch});
    expect(await client.checkPairing(target)).toBe(true);
    expect(await client.checkPairing(target)).toBe(false);
    expect(await client.checkPairing(target)).toBe(true);
    await expect(client.checkPairing(target)).rejects.toMatchObject({code: 'network'});
    await client.unpair(target);
    expect(fetch).toHaveBeenLastCalledWith('http://10.0.0.2:8787/api/v1/pair', expect.objectContaining({method: 'DELETE', headers: expect.objectContaining({authorization: 'Bearer tok'})}));
  });
});

describe('event socket', () => {
  it('backoff grows exponentially with jitter and is capped', () => {
    expect(backoffDelay(0, {random: () => 0})).toBe(500);
    expect(backoffDelay(0, {random: () => 1})).toBe(1000);
    expect(backoffDelay(3, {random: () => 1})).toBe(8000);
    expect(backoffDelay(20, {random: () => 1})).toBe(30000);
  });

  it('parses events, reconnects after drops and stops on unsubscribe', () => {
    jest.useFakeTimers();
    const sockets: SocketLike[] = [];
    const factory = jest.fn((url: string) => {
      const s: SocketLike = {onopen: null, onmessage: null, onclose: null, onerror: null, close: jest.fn()};
      sockets.push(s);
      return s;
    });
    const events: unknown[] = [];
    const unsubscribe = subscribeEvents('ws://mac/api/v1/events?token=t', e => events.push(e), factory, {random: () => 1});
    sockets[0]!.onopen?.();
    sockets[0]!.onmessage?.({data: JSON.stringify({type: 'hello', gatewayName: 'Mac'})});
    sockets[0]!.onmessage?.({data: 'not json'});
    expect(events).toEqual([{type: 'hello', gatewayName: 'Mac'}]);

    sockets[0]!.onclose?.();
    jest.advanceTimersByTime(1000);
    expect(factory).toHaveBeenCalledTimes(2);

    unsubscribe();
    expect(sockets[1]!.close).toHaveBeenCalled();
    sockets[1]!.onclose?.();
    jest.advanceTimersByTime(60_000);
    expect(factory).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
});

describe('a phone removed on the Mac', () => {
  it('reports it once and stops reconnecting', () => {
    jest.useFakeTimers();
    const sockets: SocketLike[] = [];
    const factory = jest.fn(() => {
      const s: SocketLike = {onopen: null, onmessage: null, onclose: null, onerror: null, close: jest.fn()};
      sockets.push(s);
      return s;
    });
    const events: unknown[] = [];
    subscribeEvents('ws://mac/api/v1/events', e => events.push(e), factory, {random: () => 1});
    sockets[0]!.onclose?.({code: 4401});
    jest.advanceTimersByTime(60_000);
    expect(events).toEqual([{type: 'unpaired'}]);
    expect(factory).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('gives the token to React Native as a header', () => {
    const original = (globalThis as any).WebSocket;
    const ctor = jest.fn(function (this: object) {
      Object.assign(this, {close: jest.fn()});
    });
    (globalThis as any).WebSocket = ctor;
    subscribeEvents('ws://mac/api/v1/events', jest.fn(), undefined, {headers: {authorization: 'Bearer tok'}})();
    expect(ctor).toHaveBeenCalledWith('ws://mac/api/v1/events', undefined, {headers: {authorization: 'Bearer tok'}});
    (globalThis as any).WebSocket = original;
  });
});

describe('mDNS discovery', () => {
  it('prefers IPv4, de-duplicates and sorts gateways', async () => {
    jest.useFakeTimers();
    let resolved: ((s: any) => void) | undefined;
    const zc = {
      on: jest.fn((event: string, cb: any) => {
        if (event === 'resolved') resolved = cb;
      }),
      scan: jest.fn(),
      stop: jest.fn(),
      removeDeviceListeners: jest.fn(),
    };
    const promise = createZeroconfDiscovery(() => zc as never).discover(1000);
    resolved!({name: 'Studio', host: 'studio.local.', port: 8787, addresses: ['fe80::1', '10.0.0.5']});
    resolved!({name: 'Air', host: 'air.local.', port: 8787, ipv4: ['10.0.0.6'], addresses: []});
    resolved!({name: 'Studio', host: 'studio.local.', port: 8787, addresses: ['10.0.0.5']});
    resolved!({name: 'Broken', host: '', port: 0});
    jest.advanceTimersByTime(1000);
    await expect(promise).resolves.toEqual([
      {name: 'Air', url: 'http://10.0.0.6:8787'},
      {name: 'Studio', url: 'http://10.0.0.5:8787'},
    ]);
    expect(zc.scan).toHaveBeenCalledWith('threed', 'tcp', 'local.');
    expect(zc.stop).toHaveBeenCalled();
    jest.useRealTimers();
  });

  it('returns no gateways when zeroconf is unavailable', async () => {
    await expect(
      createZeroconfDiscovery(() => {
        throw new Error('not linked');
      }).discover(10),
    ).resolves.toEqual([]);
  });
});
