import {Platform} from 'react-native';
import hostPackage from '../package.json';

/**
 * Build-time configuration. Values come from environment variables that Re.Pack
 * inlines with rspack.DefinePlugin (see rspack.config.mjs), e.g.
 *   THREED_DATADOG_CLIENT_TOKEN=pub... pnpm --filter @threed/host bundle:ios
 */
export const config = {
  hostVersion: hostPackage.version as string,
  platform: (Platform.OS === 'ios' ? 'ios' : 'android') as 'ios' | 'android',
  /** Detox builds: simulated camera + fake math so flows run on simulators. */
  e2e: process.env.THREED_E2E === '1',
  /** Optional default gateway (skips discovery), e.g. "http://192.168.1.20:8787" */
  defaultGatewayUrl: process.env.THREED_GATEWAY_URL || null,
  /** Load mini apps from rspack dev servers in development. Set THREED_OTA_IN_DEV=1 to test OTA in dev. */
  useDevServers: __DEV__ && process.env.THREED_OTA_IN_DEV !== '1',
  /** Android emulator reaches the Mac's localhost via adb reverse; physical devices need the Mac IP. */
  devServerHost: process.env.THREED_DEV_SERVER_HOST || 'localhost',
  datadog: {
    clientToken: process.env.THREED_DATADOG_CLIENT_TOKEN || undefined,
    applicationId: process.env.THREED_DATADOG_APPLICATION_ID || undefined,
    env: process.env.THREED_DATADOG_ENV || (__DEV__ ? 'dev' : 'prod'),
    site: process.env.THREED_DATADOG_SITE || 'US1',
  },
  firebaseEnabled: process.env.THREED_FIREBASE !== '0',
};
