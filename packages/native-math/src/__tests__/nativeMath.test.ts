import {TurboModuleRegistry} from 'react-native';
import {__resetNativeMathCache, createFakeMath, createNativeMath, DEFAULT_ANALYSIS_MAX_DIMENSION, getNativeMath, isNativeMathAvailable} from '..';

describe('native math adapter', () => {
  afterEach(() => __resetNativeMathCache());

  it('reports the C++ module as unavailable in Jest and explains how to fix it', () => {
    expect(isNativeMathAvailable()).toBe(false);
    expect(() => createNativeMath(null).coreVersion()).toThrow(/pod install \/ Gradle/);
  });

  it('looks the Turbo Module up lazily, once', () => {
    const get = jest.spyOn(TurboModuleRegistry, 'get');
    getNativeMath();
    getNativeMath();
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('NativeThreeDMath');
  });

  it('forwards every call to the native module with the default analysis size', async () => {
    const native = {
      analyzePhoto: jest.fn(async () => ({issue: 'ok'})),
      compareShots: jest.fn(() => ({distance: 10, advice: 'good'})),
      sha256File: jest.fn(async () => 'f'.repeat(64)),
      coreVersion: jest.fn(() => 'threed-math/1.0.0'),
    };
    const math = createNativeMath(native as never);
    await math.analyzePhoto('/a.jpg');
    expect(native.analyzePhoto).toHaveBeenCalledWith('/a.jpg', DEFAULT_ANALYSIS_MAX_DIMENSION);
    expect(math.compareShots('a', 'b')).toEqual({distance: 10, advice: 'good'});
    expect(await math.sha256File('/a.jpg')).toHaveLength(64);
    expect(math.coreVersion()).toBe('threed-math/1.0.0');
  });
});

describe('fake math (Jest/Detox stand-in)', () => {
  const math = createFakeMath();
  it.each([
    ['/shots/blurry-1.jpg', 'blurry'],
    ['/shots/dark.jpg', 'too-dark'],
    ['/shots/bright.jpg', 'overexposed'],
    ['/shots/flat.jpg', 'low-contrast'],
    ['/shots/unreadable.jpg', 'unreadable'],
    ['/shots/1.jpg', 'ok'],
  ])('%s -> %s', async (path, issue) => {
    expect((await math.analyzePhoto(path)).issue).toBe(issue);
  });

  it('identical scenes compare as too-similar, different ones as good', async () => {
    const a = await math.analyzePhoto('/shots/a.jpg');
    const same = await math.analyzePhoto('/shots/x-same-as-k.jpg');
    const same2 = await math.analyzePhoto('/shots/y-same-as-k.jpg');
    const b = await math.analyzePhoto('/shots/b.jpg');
    expect(math.compareShots(a.hash, a.hash).advice).toBe('too-similar');
    expect(math.compareShots(a.hash, b.hash).advice).toBe('good');
    expect(math.compareShots('xyz', b.hash)).toEqual({distance: -1, advice: 'invalid'});
    expect(same.hash).toHaveLength(16);
    expect(same.hash).toBe(same2.hash);
  });

  it('hashes deterministically', async () => {
    expect(await math.sha256File('/a')).toBe(await math.sha256File('/a'));
    expect(await math.sha256File('/a')).not.toBe(await math.sha256File('/b'));
  });
});
