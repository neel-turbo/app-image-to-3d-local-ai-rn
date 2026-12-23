import {logEvent, logScreenView, setAnalyticsCollectionEnabled, setUserId} from '@react-native-firebase/analytics';
import {DdRum, DdSdkReactNative} from '@datadog/mobile-react-native';
import {
  Analytics,
  createAnalyticsMiddleware,
  createDatadogConfiguration,
  createDatadogProvider,
  defaultActionEventMapper,
  sanitizeEventName,
  sanitizeParams,
  type AnalyticsProvider,
} from '..';
import {createFirebaseProvider} from '../providers/firebase';

const spyProvider = (name = 'spy'): jest.Mocked<AnalyticsProvider> => ({
  name,
  track: jest.fn(),
  screen: jest.fn(),
  error: jest.fn(),
  identify: jest.fn(),
  setConsent: jest.fn(),
});

describe('sanitize (strictest common rules = Firebase)', () => {
  it.each([
    ['ShotAnalyzed', 'shot_analyzed'],
    ['model build-succeeded!', 'model_build_succeeded'],
    ['3d_viewed', 'e_3d_viewed'],
    ['firebase_custom', 'app_firebase_custom'],
    ['a'.repeat(60), 'a'.repeat(40)],
    ['', 'e'],
  ])('%p -> %p', (input, expected) => {
    expect(sanitizeEventName(input)).toBe(expected);
  });

  it('drops empty values, truncates strings and caps at 25 params', () => {
    const params: Record<string, unknown> = {keep: 'x'.repeat(150), gone: undefined, nil: null, inf: Infinity, ok: true};
    for (let i = 0; i < 40; i++) params[`p${i}`] = i;
    const out = sanitizeParams(params as never);
    expect(out.keep).toHaveLength(100);
    expect(out).not.toHaveProperty('gone');
    expect(out).not.toHaveProperty('inf');
    expect(Object.keys(out)).toHaveLength(25);
  });
});

describe('Analytics facade', () => {
  it('fans out to every provider with global params', () => {
    const a = spyProvider('a');
    const b = spyProvider('b');
    const analytics = new Analytics([a, b], {globalParams: {host_version: '1.0.0'}});
    analytics.track('ShotAnalyzed', {quality: 0.9});
    expect(a.track).toHaveBeenCalledWith('shot_analyzed', {host_version: '1.0.0', quality: 0.9});
    expect(b.track).toHaveBeenCalledWith('shot_analyzed', {host_version: '1.0.0', quality: 0.9});
  });

  it('respects consent for events but still reports errors', () => {
    const p = spyProvider();
    const analytics = new Analytics([p], {consent: false});
    analytics.track('x');
    analytics.screen('Home');
    analytics.identify('u1');
    analytics.error('boom');
    expect(p.track).not.toHaveBeenCalled();
    expect(p.screen).not.toHaveBeenCalled();
    expect(p.identify).not.toHaveBeenCalled();
    expect(p.error).toHaveBeenCalledWith('boom', {});
    analytics.setConsent(true);
    expect(p.setConsent).toHaveBeenCalledWith(true);
    analytics.track('x');
    expect(p.track).toHaveBeenCalled();
  });

  it('isolates provider failures (sync and async)', async () => {
    const broken = spyProvider('broken');
    broken.track.mockImplementation(() => {
      throw new Error('sync');
    });
    const asyncBroken = spyProvider('async');
    asyncBroken.track.mockRejectedValue(new Error('async'));
    const healthy = spyProvider('healthy');
    const onProviderError = jest.fn();
    new Analytics([broken, asyncBroken, healthy], {onProviderError}).track('e');
    await Promise.resolve();
    expect(healthy.track).toHaveBeenCalled();
    expect(onProviderError).toHaveBeenCalledWith('broken', expect.any(Error));
    expect(onProviderError).toHaveBeenCalledWith('async', expect.any(Error));
  });
});

