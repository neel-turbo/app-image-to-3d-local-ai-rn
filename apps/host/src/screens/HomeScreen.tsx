import React from 'react';
import {Image, Pressable, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useTrackScreen} from '@threed/analytics';
import {
  captureModeChanged,
  captureReset,
  selectCapture,
  selectCaptureProgress,
  selectIsPaired,
  useAppDispatch,
  useAppSelector,
} from '@threed/store';
import {AppText, Banner, Button, Card, Gradient, Icon, Screen} from '@threed/ui';
import {useTheme} from '@threed/theme';
import {AssistCard} from '../features/capture/AssistCard';
import {BuildPanel} from '../features/capture/BuildPanel';
import {CaptureInstructions} from '../features/capture/CaptureInstructions';
import {MODES} from '../features/capture/modes';
import {ShotStrip, imageUri} from '../features/capture/ShotStrip';
import {buildModel, requestAssist} from '../features/capture/thunks';
import {useGalleryImport} from '../features/capture/useGalleryImport';
import type {RootStackParamList} from '../navigation/types';

/** Home: pick how to capture, open the full-screen camera, follow the build. */
export function HomeScreen() {
  useTrackScreen('Home');
  const dispatch = useAppDispatch();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const capture = useAppSelector(selectCapture);
  const progress = useAppSelector(selectCaptureProgress);
  const paired = useAppSelector(selectIsPaired);
  const {colors, spacing, radii, gradients} = useTheme();
  const busy = capture.status === 'uploading' || capture.status === 'building';
  const latest = capture.shots[capture.shots.length - 1];
  const cutout = latest?.subject?.found ? latest.subject.previewPath : undefined;
  const gallery = useGalleryImport();
  const cameraDisabled = busy || (capture.mode !== 'photogrammetry' && progress.complete);
  const started = capture.shots.length > 0 || capture.status !== 'idle';

  const openCamera = () => navigation.navigate('Capture');
  const toProfile = () => navigation.navigate('Main', {screen: 'Profile'});

  return (
    <Screen scroll testID="home-screen">
      {/* Header */}
      <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}}>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: spacing.sm}}>
          <Gradient colors={gradients.brand} style={{width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center'}}>
            <Icon name="cube" size={20} color="#FFFFFF" />
          </Gradient>
          <View>
            <AppText variant="title">ThreeD</AppText>
            <AppText variant="caption" tone="muted">Photos to 3D, on your own Mac</AppText>
          </View>
        </View>
        <Pressable
          testID="gateway-badge"
          accessibilityRole="button"
          accessibilityLabel={paired ? 'Mac connected' : 'Mac not paired. Pair it in Profile'}
          onPress={toProfile}
          style={{flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radii.pill, borderWidth: 1, borderColor: paired ? colors.success : colors.warning}}>
          <Icon name={paired ? 'wifi' : 'wifi-off'} size={14} color={paired ? colors.success : colors.warning} />
          <AppText variant="caption" style={{color: paired ? colors.success : colors.warning}}>{paired ? 'Mac connected' : 'Mac not paired'}</AppText>
        </Pressable>
      </View>

      {/* Hero: open the camera */}
      <Gradient colors={gradients.brand} style={{borderRadius: radii.xl, padding: spacing.xl, gap: spacing.md}}>
        <View style={{flexDirection: 'row', alignItems: 'center', gap: spacing.sm}}>
          <Icon name="scan" size={22} color="#FFFFFF" />
          <AppText variant="caption" style={{color: 'rgba(255,255,255,0.85)', letterSpacing: 1}}>{MODES.find(m => m.mode === capture.mode)!.title.toUpperCase()}</AppText>
        </View>
        <AppText variant="display" style={{color: '#FFFFFF'}}>{started ? 'Keep capturing' : 'Turn any object into 3D'}</AppText>
        <AppText style={{color: 'rgba(255,255,255,0.9)'}}>
          {started ? `${progress.usable} of ${progress.total} good photos so far.` : 'The camera shows you where to stand for every photo.'}
        </AppText>
        <View style={{flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs}}>
          <Pressable
            testID="open-camera"
            accessibilityRole="button"
            accessibilityLabel="Open camera"
            disabled={busy}
            onPress={openCamera}
            style={({pressed}) => ({flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, backgroundColor: '#FFFFFF', borderRadius: radii.md, paddingVertical: spacing.md, opacity: busy ? 0.5 : pressed ? 0.85 : 1})}>
            <Icon name="camera" size={20} color={gradients.brand[1]} />
            <AppText variant="heading" style={{color: gradients.brand[1]}}>Open camera</AppText>
          </Pressable>
          <Pressable
            testID="choose-from-gallery"
            accessibilityRole="button"
            accessibilityLabel={capture.mode === 'single-image' ? 'Choose a photo from gallery' : 'Choose photos from gallery'}
            accessibilityHint="Pick photos you already took. The object is found and the background removed automatically."
            accessibilityState={{disabled: cameraDisabled || gallery.importing, busy: gallery.importing}}
            disabled={cameraDisabled || gallery.importing}
            onPress={gallery.choose}
            style={({pressed}) => ({width: 52, alignItems: 'center', justifyContent: 'center', borderRadius: radii.md, borderWidth: 1, borderColor: 'rgba(255,255,255,0.6)', opacity: cameraDisabled ? 0.5 : pressed ? 0.75 : 1})}>
            <Icon name="image-plus" size={20} color="#FFFFFF" />
          </Pressable>
        </View>
      </Gradient>
      {gallery.note ? <Banner testID="import-note" tone="warning" title="Photos" message={gallery.note} /> : null}

      {/* Modes */}
      <View style={{gap: spacing.sm}} accessibilityRole="radiogroup">
        <AppText variant="heading">How do you want to capture?</AppText>
        {MODES.map(m => {
          const selected = m.mode === capture.mode;
          const testID = {photogrammetry: 'mode-photogrammetry', 'single-image': 'mode-single', 'multi-view': 'mode-multi'}[m.mode];
          return (
            <Pressable
              key={m.mode}
              testID={testID}
              accessibilityRole="radio"
              accessibilityLabel={`${m.title}. ${m.detail}`}
              accessibilityState={{selected, disabled: busy}}
              disabled={busy}
              onPress={() => !selected && dispatch(captureModeChanged(m.mode))}
              style={({pressed}) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.md,
                padding: spacing.md,
                borderRadius: radii.lg,
                borderWidth: selected ? 2 : 1,
                borderColor: selected ? gradients.brand[1] : colors.border,
                backgroundColor: pressed ? colors.surfaceRaised : colors.surface,
                opacity: busy ? 0.6 : 1,
              })}>
              {selected ? (
                <Gradient colors={gradients.brand} style={{width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center'}}>
                  <Icon name={m.icon} size={22} color="#FFFFFF" />
                </Gradient>
              ) : (
                <View style={{width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceRaised}}>
                  <Icon name={m.icon} size={22} color={colors.textMuted} />
                </View>
              )}
              <View style={{flex: 1}}>
                <AppText variant="heading">{m.title}</AppText>
                <AppText variant="caption" tone="muted">{m.detail}</AppText>
              </View>
              {selected ? <Icon name="check" size={20} color={gradients.brand[1]} /> : null}
            </Pressable>
          );
        })}
      </View>

      {/* The capture so far */}
      <CaptureInstructions mode={capture.mode} progress={progress} />

      {cutout ? (
        <Card testID="object-preview" style={{flexDirection: 'row', alignItems: 'center', gap: spacing.md}}>
          <Image
            testID="object-preview-image"
            source={{uri: imageUri(cutout)}}
            resizeMode="contain"
            style={{width: 88, height: 88}}
            accessibilityLabel="Last photo with the background removed"
          />
          <View style={{flex: 1, gap: spacing.xs}}>
            <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
              <Icon name="wand" size={14} color={colors.accent} />
              <AppText variant="caption" tone="accent">OBJECT ONLY · BACKGROUND REMOVED</AppText>
            </View>
            <AppText tone="muted">
              {latest?.subject?.engine && latest.subject.engine !== 'none'
                ? `Found on the phone by ${latest.subject.engine === 'apple-vision' ? 'Apple Vision' : latest.subject.engine === 'mlkit' ? 'ML Kit' : latest.subject.engine}.`
                : 'Found on the phone (C++ fallback).'}
            </AppText>
          </View>
        </Card>
      ) : null}

      <ShotStrip shots={capture.shots} />

      {paired && progress.usable > 0 && capture.status === 'capturing' ? (
        capture.assist ? (
          <AssistCard assist={capture.assist} loading={capture.assistStatus === 'loading'} onAskAgain={() => dispatch(requestAssist())} />
        ) : (
          <Button
            testID="assist-button"
            variant="secondary"
            icon="bot"
            title={capture.mode === 'photogrammetry' ? 'Ask local AI for tips on this ring' : 'Ask local AI: is this photo good for 3D?'}
            loading={capture.assistStatus === 'loading'}
            onPress={() => dispatch(requestAssist())}
          />
        )
      ) : null}
      {capture.assistStatus === 'failed' ? <Banner tone="warning" title="AI assistant unavailable" message="Is Ollama running on your Mac?" /> : null}

      <BuildPanel
        capture={capture}
        usable={progress.usable}
        canBuild={progress.canBuild}
        paired={paired}
        onBuild={() => dispatch(buildModel({}))}
        onReset={() => dispatch(captureReset())}
        onOpenGallery={() => navigation.navigate('Main', {screen: 'Gallery'})}
        onPair={toProfile}
      />
    </Screen>
  );
}
