import React from 'react';
import {ActivityIndicator, Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewStyle} from 'react-native';
import {useTheme} from '@threed/theme';
import {AppText} from './AppText';
import {Gradient} from './Gradient';
import {Icon, type IconName} from './Icon';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  title: string;
  variant?: ButtonVariant;
  loading?: boolean;
  /** Vector icon shown before the title. */
  icon?: IconName;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function Button({title, variant = 'primary', loading = false, disabled, icon, compact, style, ...rest}: ButtonProps) {
  const {colors, radii, spacing, gradients} = useTheme();
  const isDisabled = disabled || loading;
  const background = {
    primary: colors.primary,
    secondary: colors.surfaceRaised,
    ghost: 'transparent',
    danger: colors.danger,
  }[variant];
  const textTone = variant === 'secondary' || variant === 'ghost' ? 'default' : 'inverse';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{disabled: !!isDisabled, busy: loading}}
      disabled={isDisabled}
      {...rest}
      style={({pressed}) => [
        styles.base,
        {
          // Primary draws the brand gradient underneath (below); the others are flat.
          backgroundColor: variant === 'primary' ? 'transparent' : background,
          borderRadius: radii.md,
          borderColor: variant === 'ghost' ? colors.border : variant === 'secondary' ? colors.border : 'transparent',
          opacity: isDisabled ? 0.55 : pressed ? 0.85 : 1,
          overflow: 'hidden',
        },
        style,
      ]}>
      {variant === 'primary' ? <Gradient colors={gradients.brand} direction="horizontal" style={StyleSheet.absoluteFill} /> : null}
      <View style={[styles.row, {paddingVertical: compact ? spacing.sm : spacing.md, paddingHorizontal: compact ? spacing.md : spacing.lg, gap: spacing.sm}]}>
        {loading ? (
          <ActivityIndicator testID="button-spinner" color={variant === 'primary' || variant === 'danger' ? '#FFFFFF' : colors.text} />
        ) : (
          <>
            {icon ? <Icon name={icon} size={compact ? 16 : 18} color={textTone === 'inverse' ? '#FFFFFF' : colors.text} /> : null}
            <AppText variant="heading" style={textTone === 'inverse' ? {color: '#FFFFFF'} : undefined}>
              {title}
            </AppText>
          </>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center', minHeight: 44},
  row: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center'},
});