describe('Firebase provider', () => {
  it('maps the facade to the modular API', async () => {
    const p = createFirebaseProvider();
    await p.track('shot_analyzed', {quality: 1});
    await p.screen('Home', {});
    await p.identify('device-1', {plan: 'free'});
    await p.setConsent(false);
    expect(logEvent).toHaveBeenCalledWith(expect.anything(), 'shot_analyzed', {quality: 1});
    expect(logScreenView).toHaveBeenCalledWith(expect.anything(), {screen_name: 'Home', screen_class: 'Home'});
    expect(setUserId).toHaveBeenCalledWith(expect.anything(), 'device-1');
    expect(setAnalyticsCollectionEnabled).toHaveBeenCalledWith(expect.anything(), false);
  });
});

describe('Datadog provider', () => {
  it('turns screens into RUM views and stops the previous one', async () => {
    const p = createDatadogProvider();
    await p.screen('Home', {});
    await p.screen('Home', {}); // no duplicate view
    await p.screen('Gallery', {});
    expect(DdRum.startView).toHaveBeenCalledTimes(2);
    expect(DdRum.stopView).toHaveBeenCalledWith('Home');
    await p.track('miniapp_loaded', {app: 'profile'});
    expect(DdRum.addAction).toHaveBeenCalledWith('CUSTOM', 'miniapp_loaded', {app: 'profile'});
    await p.setConsent(false);
    expect(DdSdkReactNative.setTrackingConsent).toHaveBeenCalledWith('not_granted');
  });

  it('only builds a configuration when credentials exist', () => {
    expect(createDatadogConfiguration({})).toBeNull();
    const cfg = createDatadogConfiguration({clientToken: 'pub123', applicationId: 'app', consent: false, version: '1.0.0'}) as never as Record<string, any>;
    expect(cfg).toMatchObject({clientToken: 'pub123', env: 'dev', trackingConsent: 'not_granted', version: '1.0.0'});
    // Before the saved choice is loaded nothing may be sent: someone who opted out would be tracked at every launch.
    expect(createDatadogConfiguration({clientToken: 'pub123', applicationId: 'app'})).toMatchObject({trackingConsent: 'pending'});
    expect(createDatadogConfiguration({clientToken: 'pub123', applicationId: 'app', consent: true})).toMatchObject({trackingConsent: 'granted'});
    expect(cfg.rumConfiguration).toMatchObject({applicationId: 'app', trackErrors: true});
  });
});

describe('Redux analytics middleware', () => {
  it('tracks business milestones from actions', () => {
    const analytics = {track: jest.fn(), screen: jest.fn(), error: jest.fn(), identify: jest.fn(), setConsent: jest.fn()};
    const mw = createAnalyticsMiddleware(analytics);
    const next = jest.fn(a => a);
    const dispatch = mw({} as never)(next);
    dispatch({type: 'capture/jobUpdated', payload: {state: 'succeeded', kind: 'photogrammetry'}});
    dispatch({type: 'capture/jobUpdated', payload: {state: 'running'}});
    dispatch({type: 'something/else'});
    expect(next).toHaveBeenCalledTimes(3);
    expect(analytics.track).toHaveBeenCalledTimes(1);
    expect(analytics.track).toHaveBeenCalledWith('model_build_succeeded', {kind: 'photogrammetry'});
  });

  it('never sends the user name (PII) for profile updates', () => {
    expect(defaultActionEventMapper({type: 'user/nameChanged', payload: 'Ada Lovelace'})).toEqual({event: 'profile_name_updated'});
  });

  it('a throwing mapper never breaks dispatch', () => {
    const analytics = {track: jest.fn(), screen: jest.fn(), error: jest.fn(), identify: jest.fn(), setConsent: jest.fn()};
    const next = jest.fn(a => a);
    const dispatch = createAnalyticsMiddleware(analytics, () => {
      throw new Error('bad mapper');
    })({} as never)(next);
    expect(() => dispatch({type: 'x'})).not.toThrow();
    expect(next).toHaveBeenCalled();
  });
});
