import React from 'react';
import {Pressable, View} from 'react-native';
import {useTheme} from '@threed/theme';
import {AppText} from './AppText';

export interface ListItemProps {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  onPress?: () => void;
  testID?: string;
}

export function ListItem({title, subtitle, right, onPress, testID}: ListItemProps) {
  const {spacing, colors} = useTheme();
  return (
    <Pressable
      testID={testID}
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({pressed}) => ({
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: spacing.md,
        gap: spacing.md,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
        opacity: pressed ? 0.7 : 1,
      })}>
      <View style={{flex: 1, gap: spacing.xxs}}>
        <AppText variant="heading">{title}</AppText>
        {subtitle ? <AppText tone="muted" variant="caption">{subtitle}</AppText> : null}
      </View>
      {right}
    </Pressable>
  );
}
