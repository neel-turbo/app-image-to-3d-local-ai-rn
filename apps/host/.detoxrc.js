/**
 * Detox end-to-end tests run against RELEASE builds of the shell, so the mini
 * apps are really downloaded over the air from the gateway, signature-checked
 * and executed — exactly like production.
 *
 * One-time:   pnpm keys:codesign && pnpm release:miniapp --all
 * Every run:  pnpm gateway:mock   (in another terminal)
 *             pnpm e2e:build:ios && pnpm e2e:test:ios
 */
const env = 'THREED_E2E=1 THREED_GATEWAY_URL=http://localhost:8787 THREED_FIREBASE=0';

/** @type {Detox.DetoxConfig} */
module.exports = {
  testRunner: {
    args: {$0: 'jest', config: 'e2e/jest.config.js'},
    jest: {setupTimeout: 180000},
  },
  apps: {
    'ios.release': {
      type: 'ios.app',
      binaryPath: 'ios/build/Build/Products/Release-iphonesimulator/ThreeD.app',
      build: `${env} xcodebuild -workspace ios/ThreeD.xcworkspace -scheme ThreeD -configuration Release -sdk iphonesimulator -derivedDataPath ios/build -quiet`,
    },
    'android.release': {
      type: 'android.apk',
      binaryPath: 'android/app/build/outputs/apk/release/app-release.apk',
      testBinaryPath: 'android/app/build/outputs/apk/androidTest/release/app-release-androidTest.apk',
      build: `cd android && ${env} ./gradlew assembleRelease assembleAndroidTest -DtestBuildType=release && cd ..`,
      // the emulator reaches the Mac gateway through localhost:8787
      reversePorts: [8787],
    },
  },
  devices: {
    simulator: {type: 'ios.simulator', device: {type: 'iPhone 16'}},
    emulator: {type: 'android.emulator', device: {avdName: 'Pixel_8_API_35'}},
  },
  configurations: {
    'ios.sim.release': {device: 'simulator', app: 'ios.release'},
    'android.emu.release': {device: 'emulator', app: 'android.release'},
  },
  artifacts: {rootDir: '../../artifacts', plugins: {screenshot: 'failing', log: 'failing'}},
};
