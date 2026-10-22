import {pairingCode, otaVersion} from './gateway';
import {by, element, expect, launchToHome, openTab, scrollTo, waitFor} from './helpers';

const platform = () => (device.getPlatform() === 'ios' ? 'ios' : 'android') as 'ios' | 'android';

describe('Profile mini app (downloaded over the air)', () => {
  beforeAll(async () => {
    await device.launchApp({newInstance: true, delete: true, permissions: {camera: 'YES'}});
    await waitFor(element(by.id('home-screen'))).toBeVisible().withTimeout(20000);
  });

  it('loads the signed Profile bundle from the gateway', async () => {
    await openTab('profile');
    await waitFor(element(by.id('profile-screen'))).toBeVisible().withTimeout(20000);
  });

  it('runs the C++ Turbo Module inside the shell binary', async () => {
    await scrollTo('profile-screen', 'about-native-core');
    await expect(element(by.id('about-native-core'))).toHaveText('Native math core: threed-math/1.1.0');
  });

  it('shows the OTA version the gateway served', async () => {
    const version = await otaVersion('profile', platform());
    await scrollTo('profile-screen', 'ota-profile');
    await expect(element(by.text(new RegExp(String(version).replace(/\./g, '\\.')) as unknown as string))).toExist();
  });

  it('saves the name and keeps it after a restart', async () => {
    await element(by.id('profile-screen')).scrollTo('top');
    await element(by.id('profile-name-input')).replaceText('Ada Lovelace');
    await element(by.id('profile-save')).tap();
    await expect(element(by.id('profile-display-name'))).toHaveText('Ada Lovelace');

    await launchToHome({newInstance: true});
    await openTab('profile');
    await waitFor(element(by.id('profile-display-name'))).toHaveText('Ada Lovelace').withTimeout(20000);
  });

  it('pairs with the Mac using the 6-digit code', async () => {
    await scrollTo('profile-screen', 'connection-code-input');
    await element(by.id('connection-url-input')).replaceText('localhost:8787');
    await element(by.id('connection-code-input')).replaceText(await pairingCode());
    await element(by.id('connection-pair')).tap();
    await waitFor(element(by.id('connection-forget'))).toBeVisible().withTimeout(10000);
  });
});
