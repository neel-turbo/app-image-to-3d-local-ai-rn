import {createSelector, createSlice, type PayloadAction} from '@reduxjs/toolkit';
import type {AssistResponse, CaptureMode, JobStatus} from '@threed/contracts';
import {assessSubject, medianArea, type SubjectInfo} from '../framing';
import type {ShotPose} from '../orbit';
import type {PhotoMetrics, ShotComparison} from '../types';

export type ShotStatus = 'analyzing' | 'accepted' | 'warning' | 'rejected' | 'uploaded';

export interface Shot {
  id: string;
  path: string;
  takenAt: number;
  status: ShotStatus;
  metrics?: PhotoMetrics;
  comparison?: ShotComparison;
  sha256?: string;
  /** Short, user-facing coaching message for this shot. */
  feedback?: string;
  /** The object found in this photo (mask stats + cut-out), when segmentation ran. */
  subject?: SubjectInfo;
  /** Which way the camera pointed (motion sensors), for angle-aware capture. Absent for gallery photos. */
  pose?: ShotPose;
}

export type CaptureStatus = 'idle' | 'capturing' | 'uploading' | 'building' | 'succeeded' | 'failed';

export interface CaptureTarget {
  rings: number;
  perRing: number;
  /** Below this many accepted shots photogrammetry won't converge. */
  minimum: number;
}

export interface CaptureState {
  mode: CaptureMode;
  status: CaptureStatus;
  shots: Shot[];
  target: CaptureTarget;
  captureId: string | null;
  uploaded: number;
  job: JobStatus | null;
  error: string | null;
  assist: AssistResponse | null;
  assistStatus: 'idle' | 'loading' | 'done' | 'failed';
}

export const PHOTOGRAMMETRY_TARGET: CaptureTarget = {rings: 3, perRing: 12, minimum: 20};
export const SINGLE_IMAGE_TARGET: CaptureTarget = {rings: 1, perRing: 1, minimum: 1};
/** Four photos a quarter turn apart: front, then walking right round the object. */
export const MULTI_VIEW_TARGET: CaptureTarget = {rings: 1, perRing: 4, minimum: 4};

export const targetFor = (mode: CaptureMode): CaptureTarget =>
  mode === 'photogrammetry' ? PHOTOGRAMMETRY_TARGET : mode === 'multi-view' ? MULTI_VIEW_TARGET : SINGLE_IMAGE_TARGET;

export const initialCaptureState: CaptureState = {
  mode: 'photogrammetry',
  status: 'idle',
  shots: [],
  target: PHOTOGRAMMETRY_TARGET,
  captureId: null,
  uploaded: 0,
  job: null,
  error: null,
  assist: null,
  assistStatus: 'idle',
};

/**
 * Turns the numbers computed natively into a decision + coaching text.
 * (The heavy maths happened in C++ / on-device ML; this is just policy.)
 * Fix-first order: unreadable photo → object missing/cut off/too far →
 * no overlap → warnings.
 */
export function shotVerdict(
  metrics: PhotoMetrics,
  comparison?: ShotComparison,
  subject?: SubjectInfo,
  context: {medianArea?: number} = {},
): {status: ShotStatus; feedback: string} {
  switch (metrics.issue) {
    case 'unreadable':
      return {status: 'rejected', feedback: 'Could not read that photo — try again.'};
    case 'blurry':
      return {status: 'rejected', feedback: 'Too blurry — hold still and tap to focus.'};
    case 'too-dark':
      return {status: 'rejected', feedback: 'Too dark — add soft, even light.'};
    case 'overexposed':
      return {status: 'rejected', feedback: 'Too bright — avoid direct sun or flash.'};
  }
  const object = subject ? assessSubject(subject, context) : null;
  if (object?.severity === 'reject') return {status: 'rejected', feedback: object.message};
  if (comparison?.advice === 'too-similar') {
    return {status: 'rejected', feedback: 'Almost identical to the last shot — step ~10° around the object.'};
  }
  if (comparison?.advice === 'too-far') {
    return {status: 'warning', feedback: 'Big jump from the last shot — take one in between for overlap.'};
  }
  if (object?.severity === 'warn') return {status: 'warning', feedback: object.message};
  if (metrics.issue === 'low-contrast') {
    return {status: 'warning', feedback: 'Low texture — place the object on a patterned surface.'};
  }
  return {status: 'accepted', feedback: 'Great shot.'};
}

