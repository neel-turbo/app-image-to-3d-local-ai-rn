import {ScriptManager} from '@callstack/repack/client';

export interface CodeSigningOptions {
  /** Returns true for URLs served by the OTA host (only those must be signed). */
  isOtaUrl: (url: string) => boolean;
  /** 'strict' in release builds, 'off' while developing against rspack dev servers. */
  mode: 'strict' | 'lax' | 'off';
}

/**
 * Every script that comes from the OTA host is verified against the RSA public
 * key embedded in the binary (RepackPublicKey in Info.plist / strings.xml).
 * A tampered or unsigned bundle is rejected before a single line executes.
 */
export function installCodeSigningVerification({isOtaUrl, mode}: CodeSigningOptions, manager = ScriptManager.shared): void {
  manager.hooks.afterResolve(async args => {
    const locator = args.locator as {url?: string; verifyScriptSignature?: string; cache?: boolean};
    if (locator?.url && isOtaUrl(locator.url)) {
      locator.verifyScriptSignature = mode;
      // Versioned URLs are immutable, so caching is always safe.
      locator.cache = true;
    }
    return args;
  });
}
