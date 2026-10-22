import React, {useMemo, useState} from 'react';
import {View} from 'react-native';
import type {ModelSummary} from '@threed/contracts';
import {useAppDispatch, useAppSelector} from '@threed/store';
import {AppText, Button, Card} from '@threed/ui';
import {useTheme} from '@threed/theme';
import {revokeShareLinks, selectShareNotice, selectSharing, shareKindsFor, shareModel, type ShareKind} from '../state/gallerySlice';

const OPTIONS: Record<ShareKind, {title: string; detail: string}> = {
  glb: {title: '3D file (.glb)', detail: 'Opens on Android, Windows, macOS, Blender and web 3D viewers.'},
  usdz: {title: 'AR file for iPhone/iPad (.usdz)', detail: 'Tap it in Messages or Mail to place the model in the room.'},
  image: {title: 'Picture of this view (.png)', detail: 'Turn the model to the angle you like first.'},
  link: {title: 'View-only link', detail: 'Opens in any browser on the same Wi-Fi as your Mac, for 24 hours. No app needed.'},
};

/**
 * "Share" for a model: the 3D file, the AR file, a picture or a link, through
 * the phone's share sheet (AirDrop, Messages, WhatsApp, Mail, Files, Drive…).
 * Only the ways this app build supports are offered.
 */
export function SharePanel({model, takePicture}: {model: ModelSummary; takePicture: () => Promise<string>}) {
  const dispatch = useAppDispatch();
  const {spacing} = useTheme();
  const kinds = useMemo(() => dispatch(shareKindsFor(model)), [dispatch, model]);
  const sharing = useAppSelector(selectSharing);
  const notice = useAppSelector(selectShareNotice);
  const [preparing, setPreparing] = useState(false);
  const [open, setOpen] = useState(false);

  const share = async (kind: ShareKind) => {
    if (kind !== 'image') return void dispatch(shareModel({id: model.id, kind}));
    setPreparing(true);
    try {
      const image = await takePicture();
      await dispatch(shareModel({id: model.id, kind, image}));
    } catch (e) {
      await dispatch(shareModel({id: model.id, kind})); // reports "not ready" through the usual notice
    } finally {
      setPreparing(false);
    }
  };

  if (!kinds.length) return null;
  return (
    <View style={{gap: spacing.sm}}>
      <Button testID="model-share" title={open ? 'Hide sharing' : 'Share'} variant="secondary" onPress={() => setOpen(o => !o)} />
      {open ? (
        <Card testID="share-panel" style={{gap: spacing.sm}}>
          <AppText variant="caption" tone="muted">
            Send with AirDrop, Messages, WhatsApp, Mail, Files…
          </AppText>
          {kinds.map(kind => (
            <View key={kind} style={{gap: spacing.xxs}}>
              <Button
                testID={`share-${kind}`}
                title={OPTIONS[kind].title}
                variant="ghost"
                loading={(sharing?.id === model.id && sharing.kind === kind) || (kind === 'image' && preparing)}
                disabled={!!sharing}
                onPress={() => share(kind)}
              />
              <AppText variant="caption" tone="muted">
                {OPTIONS[kind].detail}
              </AppText>
            </View>
          ))}
          {kinds.includes('link') ? (
            <Button
              testID="share-revoke"
              compact
              variant="ghost"
              title="Stop all links to this model"
              onPress={() => dispatch(revokeShareLinks(model.id))}
            />
          ) : null}
          {notice?.id === model.id ? (
            <AppText testID="share-notice" tone={notice.tone}>
              {notice.text}
            </AppText>
          ) : null}
        </Card>
      ) : null}
    </View>
  );
}
