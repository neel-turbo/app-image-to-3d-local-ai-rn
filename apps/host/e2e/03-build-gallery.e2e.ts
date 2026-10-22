import {pairingCode} from './gateway';
import {by, element, expect, launchToHome, openTab, scrollTo, waitFor} from './helpers';

describe('Capture → build on the Mac → 3D Gallery mini app', () => {
  beforeAll(async () => {
    await device.launchApp({newInstance: true, delete: true, permissions: {camera: 'YES'}});
    await waitFor(element(by.id('home-screen'))).toBeVisible().withTimeout(20000);
    // pair first
    await openTab('profile');
    await waitFor(element(by.id('profile-screen'))).toBeVisible().withTimeout(20000);
    await scrollTo('profile-screen', 'connection-code-input');
    await element(by.id('connection-url-input')).replaceText('localhost:8787');
    await element(by.id('connection-code-input')).replaceText(await pairingCode());
    await element(by.id('connection-pair')).tap();
    await waitFor(element(by.id('connection-forget'))).toBeVisible().withTimeout(10000);
    await openTab('home');
  });

  it('builds a model from a single photo with live progress', async () => {
    await expect(element(by.id('gateway-badge'))).toHaveText('Mac connected');
    await element(by.id('mode-single')).tap();
    await element(by.id('capture-button')).tap();
    // The local AI judges this photo for single-photo 3D (mock gateway: canned, validated answer).
    await waitFor(element(by.id('assist-button'))).toBeVisible().whileElement(by.id('home-screen')).scroll(200, 'down');
    await element(by.id('assist-button')).tap();
    await waitFor(element(by.id('assist-verdict'))).toBeVisible().withTimeout(15000);
    await expect(element(by.id('assist-verdict'))).toHaveText('OK for a single-photo model');
    await waitFor(element(by.id('build-button'))).toBeVisible().whileElement(by.id('home-screen')).scroll(300, 'down');
    await element(by.id('build-button')).tap();
    await waitFor(element(by.id('build-succeeded'))).toBeVisible().withTimeout(60000);
  });

  it('shows the new model in the Gallery and opens the 3D viewer', async () => {
    await element(by.text('Open Gallery')).tap();
    await waitFor(element(by.id('gallery-list'))).toBeVisible().withTimeout(20000);
    await element(by.id(/^model-card-/ as unknown as string)).atIndex(0).tap();
    await waitFor(element(by.id('model-viewer'))).toBeVisible().withTimeout(10000);
    await expect(element(by.id('model-ar'))).toBeVisible();
  });

  it('turns the model to any side, including the top and underneath', async () => {
    await waitFor(element(by.id('viewer-hint'))).toHaveText('Drag in any direction to orbit · pinch to zoom · two fingers to move').withTimeout(30000);
    for (const view of ['front', 'back', 'left', 'right', 'top', 'bottom', 'three-quarter', 'reset']) await element(by.id(`view-${view}`)).tap();
    await element(by.id('view-autorotate')).tap();
    await expect(element(by.id('view-autorotate'))).toHaveLabel('Stop spinning');
  });

  it('shares the model as a link and as a file (share sheet stubbed in E2E builds)', async () => {
    await waitFor(element(by.id('model-share'))).toBeVisible().whileElement(by.id('model-detail-scroll')).scroll(200, 'down');
    await element(by.id('model-share')).tap();
    await element(by.id('share-link')).tap();
    await waitFor(element(by.id('share-notice'))).toHaveText('Link shared — it works for 24 hours on your Wi-Fi').withTimeout(10000);
    await element(by.id('share-glb')).tap();
    await waitFor(element(by.id('share-notice'))).toHaveText('3D file shared').withTimeout(10000);
  });

  it('survives relaunch offline-first: gallery still opens from cached bundles', async () => {
    await launchToHome({newInstance: true});
    await openTab('gallery');
    await waitFor(element(by.id('gallery-list'))).toBeVisible().withTimeout(20000);
  });
});
