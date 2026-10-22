import type {CaptureMode} from '@threed/contracts';
import type {IconName} from '@threed/ui';

/** How each capture mode is presented: one source of truth for Home and the camera. */
export const MODES: ReadonlyArray<{mode: CaptureMode; title: string; short: string; detail: string; icon: IconName}> = [
  {mode: 'photogrammetry', title: 'Photo set', short: 'Photo set', detail: '3 rings × 12 photos · most accurate, real colours', icon: 'orbit'},
  {mode: 'multi-view', title: '4 photos (AI)', short: '4 photos AI', detail: 'Front, sides and back · AI sees every side', icon: 'layers'},
  {mode: 'single-image', title: '1 photo (AI)', short: '1 photo AI', detail: 'One photo · AI guesses the hidden sides', icon: 'sparkles'},
];

export const modeInfo = (mode: CaptureMode) => MODES.find(m => m.mode === mode) ?? MODES[0]!;
