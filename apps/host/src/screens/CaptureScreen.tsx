import React, {useCallback, useMemo, useState} from 'react';
import {Image, Pressable, StyleSheet, View} from 'react-native';
import {useIsFocused, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useTrackScreen} from '@threed/analytics';
import {
  captureModeChanged,
  type NormRect,
  selectCapture,
  selectCaptureProgress,
  selectIsPaired,
  selectUsableShots,
  type ShotPose,
  useAppDispatch,
  useAppSelector,
} from '@threed/store';
import {AppText, Badge, Gradient, Icon, IconButton} from '@threed/ui';
import {useTheme} from '@threed/theme';
import {config} from '../config';
import {CAMERA_BAR_HEIGHT, CameraPanel} from '../features/capture/CameraPanel';
import {CaptureGuide, GUIDE_PANEL_HEIGHT} from '../features/capture/CaptureGuide';
import {currentInstruction, shotPlan} from '../features/capture/instructions';
import {MODES, modeInfo} from '../features/capture/modes';
import {imageUri} from '../features/capture/ShotStrip';
import {buildModel, processShot} from '../features/capture/thunks';
import {useGalleryImport} from '../features/capture/useGalleryImport';
import type {RootStackParamList} from '../navigation/types';

const TOP_BAR = 56;

/**
 * Full-screen camera. Everything floats over the preview: close, mode and toggles
 * at the top; gallery, shutter and the last photo at the bottom; a "Build 3D"
 * bubble pops up above the shutter once there are enough good photos.
 */
