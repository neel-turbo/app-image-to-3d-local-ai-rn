import React, {useEffect, useRef, useState} from 'react';
import {Animated, Easing, Image, StyleSheet, View} from 'react-native';
import BootSplash from 'react-native-bootsplash';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {useAppDispatch} from '@threed/store';
import {AppText, Gradient} from '@threed/ui';
import {useTheme} from '@threed/theme';
import {bootstrapApp, type BootPhase, type BootstrapDeps} from '../bootstrap';
import type {RootStackParamList} from '../navigation/types';

const PHASE_TEXT: Record<BootPhase, string> = {
  restoring: 'Restoring your workspace…',
  connecting: 'Looking for your Mac…',
  updating: 'Checking for mini app updates…',
  ready: 'Ready',
};

type Props = NativeStackScreenProps<RootStackParamList, 'Splash'> & {deps: BootstrapDeps; minimumMs?: number};

/**
 * JS splash that continues the native BootSplash seamlessly (same logo, same
 * background) while the shell bootstraps: hydrate -> discover -> OTA sync.
 */
export function SplashScreen({navigation, deps, minimumMs = 600}: Props) {
  const dispatch = useAppDispatch();
  const {colors, spacing, gradients} = useTheme();
  const [phase, setPhase] = useState<BootPhase>('restoring');
  const pulse = useRef(new Animated.Value(0)).current;
  const started = useRef(false);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true}),
        Animated.timing(pulse, {toValue: 0, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true}),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const startedAt = Date.now();
    BootSplash.hide({fade: true}).catch(() => {});
    dispatch(bootstrapApp({deps, onPhase: setPhase}))
      .finally(() => {
        const wait = Math.max(0, minimumMs - (Date.now() - startedAt));
        setTimeout(() => navigation.reset({index: 0, routes: [{name: 'Main'}]}), wait);
      });
  }, [deps, dispatch, minimumMs, navigation]);

  const scale = pulse.interpolate({inputRange: [0, 1], outputRange: [1, 1.06]});
  return (
    <View testID="splash-screen" style={[styles.root, {backgroundColor: colors.background, gap: spacing.xl}]}>
      <Gradient colors={gradients.backdrop} direction="vertical" style={StyleSheet.absoluteFill} pointerEvents="none" />
      <Animated.View style={{transform: [{scale}]}}>
        <Image source={require('../../assets/bootsplash/logo.png')} style={styles.logo} accessibilityIgnoresInvertColors />
      </Animated.View>
      <AppText variant="display">ThreeD</AppText>
      <Gradient colors={gradients.brand} direction="horizontal" style={{width: 64, height: 4, borderRadius: 2}} />
      <AppText testID="splash-status" tone="muted">
        {PHASE_TEXT[phase]}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  logo: {width: 120, height: 120},
});
