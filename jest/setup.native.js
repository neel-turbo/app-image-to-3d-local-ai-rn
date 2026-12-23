/* eslint-env jest */
/**
 * Mocks for native modules that don't exist in Jest. Each mock mirrors the
 * real API surface we call (verified against the installed package typings)
 * and exposes `__` helpers so tests can steer behaviour.
 */

// --- AsyncStorage (in-memory) ------------------------------------------------
jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map();
  const api = {
    getItem: jest.fn(async key => (store.has(key) ? store.get(key) : null)),
    setItem: jest.fn(async (key, value) => void store.set(key, value)),
    removeItem: jest.fn(async key => void store.delete(key)),
    clear: jest.fn(async () => store.clear()),
    __store: store,
  };
  return {__esModule: true, default: api, createAsyncStorage: () => api};
});

// --- Safe area ---------------------------------------------------------------
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

// --- VisionCamera v5 ---------------------------------------------------------
jest.mock('react-native-vision-camera', () => {
  const React = require('react');
  const {View} = require('react-native');
  const state = {
    hasPermission: true,
    canRequestPermission: false,
    device: {id: 'back-wide'},
    nextPath: '/tmp/photo-1.jpg',
    count: 0,
    // Preview size used by the coordinate converters below (camera space 0..1 → points).
    viewSize: {width: 300, height: 400},
    onObjectsScanned: undefined,
  };
  const capturePhotoToFile = jest.fn(async () => {
    state.count += 1;
    return {filePath: state.nextPath.replace(/\d+(?=\.jpg$)/, String(state.count))};
  });
  const requestPermission = jest.fn(async () => {
    state.hasPermission = true;
    return true;
  });
  const Camera = React.forwardRef((props, ref) => {
    React.useImperativeHandle(ref, () => ({
      convertCameraPointToViewPoint: p => ({x: p.x * state.viewSize.width, y: p.y * state.viewSize.height}),
      convertScannedObjectCoordinatesToViewCoordinates: o => ({
        ...o,
        boundingBox: {
          x: o.boundingBox.x * state.viewSize.width,
          y: o.boundingBox.y * state.viewSize.height,
          width: o.boundingBox.width * state.viewSize.width,
          height: o.boundingBox.height * state.viewSize.height,
        },
      }),
    }));
    state.lastOutputs = props.outputs;
    state.isActive = props.isActive;
    state.onError = props.onError;
    return React.createElement(View, {testID: props.testID ?? 'camera'});
  });
  return {
    __esModule: true,
    Camera,
    useCameraDevice: () => state.device,
    useCameraPermission: () => ({
      status: state.hasPermission ? 'authorized' : 'not-determined',
      hasPermission: state.hasPermission,
      canRequestPermission: state.canRequestPermission,
      requestPermission,
    }),
    usePhotoOutput: () => ({capturePhotoToFile}),
    // iOS salient-object detection: tests call __cameraState.onObjectsScanned([...]).
    useObjectOutput: ({onObjectsScanned}) => {
      state.onObjectsScanned = onObjectsScanned;
      return React.useMemo(() => ({kind: 'object-output'}), []);
    },
    __cameraState: state,
    __capturePhotoToFile: capturePhotoToFile,
  };
});

// --- Firebase Analytics (modular API) ---------------------------------------
jest.mock('@react-native-firebase/analytics', () => ({
  __esModule: true,
  getAnalytics: jest.fn(() => ({app: 'mock'})),
  logEvent: jest.fn(async () => {}),
  logScreenView: jest.fn(async () => {}),
  setUserId: jest.fn(async () => {}),
  setUserProperties: jest.fn(async () => {}),
  setAnalyticsCollectionEnabled: jest.fn(async () => {}),
}));
jest.mock('@react-native-firebase/app', () => ({__esModule: true, getApp: jest.fn()}));

