import React from 'react';
import {ScrollView, StyleSheet, View, type ViewStyle} from 'react-native';
import {SafeAreaView, type Edge} from 'react-native-safe-area-context';
import {useTheme} from '@threed/theme';
import {Gradient} from './Gradient';

export interface ScreenProps {
  children: React.ReactNode;
  scroll?: boolean;
  padded?: boolean;
  edges?: Edge[];
  testID?: string;
  contentStyle?: ViewStyle;
}

export function Screen({children, scroll, padded = true, edges = ['top'], testID, contentStyle}: ScreenProps) {
  const {colors, spacing, gradients} = useTheme();
  const padding = padded ? {padding: spacing.lg, gap: spacing.lg} : null;
  return (
    // A soft vertical wash behind every screen (shell and mini apps alike).
    <SafeAreaView edges={edges} style={[styles.fill, {backgroundColor: colors.background}]} testID={testID}>
      <Gradient colors={gradients.backdrop} direction="vertical" style={StyleSheet.absoluteFill} pointerEvents="none" />
      {scroll ? (
        <ScrollView contentContainerStyle={[padding, contentStyle]} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.fill, padding, contentStyle]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({fill: {flex: 1}});
