import {DdRum, DdSdkReactNative, ErrorSource, RumActionType, TrackingConsent} from '@datadog/mobile-react-native';
import type {AnalyticsProvider} from '../types';

/**
 * Datadog RUM. Screens are RUM views, events are custom RUM actions, errors are
 * RUM errors — so one Datadog session shows the whole capture -> build -> view
 * journey across the shell and both mini apps.
 */
export function createDatadogProvider(): AnalyticsProvider {
  let currentView: string | null = null;
  return {
    name: 'datadog',
    track: (event, params) => DdRum.addAction(RumActionType.CUSTOM, event, params),
    screen: async (name, params) => {
      if (currentView === name) return;
      if (currentView) await DdRum.stopView(currentView);
      currentView = name;
      await DdRum.startView(name, name, params);
    },
    error: (message, context) => DdRum.addError(message, ErrorSource.SOURCE, '', context),
    identify: (userId, traits) => DdSdkReactNative.setUserInfo({id: userId, extraInfo: traits}),
    setConsent: granted => DdSdkReactNative.setTrackingConsent(granted ? TrackingConsent.GRANTED : TrackingConsent.NOT_GRANTED),
  };
}