export function CaptureScreen() {
  useTrackScreen('Capture');
  const dispatch = useAppDispatch();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const {colors, spacing, radii, gradients} = useTheme();
  const capture = useAppSelector(selectCapture);
  const progress = useAppSelector(selectCaptureProgress);
  const paired = useAppSelector(selectIsPaired);
  const usable = useAppSelector(selectUsableShots);
  const busy = capture.status === 'uploading' || capture.status === 'building';
  const latest = capture.shots[capture.shots.length - 1];

  const [autoCapture, setAutoCapture] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [modeMenu, setModeMenu] = useState(false);
  const gallery = useGalleryImport();

  const onCaptured = useCallback((path: string, hint: NormRect | null, pose?: ShotPose) => dispatch(processShot({path, hint, pose})), [dispatch]);
  // Photo set / 4 photos: the ring being shot and where its photos were taken, so the camera waits for a new angle.
  const orbit = useMemo(() => {
    if (capture.mode === 'single-image') return null;
    const {next, step} = shotPlan(progress);
    if (!next) return null;
    const ringShots = usable.slice(next.ring * progress.perRing, (next.ring + 1) * progress.perRing);
    return {ring: next.ring, step, shots: ringShots.flatMap(s => (s.pose ? [s.pose] : []))};
  }, [capture.mode, progress, usable]);
  // The AI modes take a fixed number of photos; the photo set can always take more.
  const cameraDisabled = busy || (capture.mode !== 'photogrammetry' && progress.complete);
  const guidePanel = showGrid && !busy && capture.mode !== 'single-image';
  const instruction = currentInstruction(capture.mode, progress);
  const topInset = insets.top + TOP_BAR;

  const build = () => {
    if (!paired) return navigation.navigate('Main', {screen: 'Profile'});
    void dispatch(buildModel({}));
    navigation.goBack(); // Home shows the upload and build progress
  };

  const feedbackTone = latest?.status === 'rejected' ? 'danger' : latest?.status === 'warning' ? 'warning' : 'success';
  const guideBottom = CAMERA_BAR_HEIGHT + insets.bottom + spacing.sm;

  return (
    <View style={styles.root} testID="capture-screen">
      <CameraPanel
        fullScreen
        active={focused && !busy}
        disabled={cameraDisabled || gallery.importing}
        simulated={config.e2e}
        autoCapture={autoCapture}
        onCaptured={onCaptured}
        orbit={orbit}
        topInset={topInset + 44}
        bottomInset={insets.bottom}
        guide={
          showGrid && !busy
            ? live => <CaptureGuide mode={capture.mode} progress={progress} ringShots={orbit?.shots} pose={live.pose} orbit={live.orbit} bottomOffset={guideBottom} />
            : undefined
        }
        overlay={
          latest?.feedback ? (
            <View style={{alignSelf: 'center', marginTop: 'auto', marginBottom: (guidePanel ? GUIDE_PANEL_HEIGHT + spacing.md : 0) + (progress.canBuild ? 56 : 0)}}>
              <Badge testID="shot-feedback" tone={feedbackTone} label={latest.feedback} />
            </View>
          ) : null
        }
        controls={{
          left: (
            <IconButton
              testID="choose-from-gallery"
              icon="image-plus"
              label={capture.mode === 'single-image' ? 'Choose a photo from gallery' : 'Choose photos from gallery'}
              variant="glass"
              size={48}
              disabled={cameraDisabled || gallery.importing}
              onPress={gallery.choose}
            />
          ),
          right: (
            <Pressable testID="shots-thumb" accessibilityRole="button" accessibilityLabel={`${progress.usable} good photos. Back to Home`} onPress={() => navigation.goBack()}>
              <View style={[styles.thumb, {borderRadius: radii.md}]}>
                {latest?.subject?.previewPath || latest?.path ? (
                  <Image source={{uri: imageUri(latest.subject?.previewPath ?? latest.path)}} style={StyleSheet.absoluteFill} resizeMode="cover" />
                ) : (
                  <Icon name="image" size={22} color="#FFFFFF" />
                )}
                <Gradient colors={gradients.brand} style={styles.count}>
                  <AppText testID="shots-count" variant="caption" style={{color: '#FFFFFF'}}>{`${progress.usable}/${progress.total}`}</AppText>
                </Gradient>
              </View>
            </Pressable>
          ),
          above:
            progress.canBuild && !busy ? (
              <View style={{marginBottom: guidePanel ? GUIDE_PANEL_HEIGHT + spacing.md : 0, alignItems: 'center'}}>
                <Pressable testID="build-bubble" accessibilityRole="button" accessibilityLabel="Build the 3D model" onPress={build}>
                  <Gradient colors={progress.complete ? gradients.success : gradients.brand} direction="horizontal" style={[styles.bubble, {borderRadius: radii.pill}]}>
                    <Icon name="build" size={18} color="#FFFFFF" />
                    <AppText variant="heading" style={{color: '#FFFFFF'}}>
                      {paired ? `Build 3D · ${progress.usable} photos` : 'Pair your Mac to build'}
                    </AppText>
                    <Icon name="arrow-right" size={18} color="#FFFFFF" />
                  </Gradient>
                </Pressable>
                {/* Tooltip tail pointing at the shutter. */}
                <View style={[styles.tail, {borderTopColor: progress.complete ? gradients.success[1] : gradients.brand[1]}]} />
              </View>
            ) : null,
        }}
      />

      {/* Top bar: close · mode pill · toggles */}
      <View style={[styles.top, {paddingTop: insets.top + spacing.sm, paddingHorizontal: spacing.lg}]} pointerEvents="box-none">
        <View style={styles.row}>
          <IconButton testID="capture-close" icon="close" label="Close camera" variant="glass" size={40} onPress={() => navigation.goBack()} />
          <Pressable
            testID="mode-pill"
            accessibilityRole="button"
            accessibilityLabel={`Mode: ${modeInfo(capture.mode).title}. Change mode`}
            accessibilityState={{disabled: busy, expanded: modeMenu}}
            disabled={busy}
            onPress={() => setModeMenu(v => !v)}
            style={[styles.pill, {borderRadius: radii.pill, paddingHorizontal: spacing.md}]}>
            <Icon name={modeInfo(capture.mode).icon} size={16} color="#FFFFFF" />
            <AppText variant="heading" style={{color: '#FFFFFF'}}>{modeInfo(capture.mode).short}</AppText>
            <Icon name="chevron-down" size={16} color="#FFFFFF" />
          </Pressable>
          <View style={[styles.row, {gap: spacing.sm}]}>
            <IconButton testID="grid-toggle" icon="grid" label={showGrid ? 'Guide grid on' : 'Guide grid off'} variant="glass" size={40} active={showGrid} onPress={() => setShowGrid(v => !v)} />
            <IconButton
              testID="auto-capture-toggle"
              icon="auto"
              label={autoCapture ? 'Auto-capture on' : 'Auto-capture off'}
              accessibilityHint="Takes the photo by itself at a good angle once the object is framed and you hold steady."
              variant="glass"
              size={40}
              active={autoCapture}
              onPress={() => setAutoCapture(v => !v)}
            />
          </View>
        </View>
        <View style={{alignItems: 'center', marginTop: spacing.sm}} pointerEvents="none">
          <AppText testID="instruction-headline" variant="caption" style={styles.instruction}>{instruction.headline}</AppText>
        </View>

        {/* Mode menu: a tooltip under the pill. */}
        {modeMenu ? (
          <View testID="mode-menu" style={[styles.menu, {borderRadius: radii.lg, backgroundColor: colors.surface, borderColor: colors.border, marginTop: spacing.xs}]}>
            <View style={[styles.menuTail, {borderBottomColor: colors.surface}]} />
            {MODES.map(m => {
              const selected = m.mode === capture.mode;
              return (
                <Pressable
                  key={m.mode}
                  testID={`mode-option-${m.mode}`}
                  accessibilityRole="menuitem"
                  accessibilityState={{selected}}
                  onPress={() => {
                    setModeMenu(false);
                    if (!selected) dispatch(captureModeChanged(m.mode));
                  }}
                  style={({pressed}) => [styles.menuItem, {padding: spacing.md, gap: spacing.md, backgroundColor: pressed ? colors.surfaceRaised : 'transparent'}]}>
                  {selected ? (
                    <Gradient colors={gradients.brand} style={styles.menuIcon}>
                      <Icon name={m.icon} size={18} color="#FFFFFF" />
                    </Gradient>
                  ) : (
                    <View style={[styles.menuIcon, {backgroundColor: colors.surfaceRaised}]}>
                      <Icon name={m.icon} size={18} />
                    </View>
                  )}
                  <View style={{flex: 1}}>
                    <AppText variant="heading">{m.title}</AppText>
                    <AppText variant="caption" tone="muted">{m.detail}</AppText>
                  </View>
                  {selected ? <Icon name="check" size={18} color={colors.accent} /> : null}
                </Pressable>
              );
            })}
            {progress.usable > 0 ? (
              <AppText variant="caption" tone="muted" style={{paddingHorizontal: spacing.md, paddingBottom: spacing.md}}>
                Changing mode starts a new capture.
              </AppText>
            ) : null}
          </View>
        ) : null}
      </View>

      {gallery.note ? (
        <Pressable onPress={gallery.clearNote} style={[styles.note, {top: topInset + 48, borderRadius: radii.md, padding: spacing.md}]} testID="import-note">
          <AppText variant="caption" style={{color: '#FFFFFF'}}>{gallery.note}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: '#000'},
  top: {position: 'absolute', left: 0, right: 0, top: 0},
  row: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  pill: {flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, backgroundColor: 'rgba(0,0,0,0.5)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)'},
  instruction: {color: '#FFFFFF', backgroundColor: 'rgba(0,0,0,0.45)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, overflow: 'hidden'},
  menu: {alignSelf: 'center', width: 320, maxWidth: '100%', borderWidth: 1, overflow: 'visible'},
  menuTail: {position: 'absolute', top: -8, alignSelf: 'center', width: 0, height: 0, borderLeftWidth: 8, borderRightWidth: 8, borderBottomWidth: 8, borderLeftColor: 'transparent', borderRightColor: 'transparent'},
  menuItem: {flexDirection: 'row', alignItems: 'center'},
  menuIcon: {width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center'},
  thumb: {width: 52, height: 52, overflow: 'hidden', borderWidth: 2, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.4)'},
  count: {position: 'absolute', bottom: 0, left: 0, right: 0, alignItems: 'center', paddingVertical: 1},
  bubble: {flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18, paddingVertical: 12},
  tail: {width: 0, height: 0, borderLeftWidth: 8, borderRightWidth: 8, borderTopWidth: 8, borderLeftColor: 'transparent', borderRightColor: 'transparent'},
  note: {position: 'absolute', left: 16, right: 16, backgroundColor: 'rgba(0,0,0,0.7)'},
});
