import {createSlice} from '@reduxjs/toolkit';
import {
  captureModeChanged,
  connectionSlice,
  gatewayUrlSet,
  jobUpdated,
  nameChanged,
  normalizeGatewayUrl,
  otaSlice,
  paired,
  remoteFailed,
  remoteLoaded,
  remoteRegistered,
  rootReducer,
  selectCaptureProgress,
  selectRestartRequired,
  shotAdded,
  shotAnalyzed,
  shotVerdict,
  stateHydrated,
  uploadStarted,
  validateName,
  type PhotoMetrics,
} from '..';
import {createTestStore, sampleJob} from '@test/utils';

const metrics = (over: Partial<PhotoMetrics> = {}): PhotoMetrics => ({
  width: 4032,
  height: 3024,
  sharpness: 400,
  meanLuma: 128,
  clippedHighlights: 0.01,
  clippedShadows: 0.01,
  contrast: 40,
  hash: '0123456789abcdef',
  quality: 0.9,
  issue: 'ok',
  ...over,
});

describe('user slice', () => {
  it.each([
    ['', 'Please enter your name.'],
    ['   ', 'Please enter your name.'],
    ['A'.repeat(41), 'Keep it under 40 characters.'],
    ['Robert"); DROP', expect.stringContaining('Use letters')],
    ["Zoë O'Neil-Smith", null],
    ['李小龍', null],
  ])('validateName(%p)', (input, expected) => {
    expect(validateName(input)).toEqual(expected);
  });

  it('normalises whitespace when the name changes', () => {
    const store = createTestStore();
    store.dispatch(nameChanged('  Ada    Lovelace '));
    expect(store.getState().user.name).toBe('Ada Lovelace');
  });
});

describe('connection slice', () => {
  it.each([
    ['192.168.1.20:8787', 'http://192.168.1.20:8787'],
    ['HTTP://Mac.local:8787/', 'http://Mac.local:8787'],
    ['https://gateway.example', 'https://gateway.example'],
    ['[fe80::1]:8787', 'http://[fe80::1]:8787'],
    ['192.168.1.20:99999', null],
    ['not a url', null],
    ['', null],
  ])('normalizeGatewayUrl(%p) -> %p', (input, expected) => {
    expect(normalizeGatewayUrl(input)).toBe(expected);
  });

  it('switching to another Mac drops the old pairing token', () => {
    let state = connectionSlice.reducer(undefined, gatewayUrlSet('10.0.0.2:8787'));
    state = connectionSlice.reducer(state, paired({token: 't', gatewayName: 'Mac A'}));
    expect(state.token).toBe('t');
    state = connectionSlice.reducer(state, gatewayUrlSet('10.0.0.2:8787/'));
    expect(state.token).toBe('t'); // same Mac
    state = connectionSlice.reducer(state, gatewayUrlSet('10.0.0.3:8787'));
    expect(state.token).toBeNull();
  });

  it('keeps the previous URL and reports an error for invalid input', () => {
    let state = connectionSlice.reducer(undefined, gatewayUrlSet('10.0.0.2:8787'));
    state = connectionSlice.reducer(state, gatewayUrlSet('???'));
    expect(state.gatewayUrl).toBe('http://10.0.0.2:8787');
    expect(state.error).toMatch(/host:port/);
  });
});

describe('capture policy (shotVerdict)', () => {
  it.each([
    ['unreadable', 'rejected'],
    ['blurry', 'rejected'],
    ['too-dark', 'rejected'],
    ['overexposed', 'rejected'],
    ['low-contrast', 'warning'],
    ['ok', 'accepted'],
  ])('issue %s -> %s', (issue, status) => {
    expect(shotVerdict(metrics({issue})).status).toBe(status);
  });

  it('uses the native overlap comparison', () => {
    expect(shotVerdict(metrics(), {distance: 1, advice: 'too-similar'}).status).toBe('rejected');
    expect(shotVerdict(metrics(), {distance: 40, advice: 'too-far'}).status).toBe('warning');
    expect(shotVerdict(metrics(), {distance: 12, advice: 'good'})).toEqual({status: 'accepted', feedback: 'Great shot.'});
  });
});

