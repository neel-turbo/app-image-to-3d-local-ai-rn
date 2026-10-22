import React from 'react';
import {View} from 'react-native';
import {useTheme} from '@threed/theme';
import {Gradient} from './Gradient';

/** True when `value` is a usable 0..1 number (not NaN, Infinity, null or undefined). */
export function hasProgress(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function clampProgress(value: number | null | undefined): number {
  if (!hasProgress(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** "42%" — or null when there is no number to show (never "NaN%"). */
export function formatPercent(value: number | null | undefined): string | null {
  return hasProgress(value) ? `${Math.round(clampProgress(value) * 100)}%` : null;
}

/** Joins a stage label with its percentage, omitting the percentage when unknown. */
export function progressLabel(stage: string | null | undefined, value: number | null | undefined): string {
  const percent = formatPercent(value);
  const label = stage?.trim() ?? '';
  if (!percent) return label;
  return label ? `${label} · ${percent}` : percent;
}

export function ProgressBar({progress, testID}: {progress: number | null | undefined; testID?: string}) {
  const {colors, radii, gradients} = useTheme();
  const known = hasProgress(progress);
  const value = clampProgress(progress);
  return (
    <View
      testID={testID}
      accessibilityRole="progressbar"
      // No number known → announce "busy" instead of a made-up percentage.
      accessibilityValue={known ? {min: 0, max: 100, now: Math.round(value * 100)} : {min: 0, max: 100}}
      accessibilityState={{busy: !known}}
      style={{height: 8, borderRadius: radii.pill, backgroundColor: colors.surfaceRaised, overflow: 'hidden'}}>
      <Gradient colors={gradients.brand} direction="horizontal" style={{width: `${value * 100}%`, height: '100%'}} />
    </View>
  );
}
