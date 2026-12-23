import {captureModeChanged, selectCaptureProgress, uploadStarted, jobUpdated} from '@threed/store';
import {createFakeMath} from '@threed/native-math';
import {createTestServices, createTestStore, sampleJob} from '@test/utils';
import {currentInstruction, RING_GUIDES, shotPlan} from '../features/capture/instructions';
import {buildModel, importPhotos, processShot, refreshJob, requestAssist} from '../features/capture/thunks';

const shoot = async (store: ReturnType<typeof createTestStore>, paths: string[]) => {
  for (const path of paths) await store.dispatch(processShot({path}));
};

describe('capture instructions', () => {
  const progress = (usable: number) => ({usable, total: 36, ring: Math.min(3, Math.floor(usable / 12) + 1), rings: 3, shotInRing: (usable % 12) + 1, perRing: 12, canBuild: usable >= 20, complete: usable >= 36});
  it('guides ring by ring with the step angle', () => {
    expect(currentInstruction('photogrammetry', progress(0))).toEqual({headline: `${RING_GUIDES[0]!.title} · shot 1/12`, detail: expect.stringContaining('30°')});
    expect(currentInstruction('photogrammetry', progress(13)).headline).toContain('Ring 2');
    expect(currentInstruction('photogrammetry', progress(36)).headline).toBe('Capture complete');
  });
  it('single-image mode has its own copy', () => {
    expect(currentInstruction('single-image', {...progress(0), total: 1}).headline).toBe('Take one photo');
    expect(currentInstruction('single-image', {...progress(1), total: 1}).headline).toBe('Photo ready');
  });
});

describe('processShot (native analysis -> policy)', () => {
  it('runs analysis + hashing natively and accepts a good shot', async () => {
    const math = createFakeMath();
    const analyze = jest.spyOn(math, 'analyzePhoto');
    const sha = jest.spyOn(math, 'sha256File');
    const store = createTestStore({services: createTestServices({math})});
    const shot = await store.dispatch(processShot({path: '/shots/1.jpg'})).unwrap();
    expect(analyze).toHaveBeenCalledWith('/shots/1.jpg');
    expect(sha).toHaveBeenCalledWith('/shots/1.jpg');
    expect(shot).toMatchObject({status: 'accepted', feedback: 'Great shot.'});
    expect(shot.sha256).toHaveLength(64);
  });

  it('compares each shot with the previous usable one for overlap', async () => {
    const math = createFakeMath();
    const compare = jest.spyOn(math, 'compareShots');
    const store = createTestStore({services: createTestServices({math})});
    await shoot(store, ['/shots/same-as-a.jpg', '/shots/blurry-b.jpg', '/shots/again-same-as-a.jpg']);
    const shots = store.getState().capture.shots;
    expect(shots.map(s => s.status)).toEqual(['accepted', 'rejected', 'rejected']);
    expect(shots[2]!.feedback).toMatch(/Almost identical/);
    // the blurry one was compared against a, the third against a (blurry is not usable)
    expect(compare).toHaveBeenLastCalledWith(shots[0]!.metrics!.hash, shots[2]!.metrics!.hash);
  });

  it('4 photos: quarter turns are accepted without asking for one in between', async () => {
    const math = createFakeMath({compareShots: () => ({distance: 38, advice: 'too-far'})});
    const store = createTestStore({services: createTestServices({math})});
    store.dispatch(captureModeChanged('multi-view'));
    for (const [i, heading] of [0, 270, 180, 90].entries()) await store.dispatch(processShot({path: `/shots/${i}.jpg`, pose: {heading, pitch: 0, session: 1}}));
    expect(store.getState().capture.shots.map(s => s.feedback)).toEqual(Array(4).fill('Great shot.'));
  });

  it('photo set: compares with the nearest photo by angle and reports gaps', async () => {
    const math = createFakeMath();
    const compare = jest.spyOn(math, 'compareShots');
    const store = createTestStore({services: createTestServices({math})});
    const shootAt = (path: string, heading: number, pitch = 0) => store.dispatch(processShot({path, pose: {heading, pitch, session: 1}})).unwrap();
    const first = await shootAt('/shots/1.jpg', 0);
    await shootAt('/shots/2.jpg', 30);
    const nextRing = await shootAt('/shots/3.jpg', 0, -40);
    expect(compare).toHaveBeenLastCalledWith(first.metrics!.hash, nextRing.metrics!.hash);
    expect(nextRing.status).toBe('accepted');
    expect(await shootAt('/shots/4.jpg', 110)).toMatchObject({status: 'warning', feedback: '80° from the nearest photo — take one in between for overlap.'});
  });

  it('keeps going when hashing fails', async () => {
    const math = createFakeMath({sha256File: jest.fn(async () => Promise.reject(new Error('io')))});
    const store = createTestStore({services: createTestServices({math})});
    const shot = await store.dispatch(processShot({path: '/shots/1.jpg'})).unwrap();
    expect(shot.status).toBe('accepted');
    expect(shot.sha256).toBeUndefined();
  });
});

