import React from 'react';
import {View} from 'react-native';
import {useTheme} from '@threed/theme';
import {AppText} from './AppText';
import {Button} from './Button';

export interface EmptyStateProps {
  glyph?: string;
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  testID?: string;
}

export function EmptyState({glyph = '◇', title, message, actionLabel, onAction, testID}: EmptyStateProps) {
  const {spacing} = useTheme();
  return (
    <View testID={testID} style={{alignItems: 'center', justifyContent: 'center', padding: spacing.xxl, gap: spacing.md}}>
      <AppText variant="display" tone="accent">
        {glyph}
      </AppText>
      <AppText variant="title" align="center">
        {title}
      </AppText>
      {message ? (
        <AppText tone="muted" align="center">
          {message}
        </AppText>
      ) : null}
      {actionLabel && onAction ? <Button title={actionLabel} onPress={onAction} /> : null}
    </View>
  );
}
