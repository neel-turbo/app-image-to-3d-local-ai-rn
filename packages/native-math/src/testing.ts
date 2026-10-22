import type {PhotoMetrics, ShotComparison, SubjectOptions, SubjectResult} from '../specs/NativeThreeDMath';
import type {NativeMath} from './index';

function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function popcount32(n: number): number {
  let v = n - ((n >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/**
 * Deterministic JS stand-in for the C++ module, used by Jest and the Detox
 * "simulated camera" build. Behaviour is driven by the file name so tests can
 * ask for specific outcomes: `...blurry...`, `...dark...`, `...bright...`,
 * `...flat...`, `...unreadable...`; files containing the same `same-as-<id>`
 * token get identical hashes (simulates not moving between shots).
 * Subject tokens: `...no-object...`, `...cutoff-<left|right|top|bottom>...`,
 * `...tiny...`, `...small...`, `...huge...`, `...clutter...`, `...far...`
 * (area x0.4) and `...near...` (area x2.5).
 */
export function createFakeMath(overrides: Partial<NativeMath> = {}): NativeMath {
  const hashFor = (path: string) => {
    const same = /same-as-(\w+)/.exec(path);
    const key = same ? same[1]! : path;
    return fnv1a(key).toString(16).padStart(8, '0') + fnv1a(`${key}#2`).toString(16).padStart(8, '0');
  };
  const base: NativeMath = {
    async analyzePhoto(path: string): Promise<PhotoMetrics> {
      const issue = /unreadable/.test(path)
        ? 'unreadable'
        : /blurry/.test(path)
          ? 'blurry'
          : /dark/.test(path)
            ? 'too-dark'
            : /bright/.test(path)
              ? 'overexposed'
              : /flat/.test(path)
                ? 'low-contrast'
                : 'ok';
      return {
        width: issue === 'unreadable' ? 0 : 4032,
        height: issue === 'unreadable' ? 0 : 3024,
        sharpness: issue === 'blurry' ? 12 : 420,
        meanLuma: issue === 'too-dark' ? 20 : issue === 'overexposed' ? 240 : 128,
        clippedHighlights: issue === 'overexposed' ? 0.3 : 0.01,
        clippedShadows: issue === 'too-dark' ? 0.5 : 0.01,
        contrast: issue === 'low-contrast' ? 6 : 48,
        hash: hashFor(path),
        quality: issue === 'ok' ? 0.92 : issue === 'low-contrast' ? 0.55 : 0.2,
        issue,
      };
    },
    compareShots(previousHash: string, nextHash: string): ShotComparison {
      if (!/^[0-9a-f]{16}$/i.test(previousHash) || !/^[0-9a-f]{16}$/i.test(nextHash)) {
        return {distance: -1, advice: 'invalid'};
      }
      const hi = parseInt(previousHash.slice(0, 8), 16) ^ parseInt(nextHash.slice(0, 8), 16);
      const lo = parseInt(previousHash.slice(8), 16) ^ parseInt(nextHash.slice(8), 16);
      const distance = popcount32(hi >>> 0) + popcount32(lo >>> 0);
      // Random 64-bit hashes differ by ~32 bits; the fake treats anything but
      // identical hashes as a good step so happy-path flows stay green.
      return {distance, advice: distance <= 3 ? 'too-similar' : 'good'};
    },
    async sha256File(path: string): Promise<string> {
      const part = fnv1a(path).toString(16).padStart(8, '0');
      return part.repeat(8);
    },
    async processSubject(photoPath: string, options: SubjectOptions): Promise<SubjectResult> {
      const none: SubjectResult = {
        found: false, source: 'none', areaFraction: 0, x: 0, y: 0, width: 0, height: 0, centerX: 0.5, centerY: 0.5,
        touchesLeft: false, touchesRight: false, touchesTop: false, touchesBottom: false, components: 0,
        orientation: 1, previewPath: '', aiPath: '', ms: 1, error: '',
      };
      if (/unreadable/.test(photoPath)) return {...none, error: 'unreadable'};
      if (/no-object/.test(photoPath)) return {...none, source: options.maskPath ? 'mask' : 'classic'};
      let area = /tiny/.test(photoPath) ? 0.01 : /small/.test(photoPath) ? 0.05 : /huge/.test(photoPath) ? 0.82 : 0.22;
      if (/far/.test(photoPath)) area *= 0.4;
      if (/near/.test(photoPath)) area *= 2.5;
      const side = Math.sqrt(area);
      const cut = /cutoff-(left|right|top|bottom)/.exec(photoPath)?.[1];
      return {
        ...none,
        found: true,
        source: options.maskPath ? 'mask' : 'classic',
        areaFraction: area,
        x: cut === 'left' ? 0 : 0.5 - side / 2,
        y: cut === 'top' ? 0 : 0.5 - side / 2,
        width: side,
        height: side,
        touchesLeft: cut === 'left',
        touchesRight: cut === 'right',
        touchesTop: cut === 'top',
        touchesBottom: cut === 'bottom',
        components: /clutter/.test(photoPath) ? 3 : 1,
        previewPath: options.previewPath ?? '',
        aiPath: options.aiPath ?? '',
      };
    },
    coreVersion: () => 'fake-math/1.0.0',
  };
  return {...base, ...overrides};
}
