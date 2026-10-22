import React from 'react';
import {FlatList, Image, View} from 'react-native';
import type {Shot} from '@threed/store';
import {AppText} from '@threed/ui';
import {useTheme} from '@threed/theme';

const GLYPH: Record<Shot['status'], string> = {analyzing: '…', accepted: '✓', warning: '!', rejected: '✕', uploaded: '↑'};

/** Native file paths need a file:// URI for <Image>. */
export function imageUri(path: string): string {
  return /^(file|data|https?|content):/.test(path) ? path : `file://${path}`;
}

export function ShotStrip({shots}: {shots: Shot[]}) {
  const {colors, radii, spacing} = useTheme();
  if (!shots.length) return null;
  const color = (s: Shot) =>
    s.status === 'rejected' ? colors.danger : s.status === 'warning' ? colors.warning : s.status === 'analyzing' ? colors.textMuted : colors.success;
  return (
    <FlatList
      testID="shot-strip"
      horizontal
      data={shots}
      keyExtractor={s => s.id}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{gap: spacing.xs}}
      renderItem={({item, index}) => {
        const cutout = item.subject?.found ? item.subject.previewPath : undefined;
        return (
          <View
            testID={`shot-${index}`}
            accessibilityLabel={`Photo ${index + 1}: ${item.status}${item.feedback ? `, ${item.feedback}` : ''}`}
            style={{
              width: 44,
              height: 44,
              borderRadius: radii.sm,
              borderWidth: 2,
              borderColor: color(item),
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.surface,
              overflow: 'hidden',
            }}>
            {cutout ? (
              // The object cut out on the phone (transparent background).
              <Image testID={`shot-${index}-cutout`} source={{uri: imageUri(cutout)}} resizeMode="contain" style={{width: 38, height: 38}} />
            ) : null}
            <AppText
              variant="caption"
              style={[{color: color(item)}, cutout ? {position: 'absolute', right: 2, bottom: 0, fontSize: 11} : null]}>
              {GLYPH[item.status]}
            </AppText>
          </View>
        );
      }}
    />
  );
}
