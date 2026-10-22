import React, {createContext, useContext, useEffect} from 'react';
import {noopAnalytics, type AnalyticsPort} from '@threed/store';

const AnalyticsContext = createContext<AnalyticsPort>(noopAnalytics);

/** Makes the shell's Analytics instance available to the shell and every mini app. */
export function AnalyticsContextProvider({analytics, children}: {analytics: AnalyticsPort; children: React.ReactNode}) {
  return <AnalyticsContext.Provider value={analytics}>{children}</AnalyticsContext.Provider>;
}

export function useAnalytics(): AnalyticsPort {
  return useContext(AnalyticsContext);
}

/** Logs a screen view (Firebase screen_view + Datadog RUM view) when mounted. */
export function useTrackScreen(name: string, params?: Record<string, string | number | boolean>): void {
  const analytics = useAnalytics();
  const key = JSON.stringify(params ?? {});
  useEffect(() => {
    analytics.screen(name, params);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analytics, name, key]);
}
