import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AppState, Linking, Pressable, StyleSheet, View, type LayoutChangeEvent} from 'react-native';
import {Camera, useCameraDevice, useCameraPermission, usePhotoOutput, type CameraRef} from 'react-native-vision-camera';
import {liveFramingAdvice, orbitAdvice, type LiveAdvice, type NormRect, type OrbitAdvice, type ShotPose} from '@threed/store';
import {hasCameraMotion, useCameraPose} from '@threed/native-vision';
import {AppText, Button} from '@threed/ui';
import {useTheme} from '@threed/theme';
import {ObjectGuide, useAutoCapture} from './ObjectGuide';
import {useLiveObject, type ViewSize} from './useLiveObject';

export interface CameraPanelProps {
  active: boolean;
  disabled?: boolean;
  /** Receives the JPEG written by the camera, where the object was in the preview, and which way the camera pointed. */
  onCaptured: (path: string, hint: NormRect | null, pose?: ShotPose) => void;
  /** Detox/simulator builds: no camera hardware, produce sample paths instead. */
  simulated?: boolean;
  /** Live object detection + framing coaching (default on). */
  liveGuidance?: boolean;
  /** Take the photo automatically once the framing is good and steady. */
  autoCapture?: boolean;
  overlay?: React.ReactNode;
  /**
   * Photo set: the ring being shot and the poses of its photos so far. With motion
   * sensors, auto-capture then also waits for a new angle (~30° on) at the ring's height.
   */
  orbit?: {ring: number; shots: ShotPose[]; step: number} | null;
  /** Drawn inside the preview under the object box (e.g. the capture grid), with the live pose. */
  guide?: (live: {pose: ShotPose | null; orbit: OrbitAdvice | null}) => React.ReactNode;
  /**
   * Full-screen camera: the preview fills the screen and the shutter floats in a
   * bottom bar, with `controls.left` / `controls.right` beside it and
   * `controls.above` (tips, the build bubble) just above it.
   */
  fullScreen?: boolean;
  controls?: {left?: React.ReactNode; right?: React.ReactNode; above?: React.ReactNode};
  /** Extra space under the bottom bar (the phone's home indicator). */
  bottomInset?: number;
  /** Full screen: space at the top for the screen's own bar, so the live tip sits below it. */
  topInset?: number;
}

/** Height of the full-screen bottom bar (shutter row), so overlays can sit above it. */
export const CAMERA_BAR_HEIGHT = 112;

/**
 * True while the app is in the foreground. Android takes the camera away from a
 * backgrounded app (screen off, lock screen, notification shade, app switch) and
 * reports it as ERROR_CAMERA_DISABLED ("…probably due to a device policy"), so the
 * session must stop before that happens.
 */
function useAppInForeground(): boolean {
  // currentState can be unknown/null early in startup; only clearly-away states count.
  const isForeground = (s: string | null | undefined) => s !== 'background' && s !== 'inactive';
  const [foreground, setForeground] = useState(isForeground(AppState.currentState));
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setForeground(isForeground(s)));
    return () => sub.remove();
  }, []);
  return foreground;
}

let simulatedCount = 0;
/** Simulators have no camera: a fixed, well-framed box exercises the same UI. */
export const SIMULATED_OBJECT_BOX: NormRect = {x: 0.3, y: 0.28, width: 0.4, height: 0.44};

