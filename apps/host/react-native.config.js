// Re.Pack replaces Metro for `react-native start` and `react-native bundle`.
module.exports = {
  commands: require('@callstack/repack/commands'),
  project: {
    ios: {automaticPodsInstallation: false},
  },
  // Firebase disabled: keep the npm packages but don't link the native SDKs. Delete these to re-enable.
  dependencies: {
    '@react-native-firebase/app': {platforms: {ios: null, android: null}},
    '@react-native-firebase/analytics': {platforms: {ios: null, android: null}},
  },
};
