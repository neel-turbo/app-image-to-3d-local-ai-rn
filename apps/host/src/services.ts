import AsyncStorage from '@react-native-async-storage/async-storage';
import Zeroconf from 'react-native-zeroconf';
// Firebase disabled until google-services.json / GoogleService-Info.plist are added.
// import {createFirebaseProvider} from '@threed/analytics';
import {Analytics, createConsoleProvider, createDatadogProvider, type AnalyticsProvider} from '@threed/analytics';
import {createGatewayClient, createZeroconfDiscovery, type ZeroconfLike} from '@threed/local-link';
import {createFakeMath, createNativeMath, isNativeMathAvailable} from '@threed/native-math';
import {createFakeSegmenter, createSubjectSegmenter} from '@threed/native-vision';
import type {AppServices, KeyValueStorage, SecretStore} from '@threed/store';
import {config} from './config';
import {E2E_SAMPLE_JPEG_BASE64} from './e2e/samplePhoto';
import {createFakePhotoPicker, createPhotoPicker} from './photoPicker';
import {createKeychainSecrets} from './secrets';
import {createFakeShare, createShareService} from './share';

export interface ShellServices extends AppServices {
  storage: KeyValueStorage;
  /** Keychain / Keystore for the pairing token; null keeps it in `storage`. */
  secrets?: SecretStore | null;
  analytics: Analytics;
}

let counter = 0;
const randomId = () => `${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Composition root: the only place concrete adapters are chosen. */
export function createShellServices(): ShellServices {
  const providers: AnalyticsProvider[] = [];
  // Firebase disabled: without a config file getAnalytics() throws "call firebase.initializeApp()".
  // if (config.firebaseEnabled && !config.e2e) providers.push(createFirebaseProvider());
  if (config.datadog.clientToken) providers.push(createDatadogProvider());
  if (__DEV__) providers.push(createConsoleProvider());

  return {
    // E2E runs on simulators without real photos, so it uses the deterministic JS fakes
    // (the cut-out preview is the bundled sample photo).
    math:
      config.e2e || !isNativeMathAvailable()
        ? createFakeMath({
            processSubject: (path, options) =>
              createFakeMath()
                .processSubject(path, options)
                .then(r => ({...r, previewPath: r.found ? `data:image/jpeg;base64,${E2E_SAMPLE_JPEG_BASE64}` : ''})),
          })
        : createNativeMath(),
    // On-device subject segmentation (Apple Vision / ML Kit). null on a shell build
    // without the module: the C++ fallback then segments the photo.
    segmenter: config.e2e ? createFakeSegmenter() : createSubjectSegmenter(),
    gateway: createGatewayClient(config.e2e ? {inlinePhoto: () => E2E_SAMPLE_JPEG_BASE64} : {}),
    // System share sheet for models (file, picture, link). Detox can't drive the native sheet.
    share: config.e2e ? createFakeShare() : createShareService(),
    // "Choose from gallery" on the Capture screen. Simulators have no photo library to drive.
    photoPicker: config.e2e ? createFakePhotoPicker() : createPhotoPicker(),
    analytics: new Analytics(providers, {
      onProviderError: (provider, error) => __DEV__ && console.warn(`[analytics:${provider}]`, error),
      globalParams: {host_version: config.hostVersion},
    }),
    discovery: createZeroconfDiscovery(() => new Zeroconf() as unknown as ZeroconfLike),
    storage: AsyncStorage,
    secrets: config.e2e ? null : createKeychainSecrets(),
    now: () => Date.now(),
    randomId,
  };
}
