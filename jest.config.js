/**
 * One Jest run for the whole monorepo (`pnpm test`), split into projects so
 * each package keeps its own environment. `--selectProjects <name>` runs one.
 */
const path = require('path');

const RN_TRANSFORM_IGNORE = [
  'node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-navigation|react-native-.*|@datadog|@react-native-firebase|@callstack|@module-federation|test-renderer|immer|@reduxjs|redux|reselect|react-redux|@testing-library|lucide-react-native)/)',
];

const rnProject = (name, dir) => ({
  displayName: name,
  preset: '@react-native/jest-preset',
  rootDir: path.join(__dirname, dir),
  testMatch: ['<rootDir>/**/__tests__/**/*.test.[jt]s?(x)'],
  testPathIgnorePatterns: ['/node_modules/', '/e2e/', '/android/', '/ios/', '/build/'],
  transformIgnorePatterns: RN_TRANSFORM_IGNORE,
  // Each project's rootDir is its package folder, so point babel-jest at the
  // repo-root babel.config.js explicitly (it also has to transform Flow in RN).
  transform: {
    '^.+\\.(js|jsx|ts|tsx|mjs|cjs)$': ['babel-jest', {configFile: path.join(__dirname, 'babel.config.js')}],
    '^.+\\.(bmp|gif|jpg|jpeg|mp4|png|psd|svg|webp)$': require.resolve('@react-native/jest-preset/jest/assetFileTransformer.js'),
  },
  setupFiles: [path.join(__dirname, 'jest/setup.native.js')],
  setupFilesAfterEnv: [path.join(__dirname, 'jest/setup.after-env.js')],
  moduleNameMapper: {
    // stub images (logo) for component tests
    '\\.(png|jpg|jpeg)$': path.join(__dirname, 'jest/fileStub.js'),
    '^@test/utils$': path.join(__dirname, 'jest/test-utils.tsx'),
    // Workspace packages resolve to source (one module instance across the repo, like MF singletons).
    '^@threed/(contracts|theme|ui|store|analytics|ota|local-link|native-math|native-vision)$': path.join(__dirname, 'packages/$1/src/index.ts'),
  },
  clearMocks: true,
});

const nodeProject = (name, dir, extra = {}) => ({
  displayName: name,
  testEnvironment: 'node',
  rootDir: path.join(__dirname, dir),
  testMatch: ['<rootDir>/**/__tests__/**/*.test.[jt]s?(x)', '<rootDir>/test/**/*.test.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
  transform: {
    '^.+\\.[jt]sx?$': [
      'babel-jest',
      {
        configFile: false,
        babelrc: false,
        presets: [['@babel/preset-env', {targets: {node: 'current'}}], '@babel/preset-typescript'],
      },
    ],
  },
  clearMocks: true,
  ...extra,
});

module.exports = {
  testTimeout: 20000,
  projects: [
    nodeProject('contracts', 'packages/contracts'),
    nodeProject('sdk', 'packages/sdk'),
    rnProject('theme', 'packages/theme'),
    rnProject('ui', 'packages/ui'),
    rnProject('store', 'packages/store'),
    rnProject('analytics', 'packages/analytics'),
    rnProject('ota', 'packages/ota'),
    rnProject('local-link', 'packages/local-link'),
    rnProject('native-math', 'packages/native-math'),
    rnProject('native-vision', 'packages/native-vision'),
    rnProject('host', 'apps/host'),
    rnProject('profile', 'apps/profile'),
    rnProject('gallery', 'apps/gallery'),
    nodeProject('gateway', 'gateway', {
      // A few of Fastify's transitive deps ship ESM-only builds.
      transformIgnorePatterns: ['node_modules/(?!(content-disposition|@threed)/)'],
      moduleNameMapper: {'^@threed/contracts$': path.join(__dirname, 'packages/contracts/src/index.ts')},
    }),
  ],
  collectCoverageFrom: [
    'packages/*/src/**/*.{ts,tsx}',
    'apps/*/src/**/*.{ts,tsx}',
    'gateway/src/**/*.ts',
    '!**/__tests__/**',
  ],
};
