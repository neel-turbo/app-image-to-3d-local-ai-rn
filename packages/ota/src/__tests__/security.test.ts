import {ScriptManager} from '@callstack/repack/client';
import {installCodeSigningVerification} from '..';

describe('code signing verification hook', () => {
  it('forces signature checks and caching only for OTA bundle URLs', async () => {
    const shared = ScriptManager.shared as unknown as {__afterResolve: Array<(a: any) => Promise<any>>};
    shared.__afterResolve.length = 0;
    installCodeSigningVerification({isOtaUrl: url => url.includes('/ota/bundles/'), mode: 'strict'});
    const hook = shared.__afterResolve[0]!;

    const ota = await hook({locator: {url: 'http://mac:8787/ota/bundles/profile/1.0.0/ios/profile.container.js.bundle'}});
    expect(ota.locator).toMatchObject({verifyScriptSignature: 'strict', cache: true});

    const other = await hook({locator: {url: 'http://localhost:9001/ios/profile.container.js.bundle'}});
    expect(other.locator.verifyScriptSignature).toBeUndefined();
  });
});
