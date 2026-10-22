import React from 'react';
import {TextInput, View, type TextInputProps} from 'react-native';
import {useTheme} from '@threed/theme';
import {AppText} from './AppText';

export interface TextFieldProps extends TextInputProps {
  label: string;
  error?: string | null;
  hint?: string;
}

export function TextField({label, error, hint, style, ...rest}: TextFieldProps) {
  const {colors, radii, spacing, typography} = useTheme();
  return (
    <View style={{gap: spacing.xs}}>
      <AppText variant="caption" tone="muted">
        {label.toUpperCase()}
      </AppText>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.textMuted}
        {...rest}
        style={[
          typography.body,
          {
            color: colors.text,
            backgroundColor: colors.surfaceRaised,
            borderRadius: radii.md,
            paddingHorizontal: spacing.md,
            paddingVertical: spacing.md,
            borderWidth: 1,
            borderColor: error ? colors.danger : colors.border,
          },
          style,
        ]}
      />
      {error ? (
        <AppText variant="caption" tone="danger" accessibilityRole="alert">
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="caption" tone="muted">
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}