// --- Datadog RUM -------------------------------------------------------------
jest.mock('@datadog/mobile-react-native', () => {
  const React = require('react');
  class DatadogProviderConfiguration {
    constructor(clientToken, env, trackingConsent, options) {
      Object.assign(this, {clientToken, env, trackingConsent, ...options});
    }
  }
  return {
    __esModule: true,
    DatadogProvider: ({children}) => React.createElement(React.Fragment, null, children),
    DatadogProviderConfiguration,
    DdRum: {
      addAction: jest.fn(async () => {}),
      startView: jest.fn(async () => {}),
      stopView: jest.fn(async () => {}),
      addError: jest.fn(async () => {}),
    },
    DdLogs: {info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()},
    DdSdkReactNative: {setUserInfo: jest.fn(async () => {}), setTrackingConsent: jest.fn(async () => {})},
    RumActionType: {TAP: 'TAP', SCROLL: 'SCROLL', SWIPE: 'SWIPE', BACK: 'BACK', CUSTOM: 'CUSTOM'},
    ErrorSource: {NETWORK: 'NETWORK', SOURCE: 'SOURCE', CONSOLE: 'CONSOLE', WEBVIEW: 'WEBVIEW', CUSTOM: 'CUSTOM'},
    TrackingConsent: {PENDING: 'pending', GRANTED: 'granted', NOT_GRANTED: 'not_granted'},
  };
});
jest.mock('@datadog/mobile-react-navigation', () => ({
  __esModule: true,
  DdRumReactNavigationTracking: {startTrackingViews: jest.fn(), stopTrackingViews: jest.fn()},
}));

// --- Splash, mDNS, WebView ----------------------------------------------------
jest.mock('react-native-bootsplash', () => ({
  __esModule: true,
  default: {hide: jest.fn(async () => {}), isVisible: jest.fn(async () => false)},
}));

jest.mock('react-native-zeroconf', () => {
  return {
    __esModule: true,
    default: class Zeroconf {
      constructor() {
        this.listeners = {};
      }
      on(event, cb) {
        this.listeners[event] = cb;
        return this;
      }
      scan() {}
      stop() {}
      removeDeviceListeners() {}
    },
  };
});

// --- Keychain / Keystore (in-memory) -------------------------------------------
jest.mock('react-native-keychain', () => {
  const vault = new Map();
  return {
    __esModule: true,
    ACCESSIBLE: {AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AccessibleAfterFirstUnlockThisDeviceOnly'},
    STORAGE_TYPE: {AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth'},
    getGenericPassword: jest.fn(async ({service}) => vault.get(service) ?? false),
    setGenericPassword: jest.fn(async (username, password, {service}) => {
      vault.set(service, {service, username, password});
      return {service, storage: 'mock'};
    }),
    resetGenericPassword: jest.fn(async ({service}) => vault.delete(service)),
    __vault: vault,
  };
});

// --- Sharing (shell native modules) ------------------------------------------
jest.mock('react-native-image-picker', () => ({__esModule: true, launchImageLibrary: jest.fn(async () => ({didCancel: true}))}));
jest.mock('react-native-share', () => ({__esModule: true, default: {open: jest.fn(async () => ({success: true, message: 'ok'}))}}));
jest.mock('@dr.pogodin/react-native-fs', () => ({
  __esModule: true,
  CachesDirectoryPath: '/cache',
  downloadFile: jest.fn(() => ({jobId: 1, promise: Promise.resolve({jobId: 1, statusCode: 200, bytesWritten: 10})})),
  exists: jest.fn(async () => false),
  mkdir: jest.fn(async () => undefined),
  readDir: jest.fn(async () => []),
  unlink: jest.fn(async () => undefined),
  writeFile: jest.fn(async () => undefined),
}));

jest.mock('react-native-webview', () => {
  const React = require('react');
  const {View} = require('react-native');
  // Records every script the app injects (window.__webviewInjected) and forwards onMessage,
  // so tests can drive the page bridge: fireEvent(webview, 'message', {nativeEvent: {data}}).
  const injected = [];
  const WebView = React.forwardRef((props, ref) => {
    React.useImperativeHandle(ref, () => ({injectJavaScript: js => injected.push(js), reload: jest.fn()}));
    return React.createElement(View, {testID: props.testID, accessibilityLabel: props.source?.uri, onMessage: props.onMessage});
  });
  globalThis.__webviewInjected = injected;
  return {__esModule: true, WebView};
});

// --- Re.Pack client + Module Federation runtime --------------------------------
jest.mock('@callstack/repack/client', () => {
  const afterResolve = [];
  return {
    __esModule: true,
    ScriptManager: {
      shared: {
        setStorage: jest.fn(),
        addResolver: jest.fn(),
        on: jest.fn(),
        hooks: {afterResolve: jest.fn(fn => afterResolve.push(fn))},
        __afterResolve: afterResolve,
      },
    },
  };
});

jest.mock('@module-federation/enhanced/runtime', () => ({
  __esModule: true,
  registerRemotes: jest.fn(),
  loadRemote: jest.fn(async () => null),
}));

// The C++ Turbo Module is not linked in Jest: TurboModuleRegistry.get returns null,
// so @threed/native-math reports "unavailable" and tests inject createFakeMath().
