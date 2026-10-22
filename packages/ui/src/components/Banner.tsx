import React from 'react';
import {View} from 'react-native';
import {useTheme} from '@threed/theme';
import {AppText} from './AppText';
import {Button} from './Button';

export type BannerTone = 'info' | 'success' | 'warning' | 'danger';

export interface BannerProps {
  tone?: BannerTone;
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  testID?: string;
}

export function Banner({tone = 'info', title, message, actionLabel, onAction, testID}: BannerProps) {
  const {colors, radii, spacing} = useTheme();
  const color = {info: colors.accent, success: colors.success, warning: colors.warning, danger: colors.danger}[tone];
  return (
    <View
      testID={testID}
      style={{
        borderLeftWidth: 4,
        borderLeftColor: color,
        backgroundColor: colors.surface,
        borderRadius: radii.md,
        padding: spacing.md,
        gap: spacing.xs,
      }}>
      {/* Role on the title (not the container) so the action button stays reachable. */}
      <AppText variant="heading" accessibilityRole={tone === 'danger' ? 'alert' : 'header'}>
        {title}
      </AppText>
      {message ? <AppText tone="muted">{message}</AppText> : null}
      {actionLabel && onAction ? <Button title={actionLabel} variant="secondary" compact onPress={onAction} /> : null}
    </View>
  );
}
