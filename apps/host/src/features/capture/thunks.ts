import {
  assistFailed,
  assistReceived,
  assistRequested,
  captureFailed,
  createAppAsyncThunk,
  jobUpdated,
  selectCaptureProgress,
  selectGatewayTarget,
  selectShots,
  selectUsableShots,
  shotAdded,
  shotAnalyzed,
  shotUploaded,
  uploadStarted,
  multiViewOrder,
  neighbourShot,
} from '@threed/store';
import {assistContextFor, assistShot, type NormRect, type ShotPose} from '@threed/store';
import {analyzeSubject} from './subject';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Called right after the camera writes a photo. All pixel/byte maths runs
 * natively on background threads — C++ (decode, focus, exposure, dHash,
 * SHA-256, mask refinement, cut-outs) and the platform ML segmenter; JS only
 * applies the policy and updates the UI.
 * `hint` is where the live detector saw the object (normalised preview coords).
 */
export const processShot = createAppAsyncThunk(
  'capture/processShot',
  async ({path, hint, pose}: {path: string; hint?: NormRect | null; pose?: ShotPose}, {dispatch, getState, extra}) => {
    const id = extra.randomId ? extra.randomId() : `${Date.now()}`;
    dispatch(shotAdded({id, path, takenAt: extra.now ? extra.now() : Date.now(), ...(pose ? {pose} : {})}));
    // analyzePhoto first: its decode is cached and reused by processSubject().
    const [metrics, sha256] = await Promise.all([extra.math.analyzePhoto(path), extra.math.sha256File(path).catch(() => undefined)]);
    const subject = metrics.issue === 'unreadable' ? undefined : await analyzeSubject(extra, path, getState().capture.mode, hint);
    const {mode, target} = getState().capture;
    const others = selectUsableShots(getState()).filter(s => s.id !== id && s.metrics?.hash);
    const neighbour = metrics.issue === 'unreadable' ? null : neighbourShot(others, pose);
    const comparison = neighbour ? extra.math.compareShots(neighbour.shot.metrics!.hash, metrics.hash) : undefined;
    const overlap = neighbour ? {mode, turned: neighbour.turned, step: 360 / target.perRing, reference: neighbour.shot.subject} : undefined;
    dispatch(shotAnalyzed({id, metrics, comparison, overlap, sha256, subject}));
    return selectShots(getState()).find(s => s.id === id)!;
  },
);

/**
 * Adds photos from the phone's gallery. Each one goes through processShot like a
 * camera shot, so the object is found and the background removed on the phone.
 * There's no live-detection hint, so the platform segmenter (or C++) finds it.
 */
export const importPhotos = createAppAsyncThunk(
  'capture/importPhotos',
  async (_: void, {dispatch, getState, extra, rejectWithValue}) => {
    if (!extra.photoPicker) return rejectWithValue('Choosing photos needs the latest version of the app.');
    const progress = selectCaptureProgress(getState());
    // Single photo: one. Photo set: up to what's left of the rings.
    const limit = getState().capture.mode === 'single-image' ? 1 : Math.max(1, progress.total - progress.usable);
    let picked;
    try {
      picked = await extra.photoPicker.pick({limit});
    } catch (e) {
      return rejectWithValue(message(e));
    }
    // One at a time: decoding full-size photos in parallel would spike memory.
    for (const path of picked.paths) await dispatch(processShot({path, hint: null}));
    if (picked.paths.length) extra.analytics.track('photos_imported', {count: picked.paths.length, skipped: picked.skipped, mode: getState().capture.mode});
    return {added: picked.paths.length, skipped: picked.skipped};
  },
);

/** Uploads every usable shot to the Mac and starts the 3D build job. */
export const buildModel = createAppAsyncThunk(
  'capture/buildModel',
  async ({title}: {title?: string} = {}, {dispatch, getState, extra, rejectWithValue}) => {
    const state = getState();
    const target = selectGatewayTarget(state);
    if (!target?.token) {
      dispatch(captureFailed('Pair this phone with your Mac first (Profile → Connection).'));
      return rejectWithValue('not-paired');
    }
    const progress = selectCaptureProgress(state);
    if (!progress.canBuild) {
      dispatch(captureFailed(`Take at least ${state.capture.target.minimum} good photos first.`));
      return rejectWithValue('not-enough-shots');
    }
    try {
      const {captureId} = await extra.gateway.createCapture(target, state.capture.mode, title);
      dispatch(uploadStarted({captureId}));
      const usable = selectUsableShots(getState());
      const mode = state.capture.mode;
      // Multi-view: exactly four, in the order Hunyuan3D-2mv expects (front, left, back, right).
      const shots = mode === 'multi-view' ? multiViewOrder(usable.slice(0, 4)).map(i => usable[i]!) : usable;
      // Sequential on purpose: steady Wi-Fi throughput and bounded memory on both ends.
      for (const [index, shot] of shots.entries()) {
        // The AI modes get the object only, centred on white (what image-to-3D
        // models expect). Photo sets keep the full photo: Object Capture masks the
        // object itself and uses the surroundings to work out camera positions.
        const cutout = mode !== 'photogrammetry' ? shot.subject?.aiPath : undefined;
        const path = cutout ?? shot.path;
        const sha256 = cutout ? await extra.math.sha256File(cutout).catch(() => '') : (shot.sha256 ?? '');
        await extra.gateway.uploadPhoto(target, captureId, {
          path,
          sha256,
          index,
        });
        dispatch(shotUploaded(shot.id));
      }
      const job = await extra.gateway.startBuild(target, captureId, {
        detail: state.capture.mode === 'photogrammetry' ? 'medium' : undefined,
        title,
      });
      dispatch(jobUpdated(job));
      return job.jobId;
    } catch (e) {
      dispatch(captureFailed(message(e)));
      extra.analytics.error('build_model_failed', {reason: message(e)});
      return rejectWithValue(message(e));
    }
  },
);

/**
 * Asks the local Ollama vision model about the photo that matters for this mode
 * (single photo: the one photo; photo set: the latest one), with the native
 * measurements so its advice is specific and never contradicts them.
 */
export const requestAssist = createAppAsyncThunk('capture/requestAssist', async (_: void, {dispatch, getState, extra, rejectWithValue}) => {
  const state = getState();
  const target = selectGatewayTarget(state);
  const usable = selectUsableShots(state);
  const shot = assistShot(state.capture.mode, usable);
  if (!target?.token || !shot) return rejectWithValue('unavailable');
  dispatch(assistRequested());
  try {
    const context = assistContextFor(state.capture.mode, state.capture.target, usable, shot);
    const result = await extra.gateway.describePhoto(target, shot.path, context);
    dispatch(assistReceived(result));
    return result;
  } catch (e) {
    dispatch(assistFailed());
    return rejectWithValue(message(e));
  }
});

/** Polling fallback when the WebSocket is unavailable. */
export const refreshJob = createAppAsyncThunk('capture/refreshJob', async (_: void, {dispatch, getState, extra}) => {
  const target = selectGatewayTarget(getState());
  const job = getState().capture.job;
  if (!target || !job) return null;
  const fresh = await extra.gateway.getJob(target, job.jobId);
  dispatch(jobUpdated(fresh));
  return fresh;
});
