import React from 'react';
import {View} from 'react-native';
import {useTheme} from '@threed/theme';
import {AppText} from './AppText';

/** "Ada Lovelace" -> "AL", "  " -> "?" */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0]!.charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : '';
  return (first + last).toUpperCase();
}

export function Avatar({name, size = 72, testID}: {name: string; size?: number; testID?: string}) {
  const {colors} = useTheme();
  return (
    <View
      testID={testID}
      accessibilityLabel={`Avatar for ${name || 'unnamed user'}`}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: colors.primary,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <AppText variant="title" tone="inverse" style={{fontSize: size * 0.36, lineHeight: size * 0.44}}>
        {initialsOf(name)}
      </AppText>
    </View>
  );
}
