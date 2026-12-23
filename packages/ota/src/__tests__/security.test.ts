import {ScriptManager} from '@callstack/repack/client';
import {installCodeSigningVerification} from '..';

describe('code signing verification hook', () => {
  const install = (mode: 'strict' | 'lax' = 'strict') => {
    const shared = ScriptManager.shared as unknown as {__afterResolve: Array<(a: any) => Promise<any>>};
    shared.__afterResolve.length = 0;
    installCodeSigningVerification({mode});
    return async (locator: object, options?: object) => (await shared.__afterResolve[0]!({options, locator})).locator;
  };

  it('checks and caches released bundles', async () => {
    const resolve = install();
    expect(await resolve({url: 'http://mac:8787/ota/bundles/profile/1.0.0/ios/profile.container.js.bundle'})).toMatchObject({verifyScriptSignature: 'strict', cache: true});
  });

  it.each([
    'http://evil.example/profile.container.js.bundle',
    'http://mac:8787/other/profile.container.js.bundle',
    'https://evil.example/OTA/bundles/x.bundle',
    'http://mac:8787/ota/%62undles/profile/x.bundle',
    'content://some.app/x.bundle',
  ])('checks code from any other address too: %s', async url => {
    expect((await install()({url})).verifyScriptSignature).toBe('strict');
  });

  it('checks addresses that are functions, and files outside the app', async () => {
    const resolve = install();
    const viaFunction = await resolve({url: (ctx: {p: string}) => `${ctx.p}chunk.bundle`}, {webpackContext: {p: 'http://evil.example/'}});
    expect(viaFunction).toMatchObject({url: 'http://evil.example/chunk.bundle', verifyScriptSignature: 'strict'});
    expect((await resolve({url: 'file:///sdcard/Download/x.bundle', absolute: true})).verifyScriptSignature).toBe('strict');
    expect((await resolve({})).verifyScriptSignature).toBe('strict');
  });

  it("leaves the app's own chunks alone: the store's signature covers them", async () => {
    expect((await install()({url: 'file:///settings.chunk.bundle'})).verifyScriptSignature).toBeUndefined();
  });
});
