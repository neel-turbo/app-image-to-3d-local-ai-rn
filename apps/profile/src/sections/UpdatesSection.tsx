import React, {useState} from 'react';
import {View} from 'react-native';
import {MINI_APPS} from '@threed/contracts';
import {useOta} from '@threed/ota';
import {badVersionsCleared, selectRestartRequired, useAppDispatch, useAppSelector} from '@threed/store';
import {AppText, Banner, Button, Card, ListItem} from '@threed/ui';
import {useTheme} from '@threed/theme';

export function UpdatesSection() {
  const ota = useOta();
  const dispatch = useAppDispatch();
  const apps = useAppSelector(s => s.ota.apps);
  const bad = useAppSelector(s => s.ota.badVersions);
  const lastSyncAt = useAppSelector(s => s.ota.lastSyncAt);
  const restartRequired = useAppSelector(selectRestartRequired);
  const {spacing} = useTheme();
  const [checking, setChecking] = useState(false);

  return (
    <Card style={{gap: spacing.sm}}>
      <AppText variant="heading">Mini app updates</AppText>
      <AppText tone="muted" variant="caption">
        {lastSyncAt ? `Last checked ${new Date(lastSyncAt).toLocaleString()}` : 'Not checked yet'}
      </AppText>
      <View>
        {MINI_APPS.map(app => {
          const a = apps[app];
          const blocked = bad[app]?.length ? ` · skipped ${bad[app]!.join(', ')}` : '';
          return (
            <ListItem
              key={app}
              testID={`ota-${app}`}
              title={app[0]!.toUpperCase() + app.slice(1)}
              subtitle={`${a?.version ?? 'not installed'}${a?.pendingVersion ? ` → ${a.pendingVersion} on restart` : ''}${blocked}`}
              right={<AppText variant="caption" tone="muted">{a?.status ?? 'unknown'}</AppText>}
            />
          );
        })}
      </View>
      {restartRequired ? (
        <Banner testID="ota-restart" tone="info" title="Update downloaded" message="Close and reopen ThreeD to use the new version." />
      ) : null}
      <Button testID="ota-check" variant="secondary" title="Check for updates" loading={checking} onPress={async () => {
        setChecking(true);
        try {
          await dispatch(ota.sync());
        } finally {
          setChecking(false);
        }
      }} />
      {Object.keys(bad).length ? (
        <Button testID="ota-clear-bad" variant="ghost" title="Retry skipped versions" onPress={() => dispatch(badVersionsCleared({}))} />
      ) : null}
    </Card>
  );
}
