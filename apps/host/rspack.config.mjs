import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as Repack from '@callstack/repack';
import rspack from '@rspack/core';
import sdk from '@threed/sdk';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Env vars inlined into the shell at build time (see src/config.ts). */
const INLINED_ENV = [
  'THREED_E2E',
  'THREED_GATEWAY_URL',
  'THREED_OTA_IN_DEV',
  'THREED_DEV_SERVER_HOST',
  'THREED_DATADOG_CLIENT_TOKEN',
  'THREED_DATADOG_APPLICATION_ID',
  'THREED_DATADOG_ENV',
  'THREED_DATADOG_SITE',
  'THREED_FIREBASE',
];

/**
 * Shell (host) — Splash + Home are bundled here; Profile and Gallery are
 * Module Federation remotes registered at runtime by @threed/ota.
 */
export default Repack.defineRspackConfig(({mode}) => ({
  mode,
  context: __dirname,
  entry: './index.js',
  // Optional requires wrapped in try/catch (we don't use frame-processor worklets).
  ignoreWarnings: [
    {module: /react-native-nitro-modules[\\/]src[\\/]worklets/},
    {module: /react-native-vision-camera[\\/]src[\\/]third-party/},
  ],
  resolve: {
    ...Repack.getResolveOptions({enablePackageExports: true}),
  },
  output: {
    uniqueName: 'threed-host',
  },
  module: {
    rules: [
      {
        test: /\.[cm]?[jt]sx?$/,
        use: {loader: '@callstack/repack/babel-swc-loader', parallel: true, options: {}},
        type: 'javascript/auto',
      },
      ...Repack.getAssetTransformRules(),
    ],
  },
  plugins: [
    new Repack.RepackPlugin(),
    new Repack.plugins.ModuleFederationPluginV2({
      name: 'host',
      dts: false,
      // Remotes are registered at runtime from the OTA manifest (registerRemotes).
      remotes: {},
      shared: sdk.getSharedDependencies({eager: true}),
    }),
    new rspack.DefinePlugin(
      Object.fromEntries(INLINED_ENV.map(key => [`process.env.${key}`, JSON.stringify(process.env[key] ?? '')])),
    ),
    // optional peer of @react-navigation/elements
    new rspack.IgnorePlugin({resourceRegExp: /^@react-native-masked-view/}),
  ],
}));
