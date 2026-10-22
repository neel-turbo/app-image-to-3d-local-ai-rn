import React from 'react';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {act, fireEvent, screen, waitFor} from '@testing-library/react-native';
import {captureModeChanged, uploadStarted, jobUpdated} from '@threed/store';
import {createTestServices, createTestStore, renderWithProviders, sampleJob} from '@test/utils';
import {CaptureScreen} from '../screens/CaptureScreen';
import {HomeScreen} from '../screens/HomeScreen';
import {processShot} from '../features/capture/thunks';

const camera = require('react-native-vision-camera');
const Stack = createNativeStackNavigator();

/** Home and the full-screen camera in one stack, like the app (Main = tabs, Capture = camera). */
async function renderApp(initial: 'Main' | 'Capture', {paired = false, services = createTestServices()} = {}) {
  const store = createTestStore({services, paired});
  const r = await renderWithProviders(
    <Stack.Navigator initialRouteName={initial}>
      <Stack.Screen name="Main" component={HomeScreen} />
      <Stack.Screen name="Capture" component={CaptureScreen} />
    </Stack.Navigator>,
    {store, services, navigation: true},
  );
  return {...r, store, services};
}
const renderHome = (opts?: Parameters<typeof renderApp>[1]) => renderApp('Main', opts);
const renderCamera = (opts?: Parameters<typeof renderApp>[1]) => renderApp('Capture', opts);
/** A photo taken outside the screen under test (e.g. on the camera while Home is shown). */
const shoot = (store: ReturnType<typeof createTestStore>, path = '/shots/1.jpg') => act(async () => void (await store.dispatch(processShot({path}))));

beforeEach(() => {
  camera.__cameraState.hasPermission = true;
  camera.__cameraState.canRequestPermission = false;
  camera.__cameraState.device = {id: 'back'};
  camera.__cameraState.count = 0;
});

describe('Home (shell) — dashboard', () => {
  it('shows the modes, ring-by-ring instructions and capture tips, and opens the full-screen camera', async () => {
    await renderHome();
    expect(screen.queryByTestId('camera-preview')).toBeNull(); // the camera is its own screen now
    expect(screen.getByTestId('instruction-headline')).toHaveTextContent('Ring 1 — eye level · shot 1/12');
    expect(screen.getByTestId('capture-tips')).toHaveTextContent(/soft, even light/);
    await fireEvent.press(screen.getByTestId('instructions-toggle'));
    expect(screen.queryByTestId('capture-tips')).toBeNull();
    expect(screen.getByTestId('gateway-badge')).toHaveTextContent('Mac not paired');
    expect(screen.getByTestId('mode-photogrammetry')).toBeSelected();
    await fireEvent.press(screen.getByTestId('open-camera'));
    expect(await screen.findByTestId('camera-preview')).toBeOnTheScreen();
  });

  it('switches mode from the mode cards', async () => {
    const {store} = await renderHome();
    await fireEvent.press(screen.getByTestId('mode-multi'));
    expect(store.getState().capture.mode).toBe('multi-view');
    expect(screen.getByTestId('mode-multi')).toBeSelected();
    expect(screen.getByTestId('instruction-headline')).toHaveTextContent('Photo 1 of 4 · front');
  });
});

