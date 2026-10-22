import React, {useState} from 'react';
import {View} from 'react-native';
import {
  checkGateway,
  discoverGateways,
  forgetGateway,
  gatewayUrlSet,
  pairWithGateway,
  selectIsPaired,
  useAppDispatch,
  useAppSelector,
} from '@threed/store';
import {AppText, Badge, Button, Card, ListItem, TextField} from '@threed/ui';
import {useTheme} from '@threed/theme';

export function ConnectionSection() {
  const dispatch = useAppDispatch();
  const connection = useAppSelector(s => s.connection);
  const userName = useAppSelector(s => s.user.name);
  const paired = useAppSelector(selectIsPaired);
  const {spacing} = useTheme();
  const [url, setUrl] = useState(connection.gatewayUrl ?? '');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'scan' | 'pair' | 'check' | null>(null);

  const run = async (kind: 'scan' | 'pair' | 'check', fn: () => Promise<unknown>) => {
    setBusy(kind);
    try {
      await fn();
    } catch {
      // errors are surfaced through connection.error
    } finally {
      setBusy(null);
    }
  };

  const statusTone = connection.status === 'online' ? 'success' : connection.status === 'offline' ? 'danger' : 'neutral';

  return (
    <Card style={{gap: spacing.md}}>
      <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'}}>
        <AppText variant="heading">Your Mac</AppText>
        <Badge testID="connection-status" tone={statusTone} label={paired ? `Paired · ${connection.status}` : connection.status} />
      </View>
      {connection.gatewayName ? <AppText tone="muted">{`${connection.gatewayName} · ${connection.gatewayUrl}`}</AppText> : null}
      {connection.health ? (
        <AppText testID="connection-services" tone="muted" variant="caption">
          {`Ollama ${connection.health.services.ollama} · ComfyUI ${connection.health.services.comfyui} · Object Capture ${connection.health.services.objectCapture}`}
        </AppText>
      ) : null}

      <Button testID="connection-scan" variant="secondary" title="Find Macs on this Wi-Fi" loading={busy === 'scan'} onPress={() => run('scan', () => dispatch(discoverGateways(2500)))} />
      {connection.discovered.map(g => (
        <ListItem key={g.url} testID={`gateway-${g.name}`} title={g.name} subtitle={g.url} onPress={() => { setUrl(g.url); dispatch(gatewayUrlSet(g.url)); }} />
      ))}

      <TextField
        testID="connection-url-input"
        label="Gateway address"
        placeholder="192.168.1.20:8787"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        value={url}
        onChangeText={setUrl}
        onEndEditing={() => url && dispatch(gatewayUrlSet(url))}
      />

      {!paired ? (
        <>
          <TextField
            testID="connection-code-input"
            label="Pairing code"
            hint="6 digits shown in the gateway terminal on your Mac"
            keyboardType="number-pad"
            maxLength={6}
            value={code}
            onChangeText={setCode}
          />
          <Button
            testID="connection-pair"
            title="Pair"
            loading={busy === 'pair'}
            disabled={code.length !== 6}
            onPress={() =>
              run('pair', async () => {
                if (url) dispatch(gatewayUrlSet(url));
                await dispatch(pairWithGateway({code, deviceName: userName || 'ThreeD phone'})).unwrap();
                setCode('');
                await dispatch(checkGateway());
              })
            }
          />
        </>
      ) : (
        <View style={{flexDirection: 'row', gap: spacing.sm}}>
          <Button testID="connection-check" style={{flex: 1}} variant="secondary" title="Check" loading={busy === 'check'} onPress={() => run('check', () => dispatch(checkGateway()))} />
          <Button testID="connection-forget" style={{flex: 1}} variant="ghost" title="Unpair" onPress={() => dispatch(forgetGateway())} />
        </View>
      )}
      {connection.error ? (
        <AppText testID="connection-error" tone="danger" accessibilityRole="alert">
          {connection.error}
        </AppText>
      ) : null}
    </Card>
  );
}