describe('buildModel', () => {
  it('requires pairing', async () => {
    const store = createTestStore();
    await expect(store.dispatch(buildModel({})).unwrap()).rejects.toBe('not-paired');
    expect(store.getState().capture.error).toMatch(/Pair this phone/);
  });

  it('requires enough usable photos', async () => {
    const store = createTestStore({paired: true});
    await shoot(store, ['/shots/1.jpg']);
    await expect(store.dispatch(buildModel({})).unwrap()).rejects.toBe('not-enough-shots');
  });

  it('uploads every usable photo in order, then starts the job', async () => {
    const services = createTestServices();
    const store = createTestStore({services, paired: true});
    await shoot(store, Array.from({length: 21}, (_, i) => `/shots/${i}.jpg`).concat('/shots/blurry.jpg'));
    expect(selectCaptureProgress(store.getState()).usable).toBe(21);
    const jobId = await store.dispatch(buildModel({title: 'Mug'})).unwrap();
    expect(jobId).toBe('job-1');
    expect(services.gateway.createCapture).toHaveBeenCalledWith(expect.objectContaining({token: 'tok-1'}), 'photogrammetry', 'Mug');
    expect(services.gateway.uploadPhoto).toHaveBeenCalledTimes(21);
    expect(services.gateway.uploadPhoto.mock.calls.map(c => c[2].index)).toEqual([...Array(21).keys()]);
    expect(services.gateway.startBuild).toHaveBeenCalledWith(expect.anything(), 'cap-1', {detail: 'medium', title: 'Mug'});
    expect(store.getState().capture).toMatchObject({status: 'building', uploaded: 21, captureId: 'cap-1'});
  });

  it('single photo -> image-to-3D without a detail level', async () => {
    const services = createTestServices();
    const store = createTestStore({services, paired: true});
    store.dispatch(captureModeChanged('single-image'));
    await shoot(store, ['/shots/1.jpg']);
    await store.dispatch(buildModel({})).unwrap();
    expect(services.gateway.startBuild).toHaveBeenCalledWith(expect.anything(), 'cap-1', {detail: undefined, title: undefined});
  });

  it('reports upload failures', async () => {
    const services = createTestServices();
    services.gateway.uploadPhoto.mockRejectedValueOnce(new Error('Wi-Fi dropped'));
    const store = createTestStore({services, paired: true});
    store.dispatch(captureModeChanged('single-image'));
    await shoot(store, ['/shots/1.jpg']);
    await expect(store.dispatch(buildModel({})).unwrap()).rejects.toBe('Wi-Fi dropped');
    expect(store.getState().capture).toMatchObject({status: 'failed', error: 'Wi-Fi dropped'});
    expect(services.analytics.error).toHaveBeenCalledWith('build_model_failed', {reason: 'Wi-Fi dropped'});
  });
});

describe('AI assist + job refresh', () => {
  it('photo set: asks about the latest usable photo, with its ring/shot and the native measurements', async () => {
    const services = createTestServices();
    const store = createTestStore({services, paired: true});
    await shoot(store, ['/shots/good-1.jpg', '/shots/blurry.jpg', '/shots/good-2.jpg']);
    await store.dispatch(requestAssist()).unwrap();
    expect(services.gateway.describePhoto).toHaveBeenCalledWith(
      expect.anything(),
      '/shots/good-2.jpg',
      expect.objectContaining({mode: 'photogrammetry', ring: 1, rings: 3, shotInRing: 2, perRing: 12, shotsTaken: 2, measured: expect.objectContaining({sharp: true, exposure: 'ok'})}),
    );
    expect(store.getState().capture).toMatchObject({assistStatus: 'done', assist: {objectName: 'Ceramic mug'}});
  });

  it('single photo: asks about that photo; a new photo clears the old verdict', async () => {
    const services = createTestServices();
    const store = createTestStore({services, paired: true});
    store.dispatch(captureModeChanged('single-image'));
    await shoot(store, ['/shots/good.jpg']);
    await store.dispatch(requestAssist()).unwrap();
    const context = (services.gateway.describePhoto as jest.Mock).mock.calls[0][2];
    expect(context.mode).toBe('single-image');
    expect(context.ring).toBeUndefined();
    expect(store.getState().capture.assist).not.toBeNull();
    await shoot(store, ['/shots/good-again.jpg']);
    expect(store.getState().capture).toMatchObject({assist: null, assistStatus: 'idle'});
  });

  it('polls job status as a WebSocket fallback', async () => {
    const services = createTestServices();
    const store = createTestStore({services, paired: true});
    store.dispatch(uploadStarted({captureId: 'cap-1'}));
    store.dispatch(jobUpdated(sampleJob()));
    await store.dispatch(refreshJob());
    expect(store.getState().capture.job).toMatchObject({state: 'running', progress: 0.5});
  });
});

