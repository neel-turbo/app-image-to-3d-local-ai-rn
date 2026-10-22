import type {AnalyticsProvider} from '../types';

/** Dev-only provider: prints every event (enabled in __DEV__). */
export function createConsoleProvider(log: (...args: unknown[]) => void = console.log): AnalyticsProvider {
  return {
    name: 'console',
    track: (event, params) => log('[analytics] event', event, params),
    screen: (name, params) => log('[analytics] screen', name, params),
    error: (message, context) => log('[analytics] error', message, context),
    identify: (id, traits) => log('[analytics] identify', id, traits),
    setConsent: granted => log('[analytics] consent', granted),
  };
}
