import React from 'react';
import {Switch, View} from 'react-native';
import {useAnalytics} from '@threed/analytics';
import {consentChanged, selectAnalyticsConsent, useAppDispatch, useAppSelector} from '@threed/store';
import {AppText, Card} from '@threed/ui';
import {useTheme} from '@threed/theme';

export function PrivacySection() {
  const dispatch = useAppDispatch();
  const analytics = useAnalytics();
  const consent = useAppSelector(selectAnalyticsConsent);
  const {spacing, colors} = useTheme();
  return (
    <Card style={{gap: spacing.sm}}>
      <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}}>
        <View style={{flex: 1, paddingRight: spacing.md}}>
          <AppText variant="heading">Usage analytics</AppText>
          <AppText tone="muted">Anonymous events to Firebase Analytics and Datadog RUM. Photos and models never leave your network.</AppText>
        </View>
        <Switch
          testID="privacy-analytics-switch"
          accessibilityLabel="Usage analytics"
          value={consent}
          trackColor={{true: colors.primary, false: colors.border}}
          onValueChange={value => {
            analytics.setConsent(value);
            dispatch(consentChanged(value));
          }}
        />
      </View>
    </Card>
  );
}
