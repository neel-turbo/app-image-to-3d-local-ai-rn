import React, {useEffect, useRef} from 'react';
import {StyleSheet, View} from 'react-native';
import {sameBox, type LiveAdvice, type NormRect} from '@threed/store';
import {AppText} from '@threed/ui';
import {useTheme} from '@threed/theme';

const ARROW: Partial<Record<LiveAdvice['kind'], string>> = {left: '←', right: '→', up: '↑', down: '↓', closer: '⤢', back: '⤡'};

/**
 * Draws the live-detected object box over the preview with corner brackets
 * (green when the framing is good) and one line of coaching.
 */
export function ObjectGuide({box, advice, autoCapture, topOffset}: {box: NormRect | null; advice: LiveAdvice; autoCapture: boolean; /** Space for a top bar (full-screen camera). */ topOffset?: number}) {
  const {colors, radii, spacing} = useTheme();
  const tint = advice.ready ? colors.success : box ? colors.warning : colors.textMuted;
  const message = advice.ready && autoCapture ? 'Hold still — taking the photo…' : advice.message;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} testID="object-guide">
      {box ? (
        <View
          testID="object-box"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            position: 'absolute',
            left: `${box.x * 100}%`,
            top: `${box.y * 100}%`,
            width: `${box.width * 100}%`,
            height: `${box.height * 100}%`,
          }}>
          <Corner color={tint} style={{top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: radii.md}} />
          <Corner color={tint} style={{top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: radii.md}} />
          <Corner color={tint} style={{bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: radii.md}} />
          <Corner color={tint} style={{bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: radii.md}} />
        </View>
      ) : null}
      <View style={{position: 'absolute', top: topOffset ?? spacing.md, left: 0, right: 0, alignItems: 'center'}}>
        <View
          testID="live-guidance"
          accessibilityRole="text"
          accessibilityLiveRegion="polite"
          accessibilityLabel={message}
          style={{
            flexDirection: 'row',
            gap: spacing.xs,
            paddingHorizontal: spacing.md,
            paddingVertical: spacing.xs,
            borderRadius: radii.pill,
            backgroundColor: 'rgba(0,0,0,0.55)',
            borderWidth: 1,
            borderColor: tint,
          }}>
          {ARROW[advice.kind] ? <AppText style={{color: tint}}>{ARROW[advice.kind]}</AppText> : null}
          <AppText testID="live-guidance-text" style={{color: '#FFFFFF'}}>
            {message}
          </AppText>
        </View>
      </View>
    </View>
  );
}

function Corner({color, style}: {color: string; style: object}) {
  return <View style={[{position: 'absolute', width: '22%', height: '22%', maxWidth: 36, maxHeight: 36, borderColor: color}, style]} />;
}

/**
 * Fires `onCapture` once the framing has been "ready" and steady for `holdMs`.
 * Timer-based, so it also works when the box stops changing (a perfectly
 * still phone). Moving (box changes) restarts the hold; a cooldown spaces
 * shots so the user can step to the next angle (the overlap check rejects
 * near-duplicates anyway).
 */
export function useAutoCapture({
  enabled,
  ready,
  box,
  busy,
  onCapture,
  holdMs = 900,
  cooldownMs = 1800,
}: {
  enabled: boolean;
  ready: boolean;
  box: NormRect | null;
  busy: boolean;
  onCapture: () => void;
  holdMs?: number;
  cooldownMs?: number;
}) {
  const anchor = useRef<NormRect | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastShot = useRef(0);
  const onCaptureRef = useRef(onCapture);
  onCaptureRef.current = onCapture;

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    anchor.current = null;
  };

  useEffect(() => {
    if (!enabled || !ready || !box || busy) {
      stop();
      return;
    }
    if (timer.current && sameBox(anchor.current, box, 0.04)) return; // still holding steady
    stop();
    anchor.current = box;
    const fire = () => {
      const wait = lastShot.current + cooldownMs - Date.now();
      if (wait > 0) {
        timer.current = setTimeout(fire, wait);
        return;
      }
      lastShot.current = Date.now();
      onCaptureRef.current();
      // Stay armed while nothing changes; any change (busy, box, ready) re-runs the effect.
      timer.current = setTimeout(fire, cooldownMs);
    };
    timer.current = setTimeout(fire, holdMs);
  }, [enabled, ready, box, busy, holdMs, cooldownMs]);

  useEffect(() => stop, []);
}