describe('capture progress', () => {
  const addShots = (store: ReturnType<typeof createTestStore>, n: number, issue = 'ok') => {
    for (let i = 0; i < n; i++) {
      store.dispatch(shotAdded({id: `s${i}`, path: `/p${i}.jpg`, takenAt: i}));
      store.dispatch(shotAnalyzed({id: `s${i}`, metrics: metrics({issue})}));
    }
  };

  it('walks through 3 rings of 12 and unlocks Build at 20', () => {
    const store = createTestStore();
    expect(selectCaptureProgress(store.getState())).toMatchObject({usable: 0, ring: 1, shotInRing: 1, canBuild: false});
    addShots(store, 13);
    expect(selectCaptureProgress(store.getState())).toMatchObject({usable: 13, ring: 2, shotInRing: 2, canBuild: false});
    addShots(store, 20);
    expect(selectCaptureProgress(store.getState())).toMatchObject({canBuild: true});
  });

  it('rejected shots do not count', () => {
    const store = createTestStore();
    addShots(store, 5, 'blurry');
    expect(selectCaptureProgress(store.getState()).usable).toBe(0);
  });

  it('single-image mode needs exactly one photo and replaces it', () => {
    const store = createTestStore();
    store.dispatch(captureModeChanged('single-image'));
    addShots(store, 1);
    addShots(store, 1);
    expect(store.getState().capture.shots).toHaveLength(1);
    expect(selectCaptureProgress(store.getState())).toMatchObject({usable: 1, canBuild: true, complete: true});
  });

  it('only applies job events for the capture this phone started', () => {
    const store = createTestStore();
    store.dispatch(jobUpdated(sampleJob({captureId: 'other'})));
    expect(store.getState().capture.job).toBeNull();
    store.dispatch(uploadStarted({captureId: 'cap-1'}));
    store.dispatch(jobUpdated(sampleJob({state: 'running', progress: 0.4})));
    expect(store.getState().capture.status).toBe('building');
    store.dispatch(jobUpdated(sampleJob({state: 'failed', message: 'Out of memory'})));
    expect(store.getState().capture).toMatchObject({status: 'failed', error: 'Out of memory'});
  });

  it('keeps the last progress when a status arrives without a number (no NaN)', () => {
    const store = createTestStore();
    store.dispatch(uploadStarted({captureId: 'cap-1'}));
    store.dispatch(jobUpdated(sampleJob({state: 'running', progress: 0.6, stage: 'Meshing'})));
    store.dispatch(jobUpdated(sampleJob({state: 'running', progress: undefined as never, stage: 'Saving model'})));
    expect(store.getState().capture.job).toMatchObject({progress: 0.6, stage: 'Saving model'});
    store.dispatch(jobUpdated(sampleJob({state: 'running', progress: NaN, stage: 'Saving model'})));
    expect(store.getState().capture.job!.progress).toBe(0.6);
    store.dispatch(jobUpdated(sampleJob({jobId: 'job-2', state: 'running', progress: null as never})));
    expect(store.getState().capture.job!.progress).toBe(0);
  });
});

describe('ota slice', () => {
  it('defers a new version while the old one is running', () => {
    let s = otaSlice.reducer(undefined, remoteRegistered({app: 'profile', version: '1.0.0', entry: 'e1'}));
    s = otaSlice.reducer(s, remoteLoaded({app: 'profile'}));
    s = otaSlice.reducer(s, remoteRegistered({app: 'profile', version: '1.1.0', entry: 'e2'}));
    expect(s.apps.profile).toMatchObject({version: '1.0.0', pendingVersion: '1.1.0', status: 'loaded'});
    expect(selectRestartRequired({ota: s} as never)).toBe(true);
  });

  it('records each failing version once', () => {
    let s = otaSlice.reducer(undefined, remoteFailed({app: 'gallery', version: '2.0.0', error: 'boom'}));
    s = otaSlice.reducer(s, remoteFailed({app: 'gallery', version: '2.0.0', error: 'boom again'}));
    expect(s.badVersions.gallery).toEqual(['2.0.0']);
    expect(s.apps.gallery!.status).toBe('failed');
  });
});

describe('hydration', () => {
  it('restores persisted slices without touching transient state', () => {
    const store = createTestStore();
    store.dispatch(
      stateHydrated({
        user: {name: 'Ada', deviceId: 'd1', analyticsConsent: false},
        connection: {gatewayUrl: 'http://10.0.0.2:8787', token: 'tok', gatewayName: 'Mac'},
        ota: {apps: {profile: {version: '1.0.0', entry: 'e'}}, badVersions: {gallery: ['2.0.0']}},
      }),
    );
    const s = store.getState();
    expect(s.user).toMatchObject({name: 'Ada', deviceId: 'd1', analyticsConsent: false});
    expect(s.connection).toMatchObject({token: 'tok', status: 'unknown'});
    expect(s.ota.apps.profile).toMatchObject({version: '1.0.0', status: 'unknown'});
    expect(s.ota.badVersions).toEqual({gallery: ['2.0.0']});
  });
});

describe('lazy slices (mini app state injection)', () => {
  it('lets a mini app inject its reducer at runtime', () => {
    const store = createTestStore();
    const lazy = createSlice({
      name: 'lazyDemo',
      initialState: {count: 0},
      reducers: {inc: s => void (s.count += 1)},
      selectors: {selectCount: s => s.count},
    });
    const injected = lazy.injectInto(rootReducer);
    expect(injected.selectors.selectCount(store.getState() as never)).toBe(0);
    store.dispatch(lazy.actions.inc());
    expect(injected.selectors.selectCount(store.getState() as never)).toBe(1);
  });
});
