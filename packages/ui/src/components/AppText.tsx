import React from 'react';
import {Text, type TextProps} from 'react-native';
import {useTheme, type TypographyVariant} from '@threed/theme';

export type TextTone = 'default' | 'muted' | 'primary' | 'accent' | 'success' | 'warning' | 'danger' | 'inverse';

export interface AppTextProps extends TextProps {
  variant?: TypographyVariant;
  tone?: TextTone;
  align?: 'left' | 'center' | 'right';
}

export function AppText({variant = 'body', tone = 'default', align, style, ...rest}: AppTextProps) {
  const {colors, typography} = useTheme();
  const color = {
    default: colors.text,
    muted: colors.textMuted,
    primary: colors.primary,
    accent: colors.accent,
    success: colors.success,
    warning: colors.warning,
    danger: colors.danger,
    inverse: colors.textInverse,
  }[tone];
  return <Text {...rest} style={[typography[variant], {color, textAlign: align}, style]} />;
}
