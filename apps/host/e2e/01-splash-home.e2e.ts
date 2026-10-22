import {by, element, expect, launchToHome, waitFor} from './helpers';

describe('Shell: Splash → Home', () => {
  it('shows the JS splash, then Home with camera and capture instructions', async () => {
    await device.launchApp({newInstance: true, delete: true, permissions: {camera: 'YES'}});
    await expect(element(by.id('splash-screen'))).toBeVisible();
    await waitFor(element(by.id('home-screen'))).toBeVisible().withTimeout(20000);
    await expect(element(by.id('capture-instructions'))).toBeVisible();
    await expect(element(by.id('instruction-headline'))).toHaveText('Ring 1 — eye level · shot 1/12');
    await expect(element(by.id('camera-simulated'))).toBeVisible();
  });

  it('collapses and expands the capture tips', async () => {
    await launchToHome();
    await expect(element(by.id('capture-tips'))).toBeVisible();
    await element(by.id('instructions-toggle')).tap();
    await expect(element(by.id('capture-tips'))).not.toBeVisible();
    await element(by.id('instructions-toggle')).tap();
    await expect(element(by.id('capture-tips'))).toBeVisible();
  });

  it('analyses each shot and advances the ring guidance', async () => {
    await launchToHome();
    await element(by.id('capture-button')).tap();
    await waitFor(element(by.id('shot-feedback'))).toHaveText('Great shot.').withTimeout(5000);
    await expect(element(by.id('instruction-headline'))).toHaveText('Ring 1 — eye level · shot 2/12');
    await element(by.id('capture-button')).tap();
    await expect(element(by.id('shot-1'))).toExist();
  });

  it('guides the framing live and shows the object with the background removed', async () => {
    await launchToHome();
    // Simulators have no camera: the E2E build feeds a well-framed object box.
    await expect(element(by.id('live-guidance-text'))).toHaveText('Looks good — hold still');
    await element(by.id('capture-button')).tap();
    await waitFor(element(by.id('object-preview'))).toBeVisible().withTimeout(5000);
    await expect(element(by.id('shot-0-cutout'))).toExist();
  });

  it('auto-capture takes photos by itself once the framing is steady', async () => {
    await launchToHome();
    await element(by.id('auto-capture-toggle')).tap();
    await waitFor(element(by.id('shot-0'))).toExist().withTimeout(5000);
  });
});
