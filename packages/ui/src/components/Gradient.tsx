import React, {useId} from 'react';
import {StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle} from 'react-native';
import Svg, {Defs, LinearGradient, Rect, Stop} from 'react-native-svg';

export interface GradientProps extends ViewProps {
  /** Two or more colours, spread evenly. */
  colors: readonly string[];
  /** Diagonal (default), or straight down. */
  direction?: 'diagonal' | 'vertical' | 'horizontal';
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}

const ENDS = {
  diagonal: {x1: '0', y1: '0', x2: '1', y2: '1'},
  vertical: {x1: '0', y1: '0', x2: '0', y2: '1'},
  horizontal: {x1: '0', y1: '0', x2: '1', y2: '0'},
} as const;

/** A view with a linear-gradient background (SVG, so no extra native module). */
export function Gradient({colors, direction = 'diagonal', style, children, ...rest}: GradientProps) {
  // SVG ids are global on web and per-document natively; keep them unique anyway.
  const id = `g${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <View {...rest} style={[styles.clip, style]}>
      <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <LinearGradient id={id} {...ENDS[direction]}>
            {colors.map((c, i) => (
              <Stop key={i} offset={colors.length === 1 ? 0 : i / (colors.length - 1)} stopColor={c} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({clip: {overflow: 'hidden'}});
