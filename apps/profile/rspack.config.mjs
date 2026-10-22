import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as Repack from '@callstack/repack';
import rspack from '@rspack/core';
import sdk from '@threed/sdk';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const privateKeyPath = path.resolve(__dirname, '../../code-signing.pem');
const publicKeyPath = path.resolve(__dirname, '../../code-signing.pem.pub');

/**
 * Profile mini app — a Module Federation remote built by Re.Pack (Rspack).
 * Output per platform: mf-manifest.json + profile.container.js.bundle (+ chunks),
 * published over the air by scripts/release-miniapp.mjs.
 */
export default Repack.defineRspackConfig(({mode}) => ({
  mode,
  context: __dirname,
  // The container (exposes) is what the shell loads; index.js is an empty stub
  // only because the React Native CLI requires an --entry-file.
  entry: {},
  resolve: {
    ...Repack.getResolveOptions({enablePackageExports: true}),
  },
  output: {
    uniqueName: 'threed-profile',
  },
  module: {
    rules: [
      {
        test: /\.[cm]?[jt]sx?$/,
        use: {loader: '@callstack/repack/babel-swc-loader', parallel: true, options: {}},
        type: 'javascript/auto',
      },
      // Remote assets must travel inside the bundle (the shell binary doesn't have them).
      ...Repack.getAssetTransformRules({inline: true}),
    ],
  },
  plugins: [
    new Repack.RepackPlugin(),
    new Repack.plugins.ModuleFederationPluginV2({
      name: 'profile',
      filename: 'profile.container.js.bundle',
      dts: false,
      exposes: {
        './App': './src/App',
      },
      shared: sdk.getSharedDependencies({eager: false}),
    }),
    // Sign every chunk; the shell verifies with RepackPublicKey before executing.
    new Repack.plugins.CodeSigningPlugin({
      enabled: mode === 'production' && fs.existsSync(privateKeyPath),
      privateKeyPath,
      ...(fs.existsSync(publicKeyPath)
        ? {
            publicKeyPath,
            nativeProjectPaths: {
              ios: path.resolve(__dirname, '../host/ios/ThreeD/Info.plist'),
              android: path.resolve(__dirname, '../host/android/app/src/main/res/values/strings.xml'),
            },
          }
        : {}),
    }),
    new rspack.IgnorePlugin({resourceRegExp: /^@react-native-masked-view/}),
  ],
}));
