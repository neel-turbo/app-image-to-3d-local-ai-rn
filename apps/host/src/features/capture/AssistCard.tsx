import React from 'react';
import {View} from 'react-native';
import type {AssistResponse} from '@threed/contracts';
import {ASSIST_ISSUE_LABELS, assistVerdict} from '@threed/store';
import {AppText, Badge, Button, Card} from '@threed/ui';
import {useTheme} from '@threed/theme';

/** The local AI's answer: what the object is, a verdict for this mode, what to watch out for, and tips. */
export function AssistCard({assist, loading, onAskAgain}: {assist: AssistResponse; loading: boolean; onAskAgain: () => void}) {
  const {spacing} = useTheme();
  const verdict = assistVerdict(assist);
  const tone = assist.suitability === 'good' ? 'success' : assist.suitability === 'poor' ? 'danger' : 'warning';
  const issues = (assist.issues ?? []).map(i => ASSIST_ISSUE_LABELS[i] ?? i);
  return (
    <Card testID="assist-card" style={{gap: spacing.xs}}>
      <AppText variant="caption" tone="accent">
        LOCAL AI · {assist.model}
        {assist.mode ? ` · ${assist.mode === 'single-image' ? 'single photo' : 'photo set'}` : ''}
      </AppText>
      <AppText variant="heading">{assist.objectName}</AppText>
      {verdict ? (
        <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center'}}>
          <Badge testID="assist-verdict" tone={tone} label={verdict} />
          {issues.map(label => (
            <Badge key={label} tone="neutral" label={label} />
          ))}
        </View>
      ) : null}
      {assist.reason ? <AppText tone="muted">{assist.reason}</AppText> : null}
      {assist.tips.slice(0, 3).map(t => (
        <AppText key={t}>{`• ${t}`}</AppText>
      ))}
      <Button testID="assist-again" variant="ghost" compact title="Ask again for this photo" loading={loading} onPress={onAskAgain} />
    </Card>
  );
}
