import React from 'react';
import {Pressable, type PressableProps, type StyleProp, type ViewStyle} from 'react-native';
import {useTheme} from '@threed/theme';
import {Icon, type IconName} from './Icon';
import {Gradient} from './Gradient';

export interface IconButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  icon: IconName;
  /** Read by screen readers (there's no visible text). */
  label: string;
  /** glass: translucent dark disc for use over the camera. brand: gradient. */
  variant?: 'glass' | 'surface' | 'brand';
  size?: number;
  active?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** A round icon-only button, e.g. the camera's floating controls. */
export function IconButton({icon, label, variant = 'surface', size = 44, active, disabled, style, ...rest}: IconButtonProps) {
  const {colors, gradients} = useTheme();
  const disc = {width: size, height: size, borderRadius: size / 2, alignItems: 'center' as const, justifyContent: 'center' as const};
  const color = variant === 'surface' ? (active ? colors.accent : colors.text) : '#FFFFFF';
  const glyph = <Icon name={icon} size={Math.round(size * 0.48)} color={color} />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{disabled: !!disabled, selected: !!active}}
      disabled={disabled}
      hitSlop={6}
      {...rest}
      style={({pressed}) => [{opacity: disabled ? 0.4 : pressed ? 0.75 : 1}, style]}>
      {variant === 'brand' || (variant === 'glass' && active) ? (
        <Gradient colors={gradients.brand} style={disc}>
          {glyph}
        </Gradient>
      ) : (
        <Gradient
          colors={variant === 'glass' ? ['rgba(0,0,0,0.5)', 'rgba(0,0,0,0.35)'] : [colors.surfaceRaised, colors.surface]}
          style={[disc, {borderWidth: 1, borderColor: variant === 'glass' ? 'rgba(255,255,255,0.18)' : colors.border}]}>
          {glyph}
        </Gradient>
      )}
    </Pressable>
  );
}