describe('Camera (full screen)', () => {
  it('shows the live camera with the step, mode pill and floating controls', async () => {
    await renderCamera();
    expect(screen.getByTestId('camera-preview')).toBeOnTheScreen();
    expect(screen.getByTestId('instruction-headline')).toHaveTextContent('Ring 1 — eye level · shot 1/12');
    expect(screen.getByTestId('mode-pill')).toHaveTextContent(/Photo set/);
    for (const id of ['capture-close', 'grid-toggle', 'auto-capture-toggle', 'choose-from-gallery', 'shots-thumb']) expect(screen.getByTestId(id)).toBeOnTheScreen();
    expect(screen.getByTestId('shots-count')).toHaveTextContent('0/36');
  });

  it('changes mode from the tooltip menu under the pill', async () => {
    const {store} = await renderCamera();
    expect(screen.queryByTestId('mode-menu')).toBeNull();
    await fireEvent.press(screen.getByTestId('mode-pill'));
    expect(screen.getByTestId('mode-menu')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('mode-option-multi-view'));
    expect(store.getState().capture.mode).toBe('multi-view');
    expect(screen.queryByTestId('mode-menu')).toBeNull();
    expect(screen.getByTestId('mode-pill')).toHaveTextContent(/4 photos AI/);
    expect(screen.getByTestId('shots-count')).toHaveTextContent('0/4');
  });

  it('pops up a Build bubble once there are enough photos', async () => {
    const {store, services} = await renderCamera({paired: true});
    await act(async () => store.dispatch(captureModeChanged('single-image')));
    expect(screen.queryByTestId('build-bubble')).toBeNull();
    await act(async () => fireEvent.press(screen.getByTestId('capture-button')));
    expect(await screen.findByTestId('build-bubble')).toHaveTextContent(/Build 3D · 1 photos/);
    await act(async () => fireEvent.press(screen.getByTestId('build-bubble')));
    await waitFor(() => expect(services.gateway.startBuild).toHaveBeenCalled());
  });

  it('captures a JPEG, analyses it natively and coaches the user', async () => {
    const {store, services} = await renderCamera();
    await fireEvent.press(screen.getByTestId('capture-button'));
    await waitFor(() => expect(store.getState().capture.shots[0]?.status).toBe('accepted'));
    expect(camera.__capturePhotoToFile).toHaveBeenCalledWith({}, {});
    expect(screen.getByTestId('shot-feedback')).toHaveTextContent('Great shot.');
    expect(screen.getByTestId('instruction-headline')).toHaveTextContent(/shot 2\/12/);
    expect(services.gateway.uploadPhoto).not.toHaveBeenCalled(); // nothing leaves the phone until Build
  });

  it('asks for camera permission when needed', async () => {
    camera.__cameraState.hasPermission = false;
    camera.__cameraState.canRequestPermission = true;
    await renderCamera();
    expect(screen.getByTestId('camera-permission')).toBeOnTheScreen();
    expect(screen.getByTestId('capture-button')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('camera-permission-allow'));
    expect(require('react-native-vision-camera').useCameraPermission().requestPermission).toHaveBeenCalled();
  });

  it('handles devices without a camera', async () => {
    camera.__cameraState.device = undefined;
    await renderCamera();
    expect(screen.getByTestId('camera-unavailable')).toBeOnTheScreen();
  });

  it('keeps Build disabled until paired and enough photos are taken', async () => {
    const {store} = await renderHome({paired: true});
    expect(screen.getByTestId('build-button')).toBeDisabled();
    await act(async () => {
      store.dispatch(captureModeChanged('single-image'));
    });
    await shoot(store);
    await waitFor(() => expect(screen.getByTestId('build-button')).toBeEnabled());
    expect(screen.getByTestId('instruction-headline')).toHaveTextContent('Photo ready');
  });

  it('shows live build progress and the result', async () => {
    const {store} = await renderHome({paired: true});
    await act(async () => {
      store.dispatch(uploadStarted({captureId: 'cap-1'}));
      store.dispatch(jobUpdated(sampleJob({state: 'running', progress: 0.42, stage: 'Meshing'})));
    });
    expect(screen.getByTestId('build-running')).toHaveTextContent(/Meshing · 42%/);
    await act(async () => {
      // A status update without a number (gateway: "Saving model") — no NaN%.
      store.dispatch(jobUpdated({...sampleJob({state: 'running', stage: 'Saving model'}), progress: undefined as never}));
    });
    expect(screen.getByTestId('build-progress-label')).toHaveTextContent('Saving model · 42%');
    expect(screen.getByTestId('build-running')).not.toHaveTextContent(/NaN/);
    await act(async () => {
      store.dispatch(jobUpdated(sampleJob({state: 'succeeded', progress: 1, stage: 'Done', modelId: 'm9'})));
    });
    expect(screen.getByTestId('build-succeeded')).toBeOnTheScreen();
  });

  it('asks the local AI for tips once paired and a photo exists', async () => {
    const {services, store} = await renderHome({paired: true});
    await shoot(store);
    await fireEvent.press(await screen.findByTestId('assist-button'));
    expect(await screen.findByTestId('assist-card')).toHaveTextContent(/Ceramic mug/);
    expect(services.gateway.describePhoto).toHaveBeenCalled();
  });

  it('shows the verdict, what to watch out for, and can ask again', async () => {
    const {services, store} = await renderHome({paired: true});
    (services.gateway.describePhoto as jest.Mock).mockResolvedValue({
      objectName: 'Ceramic mug',
      tags: ['mug'],
      tips: ['Lay a patterned cloth under the mug'],
      photogrammetryFriendly: true,
      reason: 'Glossy glaze may leave holes',
      model: 'qwen3.5:4b',
      mode: 'photogrammetry',
      suitability: 'fair',
      issues: ['reflective', 'plain-surface'],
    });
    await shoot(store);
    await fireEvent.press(await screen.findByTestId('assist-button'));
    const card = await screen.findByTestId('assist-card');
    expect(card).toHaveTextContent(/photo set/);
    expect(screen.getByTestId('assist-verdict')).toHaveTextContent('OK for a photo-set model');
    expect(card).toHaveTextContent(/shiny surface/);
    expect(card).toHaveTextContent(/plain table/);
    expect(card).toHaveTextContent(/Glossy glaze may leave holes/);
    await fireEvent.press(screen.getByTestId('assist-again'));
    expect(services.gateway.describePhoto).toHaveBeenCalledTimes(2);
  });
});

