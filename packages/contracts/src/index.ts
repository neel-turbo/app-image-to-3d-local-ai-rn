export * from './api';
export * from './ota';

/** Mini apps the shell knows how to host. Keep in sync with apps/<name>/rspack.config.mjs. */
export const MINI_APPS = ['profile', 'gallery'] as const;
export type MiniAppName = (typeof MINI_APPS)[number];

/** Module each mini app exposes through Module Federation. */
export const MINI_APP_EXPOSED_MODULE = './App';

/** Dev-server ports used by `pnpm start` (rspack dev servers). */
export const MINI_APP_DEV_PORTS: Record<MiniAppName, number> = {
  profile: 9001,
  gallery: 9002,
};
