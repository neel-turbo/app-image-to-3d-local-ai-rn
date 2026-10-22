import {assistContextFor, assistShot, assistVerdict, type Shot} from '..';

const target = {rings: 3, perRing: 12, minimum: 20};
const metrics = (issue: string) => ({width: 4000, height: 3000, sharpness: 0.5, meanLuma: 0.5, clippedHighlights: 0, clippedShadows: 0, contrast: 0.4, hash: 'h', quality: 0.8, issue});
const shot = (id: string, extra: Partial<Shot> = {}): Shot => ({id, path: `/shots/${id}.jpg`, takenAt: 1, status: 'accepted', metrics: metrics('ok'), ...extra});
const subject = {
  found: true,
  source: 'mask',
  engine: 'apple-vision',
  areaFraction: 0.31234,
  box: {x: 0, y: 0.2, width: 0.5, height: 0.5},
  center: {x: 0.25, y: 0.45},
  touches: {left: true, right: false, top: false, bottom: false},
  components: 1,
};

describe('assist context', () => {
  it('photo set: places the shot in the 3 × 12 plan', () => {
    const usable = Array.from({length: 14}, (_, i) => shot(`s${i}`));
    const ctx = assistContextFor('photogrammetry', target, usable, usable[13]!);
    expect(ctx).toEqual({mode: 'photogrammetry', rings: 3, perRing: 12, ring: 2, shotInRing: 2, shotsTaken: 14, measured: {sharp: true, exposure: 'ok', texture: 'ok'}});
    expect(assistShot('photogrammetry', usable)?.id).toBe('s13');
  });

  it('single photo: sends the measurements, no ring', () => {
    const s = shot('one', {metrics: metrics('low-contrast'), subject});
    const ctx = assistContextFor('single-image', target, [s], s);
    expect(ctx).toEqual({mode: 'single-image', measured: {sharp: true, exposure: 'ok', texture: 'low', objectFound: true, objectArea: 0.312, cutOff: ['left'], objects: 1}});
    expect(assistShot('single-image', [s])).toBe(s);
  });

  it('says when no object was found and omits what was not measured', () => {
    const s = shot('x', {metrics: undefined, subject: {...subject, found: false}});
    expect(assistContextFor('single-image', target, [s], s)).toEqual({mode: 'single-image', measured: {objectFound: false}});
    const bare = shot('y', {metrics: undefined});
    expect(assistContextFor('single-image', target, [bare], bare)).toEqual({mode: 'single-image'});
  });

  it('turns the verdict into one line (and nothing for old gateways)', () => {
    const base = {objectName: 'Mug', tags: [], tips: [], photogrammetryFriendly: true, reason: '', model: 'm'};
    expect(assistVerdict({...base, mode: 'single-image', suitability: 'good'})).toBe('Good for a single-photo model');
    expect(assistVerdict({...base, mode: 'photogrammetry', suitability: 'poor'})).toBe('Poor for a photo-set model');
    expect(assistVerdict(base)).toBeNull();
  });
});
