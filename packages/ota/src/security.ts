import {ScriptManager} from '@callstack/repack/client';
import {ROUTES} from '@threed/contracts';

export interface CodeSigningOptions {
  /** 'strict' in release builds, 'lax' while testing OTA in a development build. */
  mode: 'strict' | 'lax';
}

type Locator = {url?: string | ((webpackContext: unknown) => string); absolute?: boolean; verifyScriptSignature?: string; cache?: boolean};

/** Part of the installed app itself (covered by the store's signature), not a file from somewhere else on the phone. */
const isInsideApp = (locator: Locator) => typeof locator.url === 'string' && locator.url.startsWith('file:') && !locator.absolute;

/**
 * Every script that isn't part of the installed app is verified against the RSA
 * public key embedded in it (RepackPublicKey in Info.plist / strings.xml), wherever
 * it comes from. Re.Pack itself checks nothing unless asked, so this must not be a
 * list of addresses to check: an address that isn't on the list would run unchecked.
 */
export function installCodeSigningVerification({mode}: CodeSigningOptions, manager = ScriptManager.shared): void {
  manager.hooks.afterResolve(async args => {
    const locator = args.locator as Locator | undefined;
    if (!locator) return args;
    // Same step Re.Pack does right after this hook; done here so the real address is known.
    if (typeof locator.url === 'function') locator.url = locator.url((args.options as {webpackContext?: unknown} | undefined)?.webpackContext);
    if (isInsideApp(locator)) return args;
    locator.verifyScriptSignature = mode;
    // Released bundles never change under the same address, so caching them is always safe.
    if (locator.url?.includes(`${ROUTES.otaBundles}/`)) locator.cache = true;
    return args;
  });
}
