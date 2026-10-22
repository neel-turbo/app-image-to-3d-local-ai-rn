import React, {useState} from 'react';
import {Pressable, View} from 'react-native';
import type {CaptureMode} from '@threed/contracts';
import type {CaptureProgress} from '@threed/store';
import {AppText, Card, ProgressBar} from '@threed/ui';
import {useTheme} from '@threed/theme';
import {currentInstruction, MULTI_VIEW_TIPS, PREPARATION_TIPS, SINGLE_IMAGE_TIPS} from './instructions';

export function CaptureInstructions({mode, progress}: {mode: CaptureMode; progress: CaptureProgress}) {
  const {spacing} = useTheme();
  const [expanded, setExpanded] = useState(progress.usable === 0);
  const now = currentInstruction(mode, progress);
  const tips = mode === 'photogrammetry' ? PREPARATION_TIPS : mode === 'multi-view' ? MULTI_VIEW_TIPS : SINGLE_IMAGE_TIPS;
  return (
    <Card testID="capture-instructions" style={{gap: spacing.sm}}>
      <AppText variant="caption" tone="accent">
        {mode === 'photogrammetry' ? `${progress.usable}/${progress.total} GOOD PHOTOS` : mode === 'multi-view' ? `${progress.usable}/4 PHOTOS → AI` : 'SINGLE PHOTO → AI'}
      </AppText>
      <AppText testID="instruction-headline" variant="heading">
        {now.headline}
      </AppText>
      <AppText tone="muted">{now.detail}</AppText>
      {mode !== 'single-image' ? <ProgressBar testID="capture-progress" progress={progress.usable / progress.total} /> : null}
      <Pressable testID="instructions-toggle" accessibilityRole="button" onPress={() => setExpanded(v => !v)}>
        <AppText tone="primary" variant="caption">
          {expanded ? 'Hide capture tips ▲' : 'Show capture tips ▼'}
        </AppText>
      </Pressable>
      {expanded ? (
        <View testID="capture-tips" style={{gap: spacing.xs}}>
          {tips.map((tip, i) => (
            <AppText key={tip} tone="muted">{`${i + 1}. ${tip}`}</AppText>
          ))}
        </View>
      ) : null}
    </Card>
  );
}
