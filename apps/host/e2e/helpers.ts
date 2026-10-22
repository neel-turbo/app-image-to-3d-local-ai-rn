import {by, element, expect, waitFor} from 'detox';

export const SPLASH_TIMEOUT = 20000;

/** Launch and wait until the Splash bootstrap (hydrate -> discover -> OTA) lands on Home. */
export async function launchToHome(opts: {delete?: boolean; newInstance?: boolean} = {}) {
  await device.launchApp({newInstance: opts.newInstance ?? true, delete: opts.delete ?? false, permissions: {camera: 'YES'}});
  await waitFor(element(by.id('home-screen'))).toBeVisible().withTimeout(SPLASH_TIMEOUT);
}

export async function openTab(tab: 'home' | 'gallery' | 'profile') {
  await element(by.id(`tab-${tab}`)).tap();
}

export async function scrollTo(scrollViewId: string, targetId: string) {
  await waitFor(element(by.id(targetId)))
    .toBeVisible()
    .whileElement(by.id(scrollViewId))
    .scroll(250, 'down');
}

export {by, element, expect, waitFor};
