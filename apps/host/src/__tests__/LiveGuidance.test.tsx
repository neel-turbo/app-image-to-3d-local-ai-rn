import React from 'react';
import {Platform} from 'react-native';
import {act, fireEvent, screen, waitFor} from '@testing-library/react-native';
import {__setVisionForTests, fakeLiveObject, type ThreeDVision} from '@threed/native-vision';
import {createTestServices, createTestStore, renderWithProviders} from '@test/utils';
import {CameraPanel} from '../features/capture/CameraPanel';
import {HomeScreen} from '../screens/HomeScreen';

const camera = require('react-native-vision-camera');

/** Lays out the preview at the mock's view size (300x400 points). */
async function layoutPreview() {
  await fireEvent(screen.getByTestId('camera-preview'), 'layout', {nativeEvent: {layout: {x: 0, y: 0, width: 300, height: 400}}});
}

beforeEach(() => {
  camera.__cameraState.hasPermission = true;
  camera.__cameraState.device = {id: 'back'};
  camera.__cameraState.count = 0;
  camera.__cameraState.onObjectsScanned = undefined;
  jest.useFakeTimers({doNotFake: ['nextTick', 'setImmediate']});
});
afterEach(() => {
  jest.useRealTimers();
  __setVisionForTests(undefined);
});

describe('live object guidance — iOS (AVFoundation salient objects via VisionCamera)', () => {
  const scan = async (box: {x: number; y: number; width: number; height: number}) => {
    await act(async () => {
      camera.__cameraState.onObjectsScanned([{type: 'salient-object', boundingBox: box}]);
    });
  };

  it('attaches the object output, draws the box and coaches until the framing is good', async () => {
    const onCaptured = jest.fn();
    await renderWithProviders(<CameraPanel active onCaptured={onCaptured} />);
    await layoutPreview();
    expect(camera.__cameraState.lastOutputs).toHaveLength(2); // photo + salient-object output
    expect(screen.getByTestId('live-guidance-text')).toHaveTextContent('Point the camera at your object');
    expect(screen.queryByTestId('object-box', {includeHiddenElements: true})).toBeNull();

    await scan({x: 0.45, y: 0.45, width: 0.1, height: 0.1});
    expect(screen.getByTestId('live-guidance-text')).toHaveTextContent('Move closer');
    expect(screen.getByTestId('object-box', {includeHiddenElements: true})).toBeOnTheScreen();

    await act(async () => void jest.advanceTimersByTime(200)); // past the 8 fps throttle
    await scan({x: 0.3, y: 0.3, width: 0.4, height: 0.4});
    await act(async () => void jest.advanceTimersByTime(200));
    await scan({x: 0.3, y: 0.3, width: 0.4, height: 0.4});
    expect(screen.getByTestId('live-guidance-text')).toHaveTextContent('Looks good — hold still');
    expect(screen.getByTestId('capture-button').props.accessibilityLabel).toBe('Take photo — framing looks good');

    // The shot carries the live box as a hint for the cut-out.
    await fireEvent.press(screen.getByTestId('capture-button'));
    await waitFor(() => expect(onCaptured).toHaveBeenCalled());
    const [, hint] = onCaptured.mock.calls[0]!;
    expect(hint.width).toBeGreaterThan(0.3);
  });

  it('forgets the object when the detector stops reporting it', async () => {
    await renderWithProviders(<CameraPanel active onCaptured={jest.fn()} />);
    await layoutPreview();
    await scan({x: 0.3, y: 0.3, width: 0.4, height: 0.4});
    expect(screen.getByTestId('object-box', {includeHiddenElements: true})).toBeOnTheScreen();
    await act(async () => void jest.advanceTimersByTime(800));
    expect(screen.queryByTestId('object-box', {includeHiddenElements: true})).toBeNull();
    expect(screen.getByTestId('live-guidance-text')).toHaveTextContent('Point the camera at your object');
  });

  it('auto-capture shoots once the framing has been good and steady', async () => {
    const onCaptured = jest.fn();
    await renderWithProviders(<CameraPanel active autoCapture onCaptured={onCaptured} />);
    await layoutPreview();
    for (let i = 0; i < 10; i++) {
      await scan({x: 0.3, y: 0.3, width: 0.4, height: 0.4});
      await act(async () => void jest.advanceTimersByTime(150));
    }
    await waitFor(() => expect(onCaptured).toHaveBeenCalledTimes(1)); // cooldown prevents a burst
    expect(screen.getByTestId('live-guidance-text')).toHaveTextContent('Hold still — taking the photo…');
  });

  it('auto-capture also fires when the box never changes (still phone / simulator)', async () => {
    const onCaptured = jest.fn();
    await renderWithProviders(<CameraPanel active simulated autoCapture onCaptured={onCaptured} />);
    expect(screen.getByTestId('live-guidance-text')).toHaveTextContent('Hold still — taking the photo…');
    await act(async () => void jest.advanceTimersByTime(1000));
    await waitFor(() => expect(onCaptured).toHaveBeenCalledTimes(1));
    await act(async () => void jest.advanceTimersByTime(1000)); // cooldown (1.8 s) not over yet
    expect(onCaptured).toHaveBeenCalledTimes(1);
    await act(async () => void jest.advanceTimersByTime(1200));
    await waitFor(() => expect(onCaptured).toHaveBeenCalledTimes(2));
  });

  it('can be switched off', async () => {
    await renderWithProviders(<CameraPanel active liveGuidance={false} onCaptured={jest.fn()} />);
    expect(screen.queryByTestId('object-guide')).toBeNull();
    expect(camera.__cameraState.lastOutputs).toHaveLength(1);
  });
});

