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

/**
 * Oldest mini app versions this shell runs. A signature never expires, so anyone
 * able to answer for the Mac could serve an old, validly signed bundle; raise the
 * number here whenever a release fixes something that must not come back.
 */
export const MINI_APP_MIN_VERSIONS: Record<MiniAppName, string> = {
  profile: '1.0.0',
  gallery: '1.2.0', // before 1.2 the pairing token was part of the addresses given to AR viewers
};
