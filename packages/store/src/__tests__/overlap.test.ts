import {angleBetween, assessOverlap, multiViewOrder, neighbourShot, objectStayedPut, type OverlapContext, type ShotPose, type SubjectInfo} from '..';
import type {ShotComparison} from '../types';

const at = (heading: number, pitch = 0, session = 1): ShotPose => ({heading: (heading + 360) % 360, pitch, session});
const object = (x = 0.5, area = 0.25, found = true): SubjectInfo => ({
  found,
  source: 'mask',
  engine: 'fake',
  areaFraction: area,
  box: {x: x - 0.25, y: 0.25, width: 0.5, height: 0.5},
  center: {x, y: 0.5},
  touches: {left: false, right: false, top: false, bottom: false},
  components: 1,
});
const same: ShotComparison = {distance: 1, advice: 'too-similar'};
const some: ShotComparison = {distance: 14, advice: 'good'};
const far: ShotComparison = {distance: 38, advice: 'too-far'};
const set = (turned: number | null, reference?: SubjectInfo): OverlapContext => ({mode: 'photogrammetry', step: 30, turned, reference});

describe('walking around the object vs turning on the spot', () => {
  it('a good step passes even when the whole background changed', () => {
    // Before: "Big jump from the last shot", although nothing was wrong.
    expect(assessOverlap(far, object(0.52, 0.24), set(30, object()))).toBeNull();
    expect(assessOverlap(some, object(), set(30, object()))).toBeNull();
  });

  it('the same turn with the object somewhere else in the frame is not a step around it', () => {
    expect(assessOverlap(far, object(0.85), set(30, object(0.5)))).toMatchObject({status: 'warning', feedback: expect.stringMatching(/turning on the spot/)});
    expect(assessOverlap(far, object(0.5, 0.08), set(30, object(0.5, 0.25)))).toMatchObject({status: 'warning'}); // stepped back a lot
  });

  it('a gap between photos is reported even when the pictures look alike', () => {
    for (const comparison of [some, far]) {
      expect(assessOverlap(comparison, object(), set(75, object()))).toEqual({status: 'warning', feedback: '75° from the nearest photo — take one in between for overlap.'});
    }
  });

  it('the same picture from the same spot is a duplicate; from a new spot it is a plain, round object', () => {
    expect(assessOverlap(same, object(), set(3, object()))).toMatchObject({status: 'rejected', feedback: expect.stringMatching(/walk about 30°/)});
    // Before: rejected, so a vase could never get past the second photo.
    expect(assessOverlap(same, object(), set(30, object()))).toMatchObject({status: 'warning', feedback: expect.stringMatching(/round and plain/)});
  });

  it('without motion data the picture decides alone, as before', () => {
    expect(assessOverlap(same, object(), set(null))?.status).toBe('rejected');
    expect(assessOverlap(far, object(), set(null))?.feedback).toMatch(/Big jump/);
    expect(assessOverlap(some, object(), set(null))).toBeNull();
    expect(assessOverlap(undefined, object(), undefined)).toBeNull();
    // No object found in one of them: the angle says it's a good step, nothing says otherwise.
    expect(assessOverlap(far, undefined, set(30, object()))).toBeNull();
  });
});

describe('4 photos, a quarter turn apart', () => {
  const four = (turned: number | null): OverlapContext => ({mode: 'multi-view', step: 90, turned});
  it('never asks for a photo in between', () => {
    expect(assessOverlap(far, object(), four(90))).toBeNull();
    expect(assessOverlap(far, object(), four(180))).toBeNull();
    expect(assessOverlap(far, object(), four(null))).toBeNull();
  });
  it('accepts sides that look alike, but not the same side twice', () => {
    expect(assessOverlap(same, object(), four(90))).toBeNull();
    expect(assessOverlap(same, object(), four(5))).toMatchObject({status: 'rejected', feedback: expect.stringMatching(/90°/)});
    expect(assessOverlap(same, object(), four(null))?.status).toBe('rejected');
  });
  it('puts each photo on the side it was taken from', () => {
    const shots = (...h: number[]) => h.map(x => ({pose: at(x)}));
    expect(multiViewOrder(shots(0, -90, -180, -270))).toEqual([0, 1, 2, 3]); // walked right
    expect(multiViewOrder(shots(0, 90, 180, 270))).toEqual([0, 3, 2, 1]); // walked left
    expect(multiViewOrder(shots(10, -170, -255, -85))).toEqual([0, 3, 1, 2]); // second one retaken at the end, a few degrees off
    expect(multiViewOrder(shots(0, -10, -180, -270))).toEqual([0, 1, 2, 3]); // two on one side: keep the order taken
    expect(multiViewOrder([{}, {}, {}, {}])).toEqual([0, 1, 2, 3]);
  });
});

describe('which photo to compare with', () => {
  it('measures the angle between camera directions, height included', () => {
    expect(angleBetween(at(350), at(20))).toBeCloseTo(30);
    expect(angleBetween(at(0, 0), at(0, -40))).toBeCloseTo(40);
    expect(angleBetween(at(0, -40), at(30, -40))).toBeCloseTo(22.9, 0); // rings from above are tighter
    expect(angleBetween(at(0), at(0))).toBe(0);
    expect(angleBetween(at(0, 0, 1), at(0, 0, 2))).toBeNull();
    expect(angleBetween(undefined, at(0))).toBeNull();
  });

  it('takes the nearest by angle, or the last one without motion data', () => {
    const [a, b, c] = [{id: 'a', pose: at(0)}, {id: 'b', pose: at(30)}, {id: 'c', pose: at(60)}];
    expect(neighbourShot([a, b, c], at(0, -40))).toMatchObject({shot: {id: 'a'}, turned: expect.closeTo(40)}); // first photo of the next ring
    expect(neighbourShot([a, b, c], at(33))?.shot.id).toBe('b');
    expect(neighbourShot([a, b, c], undefined)).toEqual({shot: c, turned: null});
    expect(neighbourShot([a, b, c], at(0, 0, 2))).toEqual({shot: c, turned: null});
    expect(neighbourShot([], at(0))).toBeNull();
  });

  it('knows when the object stayed in place, moved, or was not found', () => {
    expect(objectStayedPut(object(0.5), object(0.6, 0.3))).toBe(true);
    expect(objectStayedPut(object(0.5), object(0.8))).toBe(false);
    expect(objectStayedPut(object(), object(0.5, 0.25, false))).toBeNull();
  });
});
