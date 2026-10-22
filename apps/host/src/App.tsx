import React, {useMemo, useRef} from 'react';
import {StatusBar} from 'react-native';
import {DarkTheme, NavigationContainer, useNavigationContainerRef} from '@react-navigation/native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {Provider as ReduxProvider} from 'react-redux';
import {DatadogProvider} from '@datadog/mobile-react-native';
import {DdRumReactNavigationTracking} from '@datadog/mobile-react-navigation';
import {AnalyticsContextProvider, createAnalyticsMiddleware, createDatadogConfiguration} from '@threed/analytics';
import {MINI_APPS, OTA_PREFIX} from '@threed/contracts';
import {createOtaController, installCodeSigningVerification, moduleFederationRuntime, OtaProvider, type FederationRuntime} from '@threed/ota';
import {createAppStore, type AppStore} from '@threed/store';
import {ThemeProvider, createTheme} from '@threed/theme';
import type {BootstrapDeps} from './bootstrap';
import {GatewayEventsBridge} from './components/GatewayEventsBridge';
import {config} from './config';
import {RootNavigator} from './navigation/RootNavigator';
import type {MainTabParamList, RootStackParamList} from './navigation/types';
import {createShellServices, type ShellServices} from './services';

export interface ShellProps {
  /** Injection points for tests; production uses the real adapters. */
  services?: ShellServices;
  runtime?: FederationRuntime;
  store?: AppStore;
}

let codeSigningInstalled = false;

export function createShell({services = createShellServices(), runtime = moduleFederationRuntime, store}: ShellProps = {}) {
  const appStore =
    store ??
    createAppStore({
      services,
      storage: services.storage,
      middleware: [createAnalyticsMiddleware(services.analytics)],
    });
  const ota = createOtaController({
    runtime,
    platform: config.platform,
    hostVersion: config.hostVersion,
    apps: MINI_APPS,
    useDevServers: config.useDevServers,
    devHost: config.devServerHost,
  });
  if (!codeSigningInstalled && !config.useDevServers) {
    installCodeSigningVerification({isOtaUrl: url => url.includes(`${OTA_PREFIX}/bundles/`), mode: __DEV__ ? 'lax' : 'strict'});
    codeSigningInstalled = true;
  }
  const bootstrapDeps: BootstrapDeps = {storage: services.storage, ota, defaultGatewayUrl: config.defaultGatewayUrl};
  return {store: appStore, services, ota, bootstrapDeps};
}

const navTheme = (() => {
  const t = createTheme('dark');
  return {...DarkTheme, colors: {...DarkTheme.colors, background: t.colors.background, card: t.colors.surface, primary: t.colors.accent, text: t.colors.text, border: t.colors.border}};
})();

export function Shell(props: ShellProps) {
  const shell = useMemo(() => createShell(props), [props]);
  const navigationRef = useNavigationContainerRef<RootStackParamList & MainTabParamList>();
  const routeName = useRef<string | undefined>(undefined);
  const datadogConfig = useMemo(() => createDatadogConfiguration({...config.datadog, version: config.hostVersion}), []);

  const tree = (
    <ReduxProvider store={shell.store}>
      <ThemeProvider scheme="dark">
        <AnalyticsContextProvider analytics={shell.services.analytics}>
          <OtaProvider controller={shell.ota}>
            <SafeAreaProvider>
              <StatusBar barStyle="light-content" />
              <GatewayEventsBridge gateway={shell.services.gateway} />
              <NavigationContainer
                ref={navigationRef}
                theme={navTheme}
                onReady={() => {
                  routeName.current = navigationRef.getCurrentRoute()?.name;
                  if (datadogConfig) DdRumReactNavigationTracking.startTrackingViews(navigationRef.current);
                }}
                onStateChange={() => {
                  // Firebase screen_view for every route change (Datadog tracks views itself).
                  const current = navigationRef.getCurrentRoute()?.name;
                  if (current && current !== routeName.current) shell.services.analytics.screen(current);
                  routeName.current = current;
                }}>
                <RootNavigator bootstrapDeps={shell.bootstrapDeps} />
              </NavigationContainer>
            </SafeAreaProvider>
          </OtaProvider>
        </AnalyticsContextProvider>
      </ThemeProvider>
    </ReduxProvider>
  );

  return datadogConfig ? <DatadogProvider configuration={datadogConfig}>{tree}</DatadogProvider> : tree;
}

export default function App() {
  return <Shell />;
}
