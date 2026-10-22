import {useCallback, useEffect, useMemo, useRef, useState, type RefObject} from 'react';
import {Platform} from 'react-native';
import {useObjectOutput, type CameraOutput, type CameraRef, type ScannedObject, type ScannedObjectType} from 'react-native-vision-camera';
import {boundingRect, normalizeRect, useObjectDetectorOutput, type LiveObject} from '@threed/native-vision';
import {smoothRect, type NormRect} from '@threed/store';

export interface ViewSize {
  width: number;
  height: number;
}

interface Options {
  enabled: boolean;
  cameraRef: RefObject<CameraRef | null>;
  viewSize: RefObject<ViewSize>;
  /** Detections per second we process (the OS may deliver more). */
  maxFps?: number;
  /** No detection for this long → the object is gone. */
  lostAfterMs?: number;
}

export interface LiveObjectState {
  /** Extra camera outputs to attach (detector), [] when unavailable. */
  outputs: CameraOutput[];
  /** Detected object in normalised preview coordinates, smoothed; null = none. */
  box: NormRect | null;
  /** Whether live detection runs on this device. */
  available: boolean;
}

const SALIENT: ScannedObjectType[] = ['salient-object'];

/**
 * Live object box for the camera preview, computed natively:
 *   iOS     — AVFoundation salient-object detection via VisionCamera's object output
 *   Android — ML Kit object detection via @threed/native-vision's camera output
 * Both report camera-space coordinates that VisionCamera converts to the
 * preview view; here we only pick the main object, normalise and smooth.
 */
export function useLiveObject({enabled, cameraRef, viewSize, maxFps = 8, lostAfterMs = 700}: Options): LiveObjectState {
  const [box, setBox] = useState<NormRect | null>(null);
  const smoothed = useRef<NormRect | null>(null);
  const lastEmit = useRef(0);
  const lostTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const publish = useCallback(
    (rect: NormRect | null) => {
      if (lostTimer.current) clearTimeout(lostTimer.current);
      if (rect) {
        lostTimer.current = setTimeout(() => {
          smoothed.current = null;
          setBox(null);
        }, lostAfterMs);
      }
      const now = Date.now();
      if (rect && now - lastEmit.current < 1000 / maxFps) return; // throttle re-renders
      lastEmit.current = now;
      smoothed.current = rect ? smoothRect(smoothed.current, rect) : null;
      setBox(smoothed.current);
    },
    [lostAfterMs, maxFps],
  );

  useEffect(
    () => () => {
      if (lostTimer.current) clearTimeout(lostTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (!enabled) {
      smoothed.current = null;
      setBox(null);
    }
  }, [enabled]);

  const toNormalized = useCallback(
    (viewRect: {x: number; y: number; width: number; height: number} | null) => {
      const size = viewSize.current;
      return viewRect && size ? normalizeRect(viewRect, size.width, size.height) : null;
    },
    [viewSize],
  );

  // iOS: AVFoundation salient objects (no custom native code).
  const onObjectsScanned = useCallback(
    (objects: ScannedObject[]) => {
      if (!enabled) return;
      const camera = cameraRef.current;
      const salient = objects.filter(o => o.type === 'salient-object');
      // Nothing this frame: keep the last box until the "lost" timer clears it,
      // so a single missed detection doesn't make the overlay flicker.
      if (!camera || !salient.length) return;
      try {
        const rects = salient.map(o => camera.convertScannedObjectCoordinatesToViewCoordinates(o).boundingBox);
        const main = rects.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));
        publish(toNormalized(main));
      } catch {
        // preview not ready yet
      }
    },
    [enabled, cameraRef, publish, toNormalized],
  );

  // Android: ML Kit object detection (single, most prominent object).
  const onLiveObjects = useCallback(
    (objects: LiveObject[]) => {
      const camera = cameraRef.current;
      if (!camera || !objects.length) return;
      try {
        const o = objects[0]!;
        const corners = [o.topLeft, o.topRight, o.bottomRight, o.bottomLeft].map(p => camera.convertCameraPointToViewPoint(p));
        publish(toNormalized(boundingRect(corners)));
      } catch {
        // preview not ready yet
      }
    },
    [cameraRef, publish, toNormalized],
  );

  const ios = Platform.OS === 'ios';
  const iosOutput = useIosObjectOutput(ios, onObjectsScanned);
  const androidOutput = useObjectDetectorOutput({enabled: enabled && !ios, maxFps, onObjects: onLiveObjects});

  const output = ios ? iosOutput : androidOutput;
  const outputs = useMemo(() => (enabled && output ? [output] : []), [enabled, output]);
  return {outputs, box: enabled ? box : null, available: output != null};
}

/** Platform.OS never changes at runtime, so this conditional hook call is stable. */
function useIosObjectOutput(ios: boolean, onObjectsScanned: (objects: ScannedObject[]) => void): CameraOutput | null {
  if (!ios) return null;
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useObjectOutput({types: SALIENT, onObjectsScanned});
}