describe('importPhotos (choose from gallery)', () => {
  const pickerFor = (paths: string[], skipped = 0) => ({pick: jest.fn(async () => ({paths, skipped}))});

  it('finds the object and removes the background in every picked photo, like a camera shot', async () => {
    const photoPicker = pickerFor(['/cache/a.jpg', '/cache/b.jpg']);
    const services = createTestServices({photoPicker});
    const segment = jest.spyOn(services.segmenter!, 'segment');
    const store = createTestStore({services});
    const res = await store.dispatch(importPhotos()).unwrap();
    expect(res).toEqual({added: 2, skipped: 0});
    expect(photoPicker.pick).toHaveBeenCalledWith({limit: 36}); // photo set: up to the full rings
    expect(segment.mock.calls.map(c => c[0])).toEqual(['/cache/a.jpg', '/cache/b.jpg']);
    const shots = store.getState().capture.shots;
    expect(shots.map(s => s.path)).toEqual(['/cache/a.jpg', '/cache/b.jpg']);
    expect(shots.every(s => s.subject?.found && s.subject.previewPath)).toBe(true);
    expect(services.analytics.track).toHaveBeenCalledWith('photos_imported', {count: 2, skipped: 0, mode: 'photogrammetry'});
  });

  it('picks one photo in single-photo mode and makes the white-background AI image', async () => {
    const photoPicker = pickerFor(['/cache/mug.jpg']);
    const store = createTestStore({services: createTestServices({photoPicker})});
    store.dispatch(captureModeChanged('single-image'));
    await store.dispatch(importPhotos());
    expect(photoPicker.pick).toHaveBeenCalledWith({limit: 1});
    expect(store.getState().capture.shots[0]!.subject?.aiPath).toBe('/cache/mug.jpg.ai.jpg');
  });

  it('only asks for what is left of the rings', async () => {
    const photoPicker = pickerFor([]);
    const store = createTestStore({services: createTestServices({photoPicker})});
    await shoot(store, ['/s/1.jpg', '/s/2.jpg']);
    await store.dispatch(importPhotos());
    expect(photoPicker.pick).toHaveBeenCalledWith({limit: 34});
  });

  it('does nothing when cancelled, and reports unreadable or missing pickers', async () => {
    const cancelled = createTestStore({services: createTestServices({photoPicker: pickerFor([])})});
    expect(await cancelled.dispatch(importPhotos()).unwrap()).toEqual({added: 0, skipped: 0});
    expect(cancelled.getState().capture.shots).toHaveLength(0);

    const failing = createTestStore({services: createTestServices({photoPicker: {pick: async () => Promise.reject(new Error('No access'))}})});
    expect((await failing.dispatch(importPhotos())).payload).toBe('No access');

    const old = createTestStore({services: createTestServices({photoPicker: null})});
    expect((await old.dispatch(importPhotos())).payload).toMatch(/latest version/);
  });
});

describe('photo picker adapter', () => {
  const {launchImageLibrary} = require('react-native-image-picker');
  const {createPhotoPicker, toPath} = require('../photoPicker') as typeof import('../photoPicker');

  it('asks for JPEG-compatible photos and returns plain paths, skipping formats the phone cannot read', async () => {
    launchImageLibrary.mockResolvedValueOnce({
      assets: [
        {uri: 'file:///data/cache/rn_image_picker_lib_temp_1.jpg', type: 'image/jpeg'},
        {uri: 'file:///data/cache/My%20Photo.png', type: 'image/png'},
        {uri: 'file:///data/cache/anim.gif', type: 'image/gif'},
      ],
    });
    const res = await createPhotoPicker().pick({limit: 5});
    expect(launchImageLibrary).toHaveBeenLastCalledWith(expect.objectContaining({mediaType: 'photo', selectionLimit: 5, assetRepresentationMode: 'compatible'}));
    expect(res).toEqual({paths: ['/data/cache/rn_image_picker_lib_temp_1.jpg', '/data/cache/My Photo.png'], skipped: 1});
  });

  it('handles cancel and errors', async () => {
    launchImageLibrary.mockResolvedValueOnce({didCancel: true});
    expect(await createPhotoPicker().pick({limit: 1})).toEqual({paths: [], skipped: 0});
    launchImageLibrary.mockResolvedValueOnce({errorCode: 'permission', errorMessage: 'Photo access denied'});
    await expect(createPhotoPicker().pick({limit: 1})).rejects.toThrow('Photo access denied');
    expect(toPath('/already/plain.jpg')).toBe('/already/plain.jpg');
  });
});