export function CameraPanel({active: wanted, disabled, onCaptured, simulated, liveGuidance = true, autoCapture = false, overlay, orbit, guide, fullScreen = false, controls, bottomInset = 0, topInset}: CameraPanelProps) {
  const {colors, radii, spacing} = useTheme();
  const foreground = useAppInForeground();
  // A camera error (another app took it, device policy, …) pauses the preview until retried.
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [session, setSession] = useState(0);
  const retry = useCallback(() => {
    setCameraError(null);
    setSession(s => s + 1); // remount <Camera> for a fresh session
  }, []);
  // Coming back to the app is the usual fix (the camera was released while away), so retry then.
  const errorRef = useRef(cameraError);
  errorRef.current = cameraError;
  useEffect(() => {
    if (foreground && errorRef.current) retry();
  }, [foreground, retry]);
  const active = wanted && foreground && !cameraError;
  const {hasPermission, requestPermission, canRequestPermission} = useCameraPermission();
  const device = useCameraDevice('back');
  // JPEG (not HEIC) so the C++ decoder (stb_image) can read it on both platforms.
  const photoOutput = usePhotoOutput({containerFormat: 'jpeg', qualityPrioritization: 'quality', quality: 0.92});
  const [busy, setBusy] = useState(false);
  const cameraRef = useRef<CameraRef>(null);
  const viewSize = useRef<ViewSize>({width: 0, height: 0});

  const cameraReady = !simulated && hasPermission && !!device;
  const live = useLiveObject({enabled: liveGuidance && active && cameraReady, cameraRef, viewSize});
  const box = simulated && liveGuidance ? SIMULATED_OBJECT_BOX : live.box;
  const showGuide = liveGuidance && (simulated || (cameraReady && live.available));
  const framing = liveFramingAdvice(box);
  // Motion sensors run while the app is in front, even between tabs: a restart moves the heading's zero.
  const sensing = foreground && !!orbit && (simulated || cameraReady);
  const pose = useCameraPose(sensing);
  // Sensor present but no reading yet: wait rather than shoot blind.
  const waitingForSensor = sensing && !pose && hasCameraMotion();
  const angle = !orbit
    ? null
    : waitingForSensor
      ? ({ready: false, kind: 'unknown', message: 'Starting motion sensors…', moved: 0} as const)
      : orbitAdvice({pose, ring: orbit.ring, ringShots: orbit.shots, step: orbit.step});
  // Framing problems first; once framed, the angle decides. No arrows: the user may walk either way.
  const advice: LiveAdvice = framing.ready && angle && !angle.ready ? {kind: 'find', message: angle.message, ready: false} : framing;
  const poseRef = useRef(pose);
  poseRef.current = pose;
  const outputs = useMemo(() => [photoOutput, ...live.outputs], [photoOutput, live.outputs]);

  const boxRef = useRef(box);
  boxRef.current = box;
  const capture = useCallback(async () => {
    if (busy || disabled) return;
    setBusy(true);
    try {
      const hint = boxRef.current;
      if (simulated) {
        simulatedCount += 1;
        onCaptured(`/simulated/shot-${simulatedCount}.jpg`, hint, poseRef.current ?? undefined);
      } else {
        // Read the pose at the tap: the phone may move while the photo is saved.
        const at = poseRef.current ?? undefined;
        const file = await photoOutput.capturePhotoToFile({}, {});
        onCaptured(file.filePath, hint, at);
      }
    } finally {
      setBusy(false);
    }
  }, [busy, disabled, simulated, onCaptured, photoOutput]);

  useAutoCapture({enabled: autoCapture && showGuide && active && !disabled, ready: advice.ready, box, busy, onCapture: capture});

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    viewSize.current = {width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height};
  }, []);

  const frame = fullScreen ? [styles.fill, {backgroundColor: '#000'}] : [styles.frame, {borderRadius: radii.lg, backgroundColor: colors.surface}];

  let body: React.ReactNode;
  if (simulated) {
    body = (
      <View testID="camera-simulated" style={[frame, styles.center]} onLayout={onLayout}>
        {guide?.({pose, orbit: angle})}
        <AppText tone="muted">Simulated camera (E2E build)</AppText>
        {showGuide ? <ObjectGuide box={box} advice={advice} autoCapture={autoCapture} topOffset={topInset} /> : null}
      </View>
    );
  } else if (!hasPermission) {
    body = (
      <View testID="camera-permission" style={[frame, styles.center, {padding: spacing.xl, gap: spacing.md}]}>
        <AppText variant="heading" align="center">Camera access needed</AppText>
        <AppText tone="muted" align="center">ThreeD photographs your object from many angles to build the 3D model.</AppText>
        {canRequestPermission ? (
          <Button testID="camera-permission-allow" title="Allow camera" onPress={() => requestPermission()} />
        ) : (
          <Button title="Open Settings" variant="secondary" onPress={() => Linking.openSettings()} />
        )}
      </View>
    );
  } else if (!device) {
    body = (
      <View testID="camera-unavailable" style={[frame, styles.center]}>
        <AppText tone="muted">No camera available on this device.</AppText>
      </View>
    );
  } else {
    body = (
      <View style={frame} testID="camera-preview" onLayout={onLayout}>
        <Camera
          key={session}
          ref={cameraRef}
          style={StyleSheet.absoluteFill}
          device={device}
          isActive={active}
          outputs={outputs}
          onError={e => {
            console.warn(`[camera] ${e.message}`);
            setCameraError(e.message);
          }}
          enableNativeTapToFocusGesture
          enableNativeZoomGesture
        />
        {cameraError ? null : guide?.({pose, orbit: angle})}
        {cameraError ? (
          <View testID="camera-error" style={[StyleSheet.absoluteFill, styles.center, {padding: spacing.xl, gap: spacing.md, backgroundColor: colors.surface}]}>
            <AppText variant="heading" align="center">Camera paused</AppText>
            <AppText tone="muted" align="center">
              {/disabled|in use|cameras in use/i.test(cameraError)
                ? 'Another app or the lock screen took the camera. Close other camera apps, then try again.'
                : cameraError}
            </AppText>
            <Button testID="camera-retry" title="Try again" onPress={retry} />
          </View>
        ) : showGuide ? (
          <ObjectGuide box={box} advice={advice} autoCapture={autoCapture} topOffset={topInset} />
        ) : null}
      </View>
    );
  }

  const shutterDisabled = busy || disabled || (!simulated && (!hasPermission || !device || !!cameraError));
  const ready = showGuide && advice.ready;
  const shutter = (
    <Pressable
      testID="capture-button"
      accessibilityRole="button"
      accessibilityLabel={ready ? 'Take photo — framing looks good' : 'Take photo'}
      accessibilityState={{disabled: shutterDisabled}}
      disabled={shutterDisabled}
      onPress={capture}
      style={({pressed}) => [
        styles.shutter,
        // Green ring when the object is well framed (and, with sensors, at a new angle).
        {borderColor: ready ? colors.success : '#FFFFFF', opacity: disabled ? 0.4 : 1, transform: [{scale: pressed ? 0.94 : 1}]},
      ]}>
      <View style={[styles.shutterDisc, {backgroundColor: busy ? 'rgba(255,255,255,0.5)' : '#FFFFFF'}]} />
    </Pressable>
  );

  if (fullScreen) {
    return (
      <View style={styles.fill}>
        {body}
        {overlay ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, {padding: spacing.md, paddingBottom: CAMERA_BAR_HEIGHT + bottomInset}]}>{overlay}</View> : null}
        <View pointerEvents="box-none" style={[styles.bottom, {paddingBottom: bottomInset}]}>
          {controls?.above ? <View pointerEvents="box-none" style={{alignItems: 'center', marginBottom: spacing.sm}}>{controls.above}</View> : null}
          <View style={[styles.bar, {height: CAMERA_BAR_HEIGHT, paddingHorizontal: spacing.xl}]}>
            <View style={styles.side}>{controls?.left}</View>
            {shutter}
            <View style={[styles.side, {alignItems: 'flex-end'}]}>{controls?.right}</View>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={{gap: spacing.md}}>
      <View>
        {body}
        {overlay ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, {padding: spacing.md}]}>{overlay}</View> : null}
      </View>
      <View style={styles.center}>{shutter}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {width: '100%', aspectRatio: 3 / 4, overflow: 'hidden'},
  fill: {flex: 1, overflow: 'hidden'},
  center: {alignItems: 'center', justifyContent: 'center'},
  shutter: {width: 76, height: 76, borderRadius: 38, borderWidth: 4, alignItems: 'center', justifyContent: 'center'},
  shutterDisc: {width: 60, height: 60, borderRadius: 30},
  bottom: {position: 'absolute', left: 0, right: 0, bottom: 0},
  bar: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: 'rgba(0,0,0,0.35)'},
  side: {flex: 1, alignItems: 'flex-start'},
});
