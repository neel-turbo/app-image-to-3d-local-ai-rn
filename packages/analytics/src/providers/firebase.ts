import {getAnalytics, logEvent, logScreenView, setAnalyticsCollectionEnabled, setUserId, setUserProperties} from '@react-native-firebase/analytics';
import type {AnalyticsProvider} from '../types';

/**
 * Firebase Analytics (modular API, @react-native-firebase v22+).
 * Requires google-services.json / GoogleService-Info.plist in the host app.
 */
export function createFirebaseProvider(analytics = getAnalytics()): AnalyticsProvider {
  return {
    name: 'firebase',
    track: (event, params) => logEvent(analytics, event, params),
    screen: (name, params) => logScreenView(analytics, {screen_name: name, screen_class: name, ...params}),
    error: (message, context) => logEvent(analytics, 'app_error', {message: message.slice(0, 100), ...context}),
    identify: async (userId, traits) => {
      await setUserId(analytics, userId);
      const props = Object.fromEntries(Object.entries(traits).map(([k, v]) => [k, String(v)]));
      if (Object.keys(props).length) await setUserProperties(analytics, props);
    },
    setConsent: granted => setAnalyticsCollectionEnabled(analytics, granted),
  };
}
