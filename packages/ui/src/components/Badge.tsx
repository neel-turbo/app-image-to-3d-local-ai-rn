import React from 'react';
import {View} from 'react-native';
import {useTheme} from '@threed/theme';
import {AppText} from './AppText';

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export function Badge({label, tone = 'neutral', testID}: {label: string; tone?: BadgeTone; testID?: string}) {
  const {colors, radii, spacing} = useTheme();
  const color = {neutral: colors.textMuted, success: colors.success, warning: colors.warning, danger: colors.danger, info: colors.accent}[tone];
  return (
    <View
      testID={testID}
      style={{
        alignSelf: 'flex-start',
        borderRadius: radii.pill,
        borderWidth: 1,
        borderColor: color,
        paddingHorizontal: spacing.sm,
        paddingVertical: spacing.xxs,
      }}>
      <AppText variant="caption" style={{color}}>
        {label}
      </AppText>
    </View>
  );
}
