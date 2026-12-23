import React from 'react';
import {Alert, Linking} from 'react-native';
import {act, fireEvent, screen, waitFor} from '@testing-library/react-native';
import {uploadStarted, jobUpdated} from '@threed/store';
import {createTestServices, createTestStore, renderWithProviders, sampleJob, sampleModel} from '@test/utils';
import GalleryApp from '../App';
import {fetchModels} from '../state/gallerySlice';
import {formatBytes} from '../format';

async function renderGallery({paired = true} = {}) {
  const services = createTestServices();
  services.gateway.models.push(sampleModel({id: 'm2', title: 'Old chair', createdAt: '2026-09-01T00:00:00Z', kind: 'image-to-3d', files: {glb: {sizeBytes: 900, sha256: 'c'.repeat(64)}}}));
  const store = createTestStore({services, paired});
  const r = await renderWithProviders(<GalleryApp />, {store, services, navigation: true});
  return {...r, store, services};
}

describe('3D Gallery mini app', () => {
  it('injects its own reducer into the shell store at runtime', async () => {
    const {store} = await renderGallery();
    expect((store.getState() as any).gallery).toBeDefined();
  });

  it('asks to pair when no Mac is connected', async () => {
    await renderGallery({paired: false});
    expect(screen.getByTestId('gallery-unpaired')).toBeOnTheScreen();
  });

  it('lists every model, newest first, with size and method', async () => {
    await renderGallery();
    expect(await screen.findByTestId('model-card-m1')).toHaveTextContent(/Ceramic mug/);
    expect(screen.getByTestId('model-card-m2')).toHaveTextContent(/Old chair.*900 B.*AI · single photo/);
    const cards = screen.getAllByTestId(/^model-card-/).map(c => c.props.testID);
    expect(cards).toEqual(['model-card-m1', 'model-card-m2']);
  });

  it('opens a model in the 3D viewer and deletes it', async () => {
    const {services, store} = await renderGallery();
    await fireEvent.press(await screen.findByTestId('model-card-m1'));
    expect(await screen.findByTestId('model-title')).toHaveTextContent('Ceramic mug');
    expect(screen.getByTestId('model-viewer').props.accessibilityLabel).toBe('http://192.168.1.20:8787/viewer/m1?ticket=ticket-m1&embed=1');

    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.find(b => b.style === 'destructive')?.onPress?.());
    await fireEvent.press(screen.getByTestId('model-delete'));
    await waitFor(() => expect(services.gateway.deleteModel).toHaveBeenCalledWith(expect.anything(), 'm1'));
    await waitFor(() => expect((store.getState() as any).gallery.models.map((m: any) => m.id)).toEqual(['m2']));
    alert.mockRestore();
  });

  it('explains when the 3D view cannot be opened, and retries', async () => {
    const services = createTestServices();
    services.gateway.modelLinks.mockRejectedValueOnce(new Error('Request timed out'));
    await renderWithProviders(<GalleryApp />, {store: createTestStore({services, paired: true}), services, navigation: true});
    await fireEvent.press(await screen.findByTestId('model-card-m1'));
    expect(await screen.findByTestId('viewer-unavailable')).toHaveTextContent(/Request timed out/);
    await fireEvent.press(screen.getByRole('button', {name: 'Retry'}));
    expect(await screen.findByTestId('model-viewer')).toBeOnTheScreen();
  });

  it('gives AR viewers a ticket for this model, never the pairing token', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const services = createTestServices();
    services.gateway.models.splice(0, 1, sampleModel({files: {glb: {sizeBytes: 9, sha256: 'a'.repeat(64)}, usdz: {sizeBytes: 9, sha256: 'b'.repeat(64)}}}));
    await renderWithProviders(<GalleryApp />, {store: createTestStore({services, paired: true}), services, navigation: true});
    await fireEvent.press(await screen.findByTestId('model-card-m1'));
    await fireEvent.press(await screen.findByTestId('model-ar'));
    await waitFor(() => expect(open).toHaveBeenCalledWith('http://192.168.1.20:8787/api/v1/models/m1/files/usdz?ticket=ticket-m1'));
    expect(JSON.stringify(open.mock.calls)).not.toContain('tok-1');
    open.mockRestore();
  });

  it('views the model from every side, top and underneath, and controls the spin', async () => {
    await renderGallery();
    await fireEvent.press(await screen.findByTestId('model-card-m1'));
    const injected = (globalThis as any).__webviewInjected as string[];
    injected.length = 0;
    const webview = screen.getByTestId('model-viewer');
    const page = (msg: object) => act(async () => fireEvent(webview, 'message', {nativeEvent: {data: JSON.stringify(msg)}}));

    expect(screen.getByTestId('viewer-hint')).toHaveTextContent('Loading the 3D model…');
    await page({type: 'ready'});
    expect(screen.getByTestId('viewer-hint')).toHaveTextContent(/Drag in any direction/);

    for (const id of ['front', 'back', 'left', 'right', 'top', 'bottom', 'three-quarter', 'reset']) {
      await fireEvent.press(screen.getByTestId(`view-${id}`));
    }
    expect(injected).toEqual(
      ['front', 'back', 'left', 'right', 'top', 'bottom', 'three-quarter', 'reset'].map(id => `window.threedViewer && window.threedViewer.view("${id}"); true;`),
    );
    expect(screen.getByRole('button', {name: 'View from the bottom'})).toBeOnTheScreen();

    // Picking a view stops the spin; the switch turns it back on.
    expect(screen.getByTestId('view-autorotate')).toHaveTextContent('Auto-rotate');
    await fireEvent.press(screen.getByTestId('view-autorotate'));
    expect(injected.at(-1)).toBe('window.threedViewer && window.threedViewer.setAutoRotate(true); true;');
    expect(screen.getByTestId('view-autorotate')).toHaveTextContent('Stop spinning');
    // Dragging the model on the page stops it too (the page reports it).
    await page({type: 'autorotate', on: false});
    expect(screen.getByTestId('view-autorotate')).toHaveTextContent('Auto-rotate');
  });

  it('stops the screen scrolling while a finger orbits the model, and shows load errors', async () => {
    await renderGallery();
    await fireEvent.press(await screen.findByTestId('model-card-m1'));
    const webview = screen.getByTestId('model-viewer');
    const page = (msg: object) => act(async () => fireEvent(webview, 'message', {nativeEvent: {data: JSON.stringify(msg)}}));
    expect(screen.getByTestId('model-detail-scroll').props.scrollEnabled).toBe(true);
    await page({type: 'interaction', active: true});
    expect(screen.getByTestId('model-detail-scroll').props.scrollEnabled).toBe(false);
    await page({type: 'interaction', active: false});
    expect(screen.getByTestId('model-detail-scroll').props.scrollEnabled).toBe(true);
    await page('not json' as never);
    await page({type: 'error', message: 'Could not load this model'});
    expect(screen.getByTestId('viewer-error')).toHaveTextContent('Could not load this model');
  });

  it('shows load errors with retry, and refreshes when a build finishes', async () => {
    const services = createTestServices();
    services.gateway.listModels.mockRejectedValueOnce(new Error('Mac asleep'));
    const store = createTestStore({services, paired: true});
    await renderWithProviders(<GalleryApp />, {store, services, navigation: true});
    expect(await screen.findByTestId('gallery-error')).toHaveTextContent(/Mac asleep/);
    await fireEvent.press(screen.getByRole('button', {name: 'Retry'}));
    expect(await screen.findByTestId('model-card-m1')).toBeOnTheScreen();

    const calls = services.gateway.listModels.mock.calls.length;
    await act(async () => {
      store.dispatch(uploadStarted({captureId: 'cap-1'}));
      store.dispatch(jobUpdated(sampleJob({state: 'succeeded', modelId: 'm1'})));
    });
    await waitFor(() => expect(services.gateway.listModels.mock.calls.length).toBe(calls + 1));
  });

  it('fetchModels rejects cleanly when not paired', async () => {
    const store = createTestStore();
    const result = await store.dispatch(fetchModels());
    expect(result.payload).toMatch(/Pair with your Mac/);
  });

  it.each([
    [undefined, '—'],
    [512, '512 B'],
    [2048, '2.0 KB'],
    [15 * 1024 * 1024, '15 MB'],
  ])('formatBytes(%p) = %p', (n, s) => {
    expect(formatBytes(n)).toBe(s);
  });
});

