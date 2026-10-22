import React from 'react';
import {StyleSheet, View} from 'react-native';
import type {CaptureMode} from '@threed/contracts';
import {dialMarks, type CaptureProgress, type OrbitAdvice, type ShotPose} from '@threed/store';
import {AppText} from '@threed/ui';
import {useTheme} from '@threed/theme';
import {RING_HEIGHTS, shotPlan, type ShotState} from './instructions';

/** Height of the bottom panel, so other overlays (shot feedback) can sit above it. */
export const GUIDE_PANEL_HEIGHT = 104;

const LINE = 'rgba(255,255,255,0.28)';
const PANEL_BG = 'rgba(0,0,0,0.6)';
const TODO = 'rgba(255,255,255,0.35)';

/**
 * Drawn over the camera preview while capturing:
 *  - a rule-of-thirds grid with a centre mark, to keep the object centred and the same size;
 *  - photo set: a top-down dial (where you stand next around the object) and a
 *    3 × 12 grid of every required photo (rows: above / eye level / low), with the
 *    next one highlighted and one line saying what to do.
 */
export function CaptureGuide({
  mode,
  progress,
  ringShots = [],
  pose = null,
  orbit = null,
  bottomOffset,
}: {
  mode: CaptureMode;
  progress: CaptureProgress;
  /** Poses of the usable photos on the current ring (motion sensors). */
  ringShots?: ShotPose[];
  /** Live camera pose, null without motion sensors. */
  pose?: ShotPose | null;
  /** Live angle advice for the next photo (null without sensors). */
  orbit?: OrbitAdvice | null;
  /** Distance of the panel from the bottom (full-screen camera: above the shutter bar). */
  bottomOffset?: number;
}) {
  const {colors, radii, spacing} = useTheme();
  // Photo set and multi-view both walk round the object; a single photo only gets the framing grid.
  const plan = mode !== 'single-image' ? shotPlan(progress) : null;
  const marks = plan?.next ? dialMarks({pose, ringShots, step: plan.step}) : null;
  // With sensors, say what the angle needs; otherwise the count-based plan.
  const hint = plan && orbit?.message && orbit.kind !== 'unknown' ? orbit.message : plan?.hint;
  const tint = (s: ShotState) => (s === 'done' ? colors.success : s === 'next' ? colors.accent : TODO);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} testID="capture-guide">
      <ThirdsGrid />

      {plan ? (
        <View
          testID="capture-guide-panel"
          accessibilityRole="text"
          accessibilityLiveRegion="polite"
          accessibilityLabel={plan.next ? `Next photo: ${RING_HEIGHTS[plan.next.ring]!.label} ring, spot ${plan.next.position + 1} of ${progress.perRing}. ${hint}` : hint}
          style={{
            position: 'absolute',
            left: spacing.sm,
            right: spacing.sm,
            bottom: bottomOffset ?? spacing.sm,
            height: GUIDE_PANEL_HEIGHT,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            padding: spacing.sm,
            borderRadius: radii.md,
            backgroundColor: PANEL_BG,
          }}>
          <Dial
            positions={plan.shots[plan.next?.ring ?? plan.shots.length - 1]!}
            marks={marks}
            ready={orbit?.ready ?? false}
            tint={tint}
            object={colors.text}
            youColor={colors.warning}
            readyColor={colors.success}
          />
          <View style={{flex: 1, gap: spacing.xs}}>
            {/* Rows top to bottom as the phone moves: above, eye level, low. */}
            {[1, 0, 2].filter(r => r < plan.shots.length).map(r => (
              <View key={r} style={{flexDirection: 'row', alignItems: 'center', gap: 3}} testID={`guide-row-${r}`}>
                <AppText
                  variant="caption"
                  style={{width: 40, color: plan.next?.ring === r ? colors.accent : '#FFFFFF', fontWeight: plan.next?.ring === r ? '700' : '400'}}>
                  {RING_HEIGHTS[r]!.label}
                </AppText>
                {plan.shots[r]!.map((s, p) => (
                  <View
                    key={p}
                    testID={s === 'next' ? 'guide-next-cell' : undefined}
                    style={{
                      flex: 1,
                      maxWidth: 12,
                      aspectRatio: 1,
                      borderRadius: 2,
                      backgroundColor: s === 'todo' ? 'transparent' : tint(s),
                      borderWidth: s === 'next' ? 2 : 1,
                      borderColor: s === 'next' ? '#FFFFFF' : tint(s),
                    }}
                  />
                ))}
              </View>
            ))}
            <AppText testID="capture-guide-hint" variant="caption" numberOfLines={2} style={{color: orbit?.ready && orbit.kind === 'good' ? colors.success : '#FFFFFF'}}>
              {hint}
            </AppText>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** Rule-of-thirds lines and a small centre cross. */
function ThirdsGrid() {
  return (
    <View style={StyleSheet.absoluteFill} testID="thirds-grid">
      {[1, 2].map(i => (
        <React.Fragment key={i}>
          <View style={{position: 'absolute', top: 0, bottom: 0, left: `${(i * 100) / 3}%`, width: StyleSheet.hairlineWidth, backgroundColor: LINE}} />
          <View style={{position: 'absolute', left: 0, right: 0, top: `${(i * 100) / 3}%`, height: StyleSheet.hairlineWidth, backgroundColor: LINE}} />
        </React.Fragment>
      ))}
      <View style={{position: 'absolute', left: '50%', top: '50%', width: 20, height: 2, marginLeft: -10, marginTop: -1, backgroundColor: LINE}} />
      <View style={{position: 'absolute', left: '50%', top: '50%', width: 2, height: 20, marginLeft: -1, marginTop: -10, backgroundColor: LINE}} />
    </View>
  );
}

const DIAL = 84;
const DOT = 9;

/**
 * Top-down view of the current ring: the object in the middle, one dot per
 * photo spot. Spot 1 is at the bottom (where you start) and spots go to your
 * right: bottom → right → top → left. With motion sensors (`marks`), taken photos
 * sit where they were really taken, the next spot is 30° on from the last, and a
 * live marker shows where you are now (green when it's a good spot).
 */
function Dial({
  positions,
  marks,
  ready,
  tint,
  object,
  youColor,
  readyColor,
}: {
  positions: ShotState[];
  marks: {done: number[]; next: number | null; you: number | null} | null;
  ready: boolean;
  tint: (s: ShotState) => string;
  object: string;
  youColor: string;
  readyColor: string;
}) {
  const r = DIAL / 2 - DOT;
  // Fixed slots without sensors; measured angles with them.
  const slots: {deg: number; state: ShotState}[] = marks
    ? [...marks.done.map(deg => ({deg, state: 'done' as const})), ...(marks.next !== null ? [{deg: marks.next, state: 'next' as const}] : [])]
    : positions.map((state, i) => ({deg: (i * 360) / positions.length, state}));
  return (
    <View style={{width: DIAL, height: DIAL}} testID="guide-dial">
      <View style={{position: 'absolute', left: DOT / 2, top: DOT / 2, right: DOT / 2, bottom: DOT / 2, borderRadius: DIAL, borderWidth: 1, borderColor: TODO}} />
      <View style={{position: 'absolute', left: DIAL / 2 - 7, top: DIAL / 2 - 7, width: 14, height: 14, borderRadius: 3, backgroundColor: object, opacity: 0.85}} />
      {slots.map(({deg, state}, i) => (
        <Dot key={i} deg={deg} radius={r} size={state === 'next' ? DOT + 5 : DOT} fill={state === 'todo' ? 'transparent' : tint(state)} border={state === 'next' ? '#FFFFFF' : tint(state)} testID={state === 'next' ? 'guide-dial-next' : undefined} />
      ))}
      {marks?.you != null ? (
        <Dot deg={marks.you} radius={r - DOT - 2} size={DOT + 1} fill={ready ? readyColor : youColor} border="#FFFFFF" testID="guide-dial-you" />
      ) : null}
    </View>
  );
}

/** A dot on the dial at `deg` around the object (0 = bottom, increasing to the right). */
function Dot({deg, radius, size, fill, border, testID}: {deg: number; radius: number; size: number; fill: string; border: string; testID?: string}) {
  const angle = Math.PI / 2 - (deg * Math.PI) / 180;
  return (
    <View
      testID={testID}
      style={{
        position: 'absolute',
        left: DIAL / 2 + radius * Math.cos(angle) - size / 2,
        top: DIAL / 2 + radius * Math.sin(angle) - size / 2,
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: fill,
        borderWidth: size > DOT ? 2 : 1,
        borderColor: border,
      }}
    />
  );
}
