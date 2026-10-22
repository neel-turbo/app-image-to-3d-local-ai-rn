import React from 'react';
import {View} from 'react-native';
import type {CaptureState} from '@threed/store';
import {AppText, Banner, Button, Card, ProgressBar, progressLabel} from '@threed/ui';
import {useTheme} from '@threed/theme';

export interface BuildPanelProps {
  capture: CaptureState;
  usable: number;
  canBuild: boolean;
  paired: boolean;
  onBuild: () => void;
  onReset: () => void;
  onOpenGallery: () => void;
  onPair: () => void;
}

export function BuildPanel({capture, usable, canBuild, paired, onBuild, onReset, onOpenGallery, onPair}: BuildPanelProps) {
  const {spacing} = useTheme();
  const {status, job, error, uploaded} = capture;

  if (status === 'uploading') {
    return (
      <Card testID="build-uploading" style={{gap: spacing.sm}}>
        <AppText variant="heading">Sending photos to your Mac…</AppText>
        <ProgressBar progress={usable ? uploaded / usable : 0} />
        <AppText tone="muted">{`${uploaded} of ${usable}`}</AppText>
      </Card>
    );
  }
  if (status === 'building' && job) {
    return (
      <Card testID="build-running" style={{gap: spacing.sm}}>
        <AppText variant="heading">{job.state === 'queued' ? 'Waiting for your Mac' : 'Building 3D model'}</AppText>
        <ProgressBar testID="build-progress" progress={job.progress} />
        <AppText testID="build-progress-label" tone="muted">{progressLabel(job.stage, job.progress)}</AppText>
      </Card>
    );
  }
  if (status === 'succeeded') {
    return (
      <View style={{gap: spacing.sm}}>
        <Banner testID="build-succeeded" tone="success" title="Your 3D model is ready" message="It's in the Gallery." actionLabel="Open Gallery" onAction={onOpenGallery} />
        <Button title="New capture" icon="camera" variant="secondary" onPress={onReset} />
      </View>
    );
  }
  return (
    <View style={{gap: spacing.sm}}>
      {error ? <Banner testID="build-error" tone="danger" title="Something went wrong" message={error} /> : null}
      {!paired ? (
        <Banner tone="warning" title="Not paired with your Mac" message="Photos are analysed on the phone; building needs the ThreeD Gateway." actionLabel="Pair now" onAction={onPair} />
      ) : null}
      <View style={{flexDirection: 'row', gap: spacing.sm}}>
        <Button testID="build-button" style={{flex: 1}} icon="build" title="Build 3D" disabled={!canBuild || !paired} onPress={onBuild} />
        <Button testID="reset-button" variant="ghost" icon="refresh" title="Reset" disabled={!capture.shots.length} onPress={onReset} />
      </View>
    </View>
  );
}