describe('live object guidance — Android (ML Kit camera output from @threed/native-vision)', () => {
  it('converts ML Kit camera-space corners to the preview and coaches', async () => {
    const restore = jest.replaceProperty(Platform, 'OS', 'android');
    let onObjects: ((o: unknown[]) => void) | undefined;
    __setVisionForTests({
      subjectEngine: 'mlkit',
      hasObjectDetectorOutput: true,
      createObjectDetectorOutput: (options: {onObjects: (o: unknown[]) => void}) => {
        onObjects = options.onObjects;
        return {kind: 'mlkit-output', dispose: jest.fn()};
      },
    } as unknown as ThreeDVision);
    try {
      await renderWithProviders(<CameraPanel active onCaptured={jest.fn()} />);
      await layoutPreview();
      expect(camera.__cameraState.lastOutputs).toEqual([expect.anything(), expect.objectContaining({kind: 'mlkit-output'})]);
      await act(async () => onObjects!([fakeLiveObject(0.62, 0.3, 0.35, 0.4)]));
      expect(screen.getByTestId('live-guidance-text')).toHaveTextContent('Aim a little to the right');
    } finally {
      restore.restore();
    }
  });

  it('hides the guide on a shell build without the detector (old binary)', async () => {
    const restore = jest.replaceProperty(Platform, 'OS', 'android');
    try {
      await renderWithProviders(<CameraPanel active onCaptured={jest.fn()} />);
      expect(screen.queryByTestId('object-guide')).toBeNull();
    } finally {
      restore.restore();
    }
  });
});

describe('Home shows the object with the background removed', () => {
  it('shows the cut-out of the last photo and thumbnails in the strip', async () => {
    jest.useRealTimers();
    const services = createTestServices();
    const store = createTestStore({services});
    const {createNativeStackNavigator} = require('@react-navigation/native-stack');
    const Stack = createNativeStackNavigator();
    const {CaptureScreen} = require('../screens/CaptureScreen');
    // Shoot on the full-screen camera…
    const cam = await renderWithProviders(
      <Stack.Navigator initialRouteName="Capture">
        <Stack.Screen name="Main" component={HomeScreen} />
        <Stack.Screen name="Capture" component={CaptureScreen} />
      </Stack.Navigator>,
      {store, services, navigation: true},
    );
    await fireEvent.press(screen.getByTestId('auto-capture-toggle'));
    expect(screen.getByLabelText('Auto-capture on')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('capture-button'));
    await waitFor(() => expect(store.getState().capture.shots[0]?.subject?.found).toBe(true));
    await act(async () => cam.rendered.unmount());
    // …and Home shows the object cut out, plus the strip.
    await renderWithProviders(
      <Stack.Navigator>
        <Stack.Screen name="Main" component={HomeScreen} />
      </Stack.Navigator>,
      {store, services, navigation: true},
    );
    expect(screen.getByTestId('object-preview')).toBeOnTheScreen();
    expect(screen.getByTestId('object-preview-image').props.source).toEqual({uri: 'file:///tmp/photo-1.jpg.cutout.png'});
    expect(screen.getByTestId('shot-0-cutout')).toBeOnTheScreen();
  });
});

