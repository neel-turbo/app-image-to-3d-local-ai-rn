import type {HybridObject} from 'react-native-nitro-modules';
import type {CameraOutput} from 'react-native-vision-camera';

/** Result of segmenting the main subject of a still photo. */
export interface SubjectMaskResult {
  /** 'apple-vision' | 'mlkit' | 'none' */
  engine: string;
  /** True when a mask PNG was written (a foreground object was found). */
  found: boolean;
  /** Size of the written mask: the photo's stored orientation, downscaled to <= maxSide. */
  width: number;
  height: number;
  /**
   * Coarse box of the most salient object (normalised, stored orientation,
   * top-left origin) when no mask could be made — e.g. iOS 15/16. Width 0 = none.
   * Used as a hint for the C++ fallback segmentation.
   */
  hintX: number;
  hintY: number;
  hintWidth: number;
  hintHeight: number;
  ms: number;
  /** '' or why no mask was made: 'unsupported-os', 'model-downloading', 'unreadable', … */
  error: string;
}

/** A point in VisionCamera "camera space" — convert with CameraRef.convertCameraPointToViewPoint(). */
export interface CameraSpacePoint {
  x: number;
  y: number;
}

/** One object found by the live detector. */
export interface LiveObject {
  topLeft: CameraSpacePoint;
  topRight: CameraSpacePoint;
  bottomRight: CameraSpacePoint;
  bottomLeft: CameraSpacePoint;
  /** Stable across frames while the same object is tracked; -1 when unknown. */
  trackingId: number;
}

export interface ObjectDetectorOutputOptions {
  /** Upper bound on detections per second (battery / heat). */
  maxFps: number;
  onObjects: (objects: LiveObject[]) => void;
  onError: (error: Error) => void;
}

/**
 * Which way the back camera points, from the phone's motion sensors (no compass:
 * the zero heading is arbitrary, so only differences between readings mean anything).
 * Walking around an object while aiming at it turns the phone by the same angle,
 * so heading differences are the angles between photo spots.
 */
export interface CameraPose {
  /** Turn around the vertical axis, degrees 0..360 (arbitrary zero). */
  heading: number;
  /** Camera tilt in degrees: 0 = level, positive = looking up, negative = looking down. */
  pitch: number;
  /** Changes whenever the sensor restarts (and with it the heading's zero). */
  session: number;
}

export interface ThreeDVision extends HybridObject<{ios: 'swift'; android: 'kotlin'}> {
  /** True when the phone has the motion sensors getCameraPose() needs. */
  readonly hasMotion: boolean;
  /** Starts the motion sensors (idempotent). Keep running while capturing: a restart moves the heading's zero. */
  startMotion(): void;
  stopMotion(): void;
  /** Latest pose, or undefined before the first sensor reading. Cheap: poll it. */
  getCameraPose(): CameraPose | undefined;
  /** What segmentSubject() uses on this device: 'apple-vision' | 'mlkit' | 'none'. */
  readonly subjectEngine: string;
  /**
   * True where createObjectDetectorOutput() is implemented (Android, ML Kit).
   * iOS uses VisionCamera's built-in `useObjectOutput({types: ['salient-object']})`.
   */
  readonly hasObjectDetectorOutput: boolean;
  /**
   * Finds the main object in a photo and writes an 8-bit grayscale mask PNG
   * (255 = object) to `maskPath`, in the photo's stored pixel orientation
   * (EXIF orientation not applied), long side <= maxSide. Runs off the JS thread.
   */
  segmentSubject(photoPath: string, maskPath: string, maxSide: number): Promise<SubjectMaskResult>;
  /** A camera output that detects the most prominent object in every frame (Android). */
  createObjectDetectorOutput(options: ObjectDetectorOutputOptions): CameraOutput;
}
