import React from 'react';
import {View, type ViewProps} from 'react-native';
import {useTheme} from '@threed/theme';

export interface CardProps extends ViewProps {
  raised?: boolean;
}

export function Card({raised, style, ...rest}: CardProps) {
  const {colors, radii, spacing} = useTheme();
  return (
    <View
      {...rest}
      style={[
        {
          backgroundColor: raised ? colors.surfaceRaised : colors.surface,
          borderRadius: radii.lg,
          padding: spacing.lg,
          borderWidth: 1,
          borderColor: colors.border,
        },
        style,
      ]}
    />
  );
}