describe('sharing a model', () => {
  async function openModel(services = createTestServices(), modelOver: Partial<ReturnType<typeof sampleModel>> = {}) {
    services.gateway.models.splice(0, services.gateway.models.length, sampleModel({title: 'Ceramic mug #2', ...modelOver}));
    const store = createTestStore({services, paired: true});
    await renderWithProviders(<GalleryApp />, {store, services, navigation: true});
    await fireEvent.press(await screen.findByTestId('model-card-m1'));
    await fireEvent.press(await screen.findByTestId('model-share'));
    return {services, store};
  }

  it('offers the 3D file, the AR file (when there is one), a picture and a link', async () => {
    await openModel(undefined, {files: {glb: {sizeBytes: 9, sha256: 'a'.repeat(64)}, usdz: {sizeBytes: 9, sha256: 'b'.repeat(64)}}});
    expect(screen.getByTestId('share-panel')).toHaveTextContent(/AirDrop, Messages, WhatsApp/);
    for (const id of ['share-glb', 'share-usdz', 'share-image', 'share-link']) expect(screen.getByTestId(id)).toBeOnTheScreen();
  });

  it('shares the GLB file through the share sheet, downloaded with a safe file name', async () => {
    const {services} = await openModel();
    expect(screen.queryByTestId('share-usdz')).toBeNull(); // no USDZ for this model
    await fireEvent.press(screen.getByTestId('share-glb'));
    await waitFor(() =>
      expect(services.share.shareFile).toHaveBeenCalledWith({
        url: 'http://192.168.1.20:8787/api/v1/models/m1/files/glb',
        headers: {authorization: 'Bearer tok-1'},
        filename: 'Ceramic-mug-2.glb',
        mimeType: 'model/gltf-binary',
        title: 'Ceramic mug #2 — 3D model',
        message: 'Ceramic mug #2 — 3D model (GLB)',
      }),
    );
    expect(await screen.findByTestId('share-notice')).toHaveTextContent('3D file shared');
    expect(services.analytics.track).toHaveBeenCalledWith('model_shared', {kind: 'glb', result: 'shared'});
  });

  it('shares a picture of the current view, taken by the viewer page', async () => {
    const {services} = await openModel();
    const webview = screen.getByTestId('model-viewer');
    const page = (msg: object) => act(async () => fireEvent(webview, 'message', {nativeEvent: {data: JSON.stringify(msg)}}));
    await page({type: 'ready'});
    const injected = (globalThis as any).__webviewInjected as string[];
    // The press handler waits for the page's picture, so don't await it before answering.
    const pressing = fireEvent.press(screen.getByTestId('share-image'));
    await waitFor(() => expect(injected.at(-1)).toBe('window.threedViewer && window.threedViewer.snapshot(); true;'));
    await page({type: 'snapshot', data: 'iVBORw0KGgo='});
    await pressing;
    await waitFor(() => expect(services.share.shareImage).toHaveBeenCalledWith({base64: 'iVBORw0KGgo=', filename: 'Ceramic-mug-2.png', title: 'Ceramic mug #2 — 3D model', message: 'Ceramic mug #2'}));
    expect(await screen.findByTestId('share-notice')).toHaveTextContent('Picture shared');
  });

  it('a picture needs the 3D view to be loaded', async () => {
    const {services} = await openModel();
    await fireEvent.press(screen.getByTestId('share-image'));
    expect(await screen.findByTestId('share-notice')).toHaveTextContent('The 3D view is not ready yet.');
    expect(services.share.shareImage).not.toHaveBeenCalled();
  });

  it('shares a view-only link that says where and how long it works, and can stop all links', async () => {
    const {services} = await openModel();
    await fireEvent.press(screen.getByTestId('share-link'));
    await waitFor(() => expect(services.gateway.createShareLink).toHaveBeenCalledWith(expect.objectContaining({token: 'tok-1'}), 'm1', 24));
    const call = services.share.shareLink.mock.calls[0]![0];
    expect(call.url).toBe('http://192.168.1.20:8787/s/share-m1');
    expect(call.message).toMatch(/^Ceramic mug #2: a 3D model you can turn around in your browser\. Open it on the same Wi-Fi as my Mac \(works until .+\)\.$/);
    expect(await screen.findByTestId('share-notice')).toHaveTextContent(/Link shared — it works for 24 hours/);
    await fireEvent.press(screen.getByTestId('share-revoke'));
    await waitFor(() => expect(services.gateway.revokeShareLinks).toHaveBeenCalledWith(expect.anything(), 'm1'));
    expect(await screen.findByTestId('share-notice')).toHaveTextContent(/Links stopped/);
  });

  it('says nothing when the share sheet is dismissed, and shows download errors', async () => {
    const services = createTestServices();
    services.share.shareFile.mockResolvedValueOnce('dismissed').mockRejectedValueOnce(new Error("Couldn't download the model from your Mac (HTTP 500)."));
    await openModel(services);
    await fireEvent.press(screen.getByTestId('share-glb'));
    await waitFor(() => expect(services.share.shareFile).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('share-notice')).toBeNull();
    await fireEvent.press(screen.getByTestId('share-glb'));
    expect(await screen.findByTestId('share-notice')).toHaveTextContent(/HTTP 500/);
  });

  it('on an older shell without the share module: link only, through React Native Share', async () => {
    const {Share} = require('react-native');
    const coreShare = jest.spyOn(Share, 'share').mockResolvedValue({action: Share.sharedAction});
    const services = createTestServices({share: null});
    await openModel(services);
    expect(screen.queryByTestId('share-glb')).toBeNull();
    expect(screen.queryByTestId('share-image')).toBeNull();
    await fireEvent.press(screen.getByTestId('share-link'));
    await waitFor(() => expect(coreShare).toHaveBeenCalledWith(expect.objectContaining({url: 'http://192.168.1.20:8787/s/share-m1'}), expect.anything()));
    coreShare.mockRestore();
  });

  it('on a shell that can share nothing, there is no Share button', async () => {
    const services = createTestServices({share: null});
    delete (services.gateway as any).createShareLink;
    services.gateway.models.splice(0, 1, sampleModel());
    const store = createTestStore({services, paired: true});
    await renderWithProviders(<GalleryApp />, {store, services, navigation: true});
    await fireEvent.press(await screen.findByTestId('model-card-m1'));
    expect(screen.queryByTestId('model-share')).toBeNull();
  });
});

describe('viewer WebView stays on the gateway', () => {
  const {sameOrigin} = require('../screens/ModelViewer') as typeof import('../screens/ModelViewer');
  it('allows the gateway origin only', () => {
    const page = 'http://192.168.1.20:8787/viewer/m1?token=t&embed=1';
    expect(sameOrigin('http://192.168.1.20:8787/api/v1/models/m1/files/glb', page)).toBe(true);
    expect(sameOrigin('http://192.168.1.20:9999/x', page)).toBe(false);
    expect(sameOrigin('https://evil.example/phish', page)).toBe(false);
    expect(sameOrigin('javascript:alert(1)', page)).toBe(false);
  });
});

describe('intent:// links from the 3D page', () => {
  const {openIntentUri, sceneViewerIntent} = require('../sceneViewer') as typeof import('../sceneViewer');
  afterEach(() => jest.restoreAllMocks());

  it('opens Scene Viewer only', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await openIntentUri(sceneViewerIntent('http://10.0.0.2:8787/m.glb'));
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/arvr\.google\.com\/scene-viewer\//));
    open.mockClear();
    for (const uri of [
      'intent://arvr.google.com/scene-viewer/1.0?file=x#Intent;S.browser_fallback_url=https%3A%2F%2Fevil.example;end;',
      'intent://arvr.google.com/scene-viewer/1.0?file=x#Intent;S.browser_fallback_url=tel%3A911;end;',
      'intent://evil.example/#Intent;scheme=https;S.browser_fallback_url=https%3A%2F%2Farvr.google.com%2F;end;',
      'intent:#Intent;action=android.intent.action.CALL;end;',
    ]) {
      await openIntentUri(uri);
    }
    expect(open).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(4);
  });
});

describe('AR that closes straight away', () => {
  const {AppState} = require('react-native');
  const {watchQuickReturn, QUICK_RETURN_MS} = require('../sceneViewer') as typeof import('../sceneViewer');
  let emit: (s: string) => void;
  beforeEach(() => {
    jest.spyOn(AppState, 'addEventListener').mockImplementation((...args: unknown[]) => {
      emit = args[1] as (s: string) => void;
      return {remove: jest.fn()};
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('explains when the AR viewer comes back within seconds (it crashed)', () => {
    let t = 0;
    const onQuick = jest.fn();
    watchQuickReturn(onQuick, () => t);
    emit('background');
    t = 1500;
    emit('active');
    expect(onQuick).toHaveBeenCalledTimes(1);
  });

  it('stays quiet after a normal AR session', () => {
    let t = 0;
    const onQuick = jest.fn();
    watchQuickReturn(onQuick, () => t);
    emit('background');
    t = QUICK_RETURN_MS + 30_000;
    emit('active');
    expect(onQuick).not.toHaveBeenCalled();
  });
});