describe('Home — choose from gallery', () => {
  it('adds picked photos and shows the object with the background removed', async () => {
    const photoPicker = {pick: jest.fn(async () => ({paths: ['/cache/picked.jpg'], skipped: 1}))};
    const {store} = await renderHome({services: createTestServices({photoPicker})});
    await act(async () => fireEvent.press(screen.getByTestId('choose-from-gallery')));
    await waitFor(() => expect(store.getState().capture.shots).toHaveLength(1));
    expect(store.getState().capture.shots[0]!.path).toBe('/cache/picked.jpg');
    expect(await screen.findByTestId('object-preview')).toHaveTextContent(/BACKGROUND REMOVED/);
    expect(screen.getByTestId('import-note')).toHaveTextContent(/1 photo skipped/);
  });

  it('is disabled once single-photo mode has its photo', async () => {
    const photoPicker = {pick: jest.fn(async () => ({paths: ['/cache/one.jpg'], skipped: 0}))};
    const {store} = await renderHome({services: createTestServices({photoPicker})});
    await act(async () => store.dispatch(captureModeChanged('single-image')));
    expect(screen.getByLabelText('Choose a photo from gallery')).toBeOnTheScreen();
    await act(async () => fireEvent.press(screen.getByTestId('choose-from-gallery')));
    await waitFor(() => expect(screen.getByTestId('choose-from-gallery')).toBeDisabled());
  });
});

describe('Camera — capture guide grid', () => {
  it('shows the thirds grid, the dial and the 3 × 12 photo grid, and moves the next spot as photos are taken', async () => {
    const {store} = await renderCamera();
    expect(screen.getByTestId('thirds-grid')).toBeOnTheScreen();
    expect(screen.getByTestId('guide-dial')).toBeOnTheScreen();
    expect(screen.getByTestId('capture-guide-hint')).toHaveTextContent('Start anywhere. Phone at eye level.');
    expect(screen.getByTestId('guide-row-0')).toContainElement(screen.getByTestId('guide-next-cell'));

    await act(async () => fireEvent.press(screen.getByTestId('capture-button')));
    await waitFor(() => expect(store.getState().capture.shots[0]?.status).toBe('accepted'));
    expect(screen.getByTestId('capture-guide-hint')).toHaveTextContent(/Step about 30° to your right/);
  });

  it('can be turned off, and shows only the framing grid for a single photo', async () => {
    const {store} = await renderCamera();
    await fireEvent.press(screen.getByTestId('grid-toggle'));
    expect(screen.queryByTestId('capture-guide')).toBeNull();
    await fireEvent.press(screen.getByTestId('grid-toggle'));
    await act(async () => store.dispatch(captureModeChanged('single-image')));
    expect(screen.getByTestId('thirds-grid')).toBeOnTheScreen();
    expect(screen.queryByTestId('capture-guide-panel')).toBeNull();
  });
});
