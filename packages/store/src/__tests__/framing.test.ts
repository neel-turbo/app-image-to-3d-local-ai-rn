import {assessSubject, FRAMING, liveFramingAdvice, medianArea, sameBox, shotVerdict, smoothRect, type SubjectInfo} from '..';
import type {PhotoMetrics} from '../types';

const subject = (over: Partial<SubjectInfo> = {}): SubjectInfo => ({
  found: true,
  source: 'mask',
  engine: 'apple-vision',
  areaFraction: 0.25,
  box: {x: 0.25, y: 0.25, width: 0.5, height: 0.5},
  center: {x: 0.5, y: 0.5},
  touches: {left: false, right: false, top: false, bottom: false},
  components: 1,
  ...over,
});
const okMetrics: PhotoMetrics = {width: 4032, height: 3024, sharpness: 400, meanLuma: 128, clippedHighlights: 0, clippedShadows: 0, contrast: 40, hash: 'a'.repeat(16), quality: 0.9, issue: 'ok'};

describe('assessSubject (per-photo object checks)', () => {
  it.each([
    [subject({found: false}), 'no-object', 'reject'],
    [subject({touches: {left: false, right: false, top: true, bottom: false}}), 'cut-off', 'reject'],
    [subject({source: 'classic', touches: {left: true, right: false, top: false, bottom: false}}), 'cut-off', 'warn'],
    [subject({areaFraction: 0.01}), 'too-small', 'reject'],
    [subject({areaFraction: 0.05}), 'small', 'warn'],
    [subject({areaFraction: 0.8}), 'too-close', 'warn'],
    [subject({components: 3}), 'clutter', 'warn'],
    [subject({source: 'classic', components: 3}), null, 'ok'], // fallback blobs are not trusted for clutter
    [subject(), null, 'ok'],
  ])('%#: → %p / %p', (s, issue, severity) => {
    expect(assessSubject(s)).toMatchObject({issue, severity});
  });

  it('names the edge that is cut off', () => {
    expect(assessSubject(subject({touches: {left: false, right: true, top: false, bottom: false}})).message).toMatch(/at the right/);
  });

  it('flags a different distance compared to the other photos', () => {
    expect(assessSubject(subject({areaFraction: 0.1}), {medianArea: 0.25})).toMatchObject({issue: 'distance-changed', severity: 'warn'});
    expect(assessSubject(subject({areaFraction: 0.6}), {medianArea: 0.25})).toMatchObject({issue: 'distance-changed'});
    expect(assessSubject(subject({areaFraction: 0.2}), {medianArea: 0.25}).issue).toBeNull();
  });

  it('median needs at least 3 photos and ignores NaN', () => {
    expect(medianArea([0.2, 0.3])).toBeUndefined();
    expect(medianArea([0.2, NaN, 0.4, 0.3])).toBe(0.3);
    expect(medianArea([0.1, 0.2, 0.3, 0.4])).toBeCloseTo(0.25);
  });
});

describe('shotVerdict ordering with object checks', () => {
  it('blur beats a missing object; a missing object beats overlap advice', () => {
    expect(shotVerdict({...okMetrics, issue: 'blurry'}, undefined, subject({found: false})).feedback).toMatch(/blurry/);
    expect(shotVerdict(okMetrics, {distance: 1, advice: 'too-similar'}, subject({found: false})).feedback).toMatch(/Couldn’t find/);
  });
  it('object warnings come after overlap problems, and low texture last', () => {
    expect(shotVerdict(okMetrics, {distance: 40, advice: 'too-far'}, subject({areaFraction: 0.05})).feedback).toMatch(/Big jump/);
    expect(shotVerdict({...okMetrics, issue: 'low-contrast'}, undefined, subject({areaFraction: 0.05})).feedback).toMatch(/closer/);
    expect(shotVerdict(okMetrics, undefined, subject())).toEqual({status: 'accepted', feedback: 'Great shot.'});
    expect(shotVerdict(okMetrics)).toEqual({status: 'accepted', feedback: 'Great shot.'}); // no segmentation available
  });
});

describe('liveFramingAdvice (camera overlay)', () => {
  it.each([
    [null, 'find', false],
    [{x: 0, y: 0.3, width: 0.4, height: 0.4}, 'cut-off', false],
    [{x: 0.45, y: 0.45, width: 0.1, height: 0.1}, 'closer', false],
    [{x: 0.05, y: 0.05, width: 0.9, height: 0.9}, 'back', false],
    [{x: 0.1, y: 0.3, width: 0.35, height: 0.4}, 'left', false],
    [{x: 0.55, y: 0.3, width: 0.35, height: 0.4}, 'right', false],
    [{x: 0.3, y: 0.08, width: 0.4, height: 0.4}, 'up', false],
    [{x: 0.3, y: 0.52, width: 0.4, height: 0.4}, 'down', false],
    [{x: 0.3, y: 0.3, width: 0.4, height: 0.4}, 'ready', true],
  ])('%p → %p', (box, kind, ready) => {
    expect(liveFramingAdvice(box)).toMatchObject({kind, ready});
  });

  it('uses the shared thresholds', () => {
    const side = FRAMING.liveMinSide - 0.01;
    expect(liveFramingAdvice({x: 0.5 - side / 2, y: 0.5 - side / 2, width: side, height: side}).kind).toBe('closer');
  });

  it('smooths and compares boxes', () => {
    const a = {x: 0, y: 0, width: 0.4, height: 0.4};
    const b = {x: 0.2, y: 0.2, width: 0.4, height: 0.4};
    expect(smoothRect(null, a)).toBe(a);
    expect(smoothRect(a, null)).toBeNull();
    expect(smoothRect(a, b)).toEqual({x: 0.1, y: 0.1, width: 0.4, height: 0.4});
    expect(sameBox(a, {...a, x: 0.02})).toBe(true);
    expect(sameBox(a, b)).toBe(false);
    expect(sameBox(a, null)).toBe(false);
  });
});
