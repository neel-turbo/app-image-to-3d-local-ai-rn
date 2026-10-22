import React from 'react';
import {getNativeMath} from '@threed/native-math';
import {AppText, Card} from '@threed/ui';
import {useTheme} from '@threed/theme';

/** Also an end-to-end probe: Detox asserts the C++ Turbo Module answers here. */
export function AboutSection({profileVersion}: {profileVersion: string}) {
  const {spacing} = useTheme();
  let core = 'unavailable';
  try {
    core = getNativeMath()?.coreVersion() ?? 'unavailable';
  } catch {
    core = 'unavailable';
  }
  return (
    <Card style={{gap: spacing.xs}}>
      <AppText variant="heading">About</AppText>
      <AppText testID="about-profile-version" tone="muted">{`Profile mini app ${profileVersion}`}</AppText>
      <AppText testID="about-native-core" tone="muted">{`Native math core: ${core}`}</AppText>
    </Card>
  );
}