export const captureSlice = createSlice({
  name: 'capture',
  initialState: initialCaptureState,
  reducers: {
    captureModeChanged(state, action: PayloadAction<CaptureMode>) {
      if (state.status === 'uploading' || state.status === 'building') return;
      Object.assign(state, initialCaptureState, {
        mode: action.payload,
        target: targetFor(action.payload),
      });
    },
    shotAdded(state, action: PayloadAction<{id: string; path: string; takenAt: number; pose?: ShotPose}>) {
      if (state.mode === 'single-image') {
        // A new single photo replaces the old one, and the AI's verdict was about the old one.
        state.shots = [];
        state.assist = null;
        state.assistStatus = 'idle';
      }
      state.shots.push({...action.payload, status: 'analyzing'});
      state.status = 'capturing';
      state.error = null;
    },
    shotAnalyzed(
      state,
      action: PayloadAction<{id: string; metrics: PhotoMetrics; comparison?: ShotComparison; sha256?: string; subject?: SubjectInfo}>,
    ) {
      const shot = state.shots.find(s => s.id === action.payload.id);
      if (!shot) return;
      // Distance consistency: compare with the other good photos of this capture.
      const others = state.shots
        .filter(s => s.id !== shot.id && (s.status === 'accepted' || s.status === 'warning' || s.status === 'uploaded'))
        .map(s => (s.subject?.found ? s.subject.areaFraction : NaN));
      const verdict = shotVerdict(action.payload.metrics, action.payload.comparison, action.payload.subject, {
        medianArea: state.mode === 'photogrammetry' ? medianArea(others) : undefined,
      });
      shot.metrics = action.payload.metrics;
      shot.comparison = action.payload.comparison;
      shot.sha256 = action.payload.sha256;
      shot.subject = action.payload.subject;
      shot.status = verdict.status;
      shot.feedback = verdict.feedback;
    },
    shotRemoved(state, action: PayloadAction<string>) {
      state.shots = state.shots.filter(s => s.id !== action.payload);
    },
    captureReset(state) {
      Object.assign(state, initialCaptureState, {mode: state.mode, target: state.target});
    },
    uploadStarted(state, action: PayloadAction<{captureId: string}>) {
      state.status = 'uploading';
      state.captureId = action.payload.captureId;
      state.uploaded = 0;
      state.error = null;
    },
    shotUploaded(state, action: PayloadAction<string>) {
      const shot = state.shots.find(s => s.id === action.payload);
      if (shot) shot.status = 'uploaded';
      state.uploaded += 1;
    },
    jobUpdated(state, action: PayloadAction<JobStatus>) {
      // Only the capture this phone is building; events for other sessions are ignored.
      if (!state.captureId || action.payload.captureId !== state.captureId) return;
      // A status without a usable number keeps the last known progress, so the
      // bar never jumps back to 0 and the label never shows "NaN%".
      const incoming = action.payload.progress;
      const previous = state.job?.jobId === action.payload.jobId ? state.job.progress : 0;
      const progress = typeof incoming === 'number' && Number.isFinite(incoming) ? Math.min(1, Math.max(0, incoming)) : previous;
      state.job = {...action.payload, progress: Number.isFinite(progress) ? progress : 0};
      if (action.payload.state === 'succeeded') state.status = 'succeeded';
      else if (action.payload.state === 'failed' || action.payload.state === 'cancelled') {
        state.status = 'failed';
        state.error = action.payload.message ?? 'The build failed on your Mac.';
      } else state.status = 'building';
    },
    captureFailed(state, action: PayloadAction<string>) {
      state.status = 'failed';
      state.error = action.payload;
    },
    assistRequested(state) {
      state.assistStatus = 'loading';
    },
    assistReceived(state, action: PayloadAction<AssistResponse>) {
      state.assistStatus = 'done';
      state.assist = action.payload;
    },
    assistFailed(state) {
      state.assistStatus = 'failed';
    },
  },
  selectors: {
    selectCapture: state => state,
    selectShots: state => state.shots,
  },
});

export const {
  captureModeChanged,
  shotAdded,
  shotAnalyzed,
  shotRemoved,
  captureReset,
  uploadStarted,
  shotUploaded,
  jobUpdated,
  captureFailed,
  assistRequested,
  assistReceived,
  assistFailed,
} = captureSlice.actions;
export const {selectCapture, selectShots} = captureSlice.selectors;

const isUsable = (s: Shot) => s.status === 'accepted' || s.status === 'warning' || s.status === 'uploaded';

export const selectUsableShots = createSelector([selectShots], shots => shots.filter(isUsable));

export interface CaptureProgress {
  usable: number;
  total: number;
  /** 1-based ring the user should be shooting now. */
  ring: number;
  rings: number;
  shotInRing: number;
  perRing: number;
  canBuild: boolean;
  complete: boolean;
}

export const selectCaptureProgress = createSelector(
  [selectUsableShots, (state: {capture: CaptureState}) => state.capture.target],
  (usable, target): CaptureProgress => {
    const total = target.rings * target.perRing;
    const count = usable.length;
    const ring = Math.min(target.rings, Math.floor(count / target.perRing) + 1);
    const shotInRing = count >= total ? target.perRing : (count % target.perRing) + 1;
    return {
      usable: count,
      total,
      ring,
      rings: target.rings,
      shotInRing,
      perRing: target.perRing,
      canBuild: count >= target.minimum,
      complete: count >= total,
    };
  },
);