describe('shotPlan (capture grid on the camera)', () => {
  const plan = (usable: number) => shotPlan({usable, rings: 3, perRing: 12});

  it('marks taken photos done and highlights the next spot, ring by ring', () => {
    const p = plan(14);
    expect(p.next).toEqual({ring: 1, position: 2});
    expect(p.shots[0]!.every(s => s === 'done')).toBe(true);
    expect(p.shots[1]!.slice(0, 3)).toEqual(['done', 'done', 'next']);
    expect(p.shots[2]!.every(s => s === 'todo')).toBe(true);
    expect(p.step).toBe(30);
    expect(p.hint).toBe('Step about 30° to your right. Raise the phone and look down.');
  });

  it('says where to start, when a ring is finished, and when everything is taken', () => {
    expect(plan(0).hint).toBe('Start anywhere. Phone at eye level.');
    expect(plan(12).hint).toBe('Ring 1 done! Raise the phone and look down, same 12 spots around.');
    expect(plan(24).hint).toMatch(/^Ring 2 done! Crouch/);
    const done = plan(36);
    expect(done.next).toBeNull();
    expect(done.shots.flat().every(s => s === 'done')).toBe(true);
  });
});

describe('multi-view capture (4 photos → Hunyuan3D-2mv)', () => {
  const at = (heading: number) => ({heading, pitch: 0, session: 1});
  const shootPosed = async (store: ReturnType<typeof createTestStore>, headings: number[]) => {
    for (const [i, h] of headings.entries()) await store.dispatch(processShot({path: `/shots/mv-${i}.jpg`, pose: at(h)}));
  };

  it('takes exactly four, makes white-background cut-outs and uploads them front, left, back, right', async () => {
    const services = createTestServices();
    const store = createTestStore({services, paired: true});
    store.dispatch(captureModeChanged('multi-view'));
    await shootPosed(store, [100, 10, 280, 190]); // walked right, as asked
    expect(selectCaptureProgress(store.getState())).toMatchObject({usable: 4, total: 4, canBuild: true, complete: true});
    await store.dispatch(buildModel({})).unwrap();
    expect(services.gateway.createCapture).toHaveBeenCalledWith(expect.anything(), 'multi-view', undefined);
    const uploads = (services.gateway.uploadPhoto as jest.Mock).mock.calls.map(c => [c[2].index, c[2].path]);
    expect(uploads).toEqual([0, 1, 2, 3].map(i => [i, `/shots/mv-${i}.jpg.ai.jpg`]));
  });

  it('swaps the side photos when the user walked left round the object', async () => {
    const services = createTestServices();
    const store = createTestStore({services, paired: true});
    store.dispatch(captureModeChanged('multi-view'));
    await shootPosed(store, [100, 190, 280, 10]);
    await store.dispatch(buildModel({})).unwrap();
    const paths = (services.gateway.uploadPhoto as jest.Mock).mock.calls.map(c => c[2].path);
    expect(paths).toEqual([0, 3, 2, 1].map(i => `/shots/mv-${i}.jpg.ai.jpg`));
  });

  it('guides each of the four photos a quarter turn apart', async () => {
    const store = createTestStore();
    store.dispatch(captureModeChanged('multi-view'));
    const p = selectCaptureProgress(store.getState());
    expect(currentInstruction('multi-view', p).headline).toBe('Photo 1 of 4 · front');
    expect(shotPlan(p)).toMatchObject({step: 90, hint: 'Start at the front of the object. Phone at eye level.'});
    await shoot(store, ['/s/1.jpg']);
    const p2 = selectCaptureProgress(store.getState());
    expect(currentInstruction('multi-view', p2).headline).toBe('Photo 2 of 4 · first side');
    expect(shotPlan(p2).hint).toBe('Step about 90° to your right. Phone at eye level.');
  });
});
