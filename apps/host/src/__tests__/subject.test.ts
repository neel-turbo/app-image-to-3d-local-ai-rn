import {captureModeChanged} from '@threed/store';
import {createFakeMath} from '@threed/native-math';
import {createFakeSegmenter} from '@threed/native-vision';
import {createTestServices, createTestStore} from '@test/utils';
import {analyzeSubject, subjectFiles} from '../features/capture/subject';
import {buildModel, processShot} from '../features/capture/thunks';

describe('analyzeSubject — platform ML mask, C++ refinement, fallback', () => {
  it('uses the platform mask when the model finds the object, and writes the preview cut-out', async () => {
    const math = createFakeMath();
    const processSubject = jest.spyOn(math, 'processSubject');
    const segmenter = createFakeSegmenter({engine: 'apple-vision'});
    const segment = jest.spyOn(segmenter, 'segment');
    const s = await analyzeSubject({math, segmenter}, '/shots/1.jpg', 'photogrammetry', {x: 0.3, y: 0.3, width: 0.4, height: 0.4});
    expect(segment).toHaveBeenCalledWith('/shots/1.jpg', '/shots/1.jpg.mask.png');
    expect(processSubject).toHaveBeenCalledWith('/shots/1.jpg', expect.objectContaining({
      maskPath: '/shots/1.jpg.mask.png',
      previewPath: '/shots/1.jpg.cutout.png',
      aiPath: '', // photo sets keep the full photo for Object Capture
      hintUpright: true,
      hintWidth: 0.4,
    }));
    expect(s).toMatchObject({found: true, source: 'mask', engine: 'fake', previewPath: '/shots/1.jpg.cutout.png'});
  });

  it('trusts the model when it sees no object (no C++ guess, no cut-out)', async () => {
    const math = createFakeMath();
    const processSubject = jest.spyOn(math, 'processSubject');
    const s = await analyzeSubject({math, segmenter: createFakeSegmenter()}, '/shots/no-object.jpg', 'photogrammetry');
    expect(processSubject).not.toHaveBeenCalled();
    expect(s).toMatchObject({found: false, source: 'mask'});
  });

  it('falls back to C++ segmentation with the platform saliency hint (stored orientation)', async () => {
    const math = createFakeMath();
    const processSubject = jest.spyOn(math, 'processSubject');
    const segmenter = createFakeSegmenter({
      segment: async () => ({engine: 'none', found: false, width: 0, height: 0, hintX: 0.2, hintY: 0.1, hintWidth: 0.5, hintHeight: 0.6, ms: 3, error: 'unsupported'}),
    });
    const s = await analyzeSubject({math, segmenter}, '/shots/2.jpg', 'photogrammetry');
    expect(processSubject).toHaveBeenCalledWith('/shots/2.jpg', expect.objectContaining({maskPath: '', hintX: 0.2, hintUpright: false}));
    expect(s).toMatchObject({found: true, source: 'classic', engine: 'none'});
  });

  it('survives a segmenter that throws, and a shell without the C++ subject code', async () => {
    const math = createFakeMath();
    const broken = createFakeSegmenter({segment: async () => Promise.reject(new Error('boom'))});
    await expect(analyzeSubject({math, segmenter: broken}, '/shots/3.jpg', 'photogrammetry')).resolves.toMatchObject({source: 'classic'});
    const oldMath = {...createFakeMath(), processSubject: undefined};
    await expect(analyzeSubject({math: oldMath, segmenter: broken}, '/shots/3.jpg', 'photogrammetry')).resolves.toBeUndefined();
    const failing = createFakeMath({processSubject: async () => Promise.reject(new Error('native crash'))});
    await expect(analyzeSubject({math: failing, segmenter: null}, '/shots/3.jpg', 'photogrammetry')).resolves.toBeUndefined();
  });

  it('single-photo mode also renders the centred white-background image for the AI', async () => {
    const math = createFakeMath();
    const processSubject = jest.spyOn(math, 'processSubject');
    await analyzeSubject({math, segmenter: null}, '/shots/4.jpg', 'single-image');
    expect(processSubject).toHaveBeenCalledWith('/shots/4.jpg', expect.objectContaining({aiPath: subjectFiles('/shots/4.jpg').ai, aiSize: 1024}));
  });
});

describe('processShot with object checks', () => {
  it('rejects a photo where the object is cut off, and accepts a well framed one', async () => {
    const store = createTestStore();
    await store.dispatch(processShot({path: '/shots/cutoff-left.jpg'}));
    await store.dispatch(processShot({path: '/shots/ok.jpg', hint: {x: 0.3, y: 0.3, width: 0.4, height: 0.4}}));
    const [cut, ok] = store.getState().capture.shots;
    expect(cut).toMatchObject({status: 'rejected', feedback: expect.stringMatching(/cut off at the left/)});
    expect(ok).toMatchObject({status: 'accepted', subject: {found: true, previewPath: '/shots/ok.jpg.cutout.png'}});
  });

  it('warns when the distance changes compared with the other photos', async () => {
    const store = createTestStore();
    for (const p of ['/s/a.jpg', '/s/b.jpg', '/s/c.jpg']) await store.dispatch(processShot({path: p}));
    await store.dispatch(processShot({path: '/s/far-d.jpg'}));
    expect(store.getState().capture.shots[3]).toMatchObject({status: 'warning', feedback: 'Keep the same distance as your other photos.'});
  });

  it('does not segment unreadable photos', async () => {
    const math = createFakeMath();
    const processSubject = jest.spyOn(math, 'processSubject');
    const store = createTestStore({services: createTestServices({math})});
    await store.dispatch(processShot({path: '/shots/unreadable.jpg'}));
    expect(processSubject).not.toHaveBeenCalled();
  });
});

describe('buildModel uploads', () => {
  it('single-photo AI uploads the cut-out on white (with its own checksum)', async () => {
    const services = createTestServices();
    const sha = jest.spyOn(services.math, 'sha256File');
    const store = createTestStore({services, paired: true});
    store.dispatch(captureModeChanged('single-image'));
    await store.dispatch(processShot({path: '/shots/mug.jpg'}));
    await store.dispatch(buildModel({}));
    expect(services.gateway.uploadPhoto).toHaveBeenCalledWith(expect.anything(), expect.any(String), expect.objectContaining({path: '/shots/mug.jpg.ai.jpg', index: 0}));
    expect(sha).toHaveBeenCalledWith('/shots/mug.jpg.ai.jpg');
  });

  it('photo sets upload the original photos', async () => {
    const services = createTestServices();
    const store = createTestStore({services, paired: true});
    for (let i = 0; i < 20; i++) await store.dispatch(processShot({path: `/set/${i}.jpg`}));
    await store.dispatch(buildModel({}));
    expect(services.gateway.uploadPhoto).toHaveBeenCalledTimes(20);
    expect(services.gateway.uploadPhoto.mock.calls.every(c => !String(c[2].path).includes('.ai.'))).toBe(true);
  });
});