describe('camera lifecycle (Android revokes the camera from a backgrounded app)', () => {
  const {AppState} = require('react-native');
  let emit: (s: string) => void;
  beforeEach(() => {
    jest.spyOn(AppState, 'addEventListener').mockImplementation((...args: unknown[]) => {
      emit = args[1] as (s: string) => void;
      return {remove: jest.fn()};
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('stops the session while the app is in the background', async () => {
    await renderWithProviders(<CameraPanel active onCaptured={jest.fn()} />);
    expect(camera.__cameraState.isActive).toBe(true);
    await act(async () => emit('background'));
    expect(camera.__cameraState.isActive).toBe(false);
    await act(async () => emit('active'));
    expect(camera.__cameraState.isActive).toBe(true);
  });

  it('shows a retry instead of crashing on a camera error, and recovers', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await renderWithProviders(<CameraPanel active onCaptured={jest.fn()} />);
    await act(async () => camera.__cameraState.onError(new Error('Camera is disabled, probably due to a device policy!')));
    expect(screen.getByTestId('camera-error')).toHaveTextContent(/Camera paused/);
    expect(camera.__cameraState.isActive).toBe(false);
    expect(screen.getByTestId('capture-button')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('camera-retry'));
    expect(screen.queryByTestId('camera-error')).toBeNull();
    expect(camera.__cameraState.isActive).toBe(true);
  });

  it('retries by itself when the app comes back to the foreground', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await renderWithProviders(<CameraPanel active onCaptured={jest.fn()} />);
    await act(async () => emit('background'));
    await act(async () => camera.__cameraState.onError(new Error('Camera is disabled, probably due to a device policy!')));
    await act(async () => emit('active'));
    expect(screen.queryByTestId('camera-error')).toBeNull();
    expect(camera.__cameraState.isActive).toBe(true);
  });
});

describe('angle-aware auto-capture (motion sensors)', () => {
  let current: {heading: number; pitch: number; session: number} | undefined;
  const motion = {hasMotion: true, startMotion: jest.fn(), stopMotion: jest.fn(), getCameraPose: () => current};
  beforeEach(() => {
    current = {heading: 95, pitch: 0, session: 1};
    __setVisionForTests(motion as unknown as ThreeDVision);
  });
  const orbit = {ring: 0, step: 30, shots: [{heading: 100, pitch: 0, session: 1}]};

  it('waits for a new angle ~30° from the last photo, then shoots and records the pose', async () => {
    const onCaptured = jest.fn();
    await renderWithProviders(<CameraPanel active simulated autoCapture orbit={orbit} onCaptured={onCaptured} />);
    expect(screen.getByTestId('live-guidance-text')).toHaveTextContent('Starting motion sensors…');
    await act(async () => void jest.advanceTimersByTime(1500));
    expect(onCaptured).not.toHaveBeenCalled(); // framed, but still at the last photo's angle
    expect(screen.getByTestId('live-guidance-text')).toHaveTextContent('Keep walking around the object · 5° of 30°');

    current = {heading: 68, pitch: 0, session: 1}; // walked ~32° round
    await act(async () => void jest.advanceTimersByTime(1200));
    await waitFor(() => expect(onCaptured).toHaveBeenCalledTimes(1));
    expect(onCaptured.mock.calls[0]![2]).toEqual({heading: 68, pitch: 0, session: 1});
    expect(motion.startMotion).toHaveBeenCalled();
  });

  it('asks for the ring height before shooting', async () => {
    const onCaptured = jest.fn();
    current = {heading: 0, pitch: 0, session: 1};
    await renderWithProviders(<CameraPanel active simulated autoCapture orbit={{ring: 1, step: 30, shots: []}} onCaptured={onCaptured} />);
    await act(async () => void jest.advanceTimersByTime(1500));
    expect(onCaptured).not.toHaveBeenCalled();
    expect(screen.getByTestId('live-guidance-text')).toHaveTextContent(/tilt it to look down/);
  });

  it('without motion sensors, framing alone decides (as before)', async () => {
    __setVisionForTests(null);
    const onCaptured = jest.fn();
    await renderWithProviders(<CameraPanel active simulated autoCapture orbit={orbit} onCaptured={onCaptured} />);
    await act(async () => void jest.advanceTimersByTime(1000));
    await waitFor(() => expect(onCaptured).toHaveBeenCalledTimes(1));
  });
});
