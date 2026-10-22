import React, {useRef, useState} from 'react';
import {Alert, Linking, Platform, ScrollView} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {useTrackScreen} from '@threed/analytics';
import {selectGatewayTarget, useAppDispatch, useAppSelector, type GatewayPort} from '@threed/store';
import {AppText, Button, Card, EmptyState, ListItem, Screen} from '@threed/ui';
import {useTheme} from '@threed/theme';
import {deleteModel, selectDeleting, selectModelById} from '../state/gallerySlice';
import {formatBytes, formatDate, kindLabel} from '../format';
import type {GalleryStackParamList} from '../types';
import {openSceneViewer} from '../sceneViewer';
import {ModelViewer, type ModelViewerHandle} from './ModelViewer';
import {SharePanel} from './SharePanel';

type Props = NativeStackScreenProps<GalleryStackParamList, 'ModelDetail'> & {gateway: Pick<GatewayPort, 'viewerUrl' | 'fileUrl'>};

export function ModelDetailScreen({route, navigation, gateway}: Props) {
  const {id} = route.params;
  useTrackScreen('ModelDetail');
  const dispatch = useAppDispatch();
  const model = useAppSelector(s => selectModelById(s, id));
  const target = useAppSelector(selectGatewayTarget);
  const deleting = useAppSelector(selectDeleting) === id;
  const {spacing} = useTheme();
  // Off while a finger is on the model, so dragging up/down orbits instead of scrolling.
  const [scrollEnabled, setScrollEnabled] = useState(true);
  const viewerRef = useRef<ModelViewerHandle>(null);

  if (!model || !target) {
    return (
      <Screen testID="model-detail">
        <EmptyState title="Model not found" actionLabel="Back" onAction={() => navigation.goBack()} />
      </Screen>
    );
  }

  const confirmDelete = () =>
    Alert.alert('Delete model?', `“${model.title}” will be removed from your Mac.`, [
      {text: 'Cancel', style: 'cancel'},
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const result = await dispatch(deleteModel(id));
          if (deleteModel.fulfilled.match(result)) navigation.goBack();
        },
      },
    ]);

  // AR: iOS opens the USDZ in AR Quick Look; Android hands the GLB to Scene Viewer.
  const openAr = () => {
    if (Platform.OS === 'ios' && model.files.usdz) return Linking.openURL(gateway.fileUrl(target, id, 'usdz'));
    // A lighter copy (textures ≤ 2048 px) exists when the viewer GLB keeps 4K textures: Scene Viewer shows those grey.
    const kind = model.files.arGlb ? 'arGlb' : 'glb';
    // Scene Viewer caches by URL: tag it with the file hash so a re-processed GLB is fetched again.
    const version = model.files[kind]?.sha256.slice(0, 12);
    const glbUrl = gateway.fileUrl(target, id, kind);
    return openSceneViewer(version ? `${glbUrl}${glbUrl.includes('?') ? '&' : '?'}v=${version}` : glbUrl);
  };

  const viewer = gateway.viewerUrl(target, id);
  return (
    <Screen testID="model-detail" padded={false}>
      <ScrollView testID="model-detail-scroll" scrollEnabled={scrollEnabled} contentContainerStyle={{padding: spacing.lg, gap: spacing.lg}}>
        <AppText testID="model-title" variant="title">
          {model.title}
        </AppText>
        <ModelViewer
          ref={viewerRef}
          uri={`${viewer}${viewer.includes('?') ? '&' : '?'}embed=1`}
          onInteraction={active => setScrollEnabled(!active)}
        />
        <Button
          testID="model-ar"
          title="View in AR"
          variant="secondary"
          disabled={!model.files.glb && !model.files.usdz}
          onPress={openAr}
        />
        <SharePanel
          model={model}
          takePicture={() => viewerRef.current?.snapshot() ?? Promise.reject(new Error('The 3D view is not ready yet.'))}
        />
        <Card>
          <ListItem title="Created" subtitle={formatDate(model.createdAt)} />
          <ListItem title="Method" subtitle={kindLabel(model.kind)} />
          <ListItem title="Source photos" subtitle={String(model.sourcePhotos)} />
          <ListItem
            title="GLB"
            subtitle={`${formatBytes(model.files.glb?.sizeBytes)} · sha256 ${model.files.glb?.sha256.slice(0, 12) ?? '—'}…`}
          />
          {model.files.usdz ? <ListItem title="USDZ" subtitle={formatBytes(model.files.usdz.sizeBytes)} /> : null}
        </Card>
        <Button
          testID="model-delete"
          title="Delete model"
          variant="danger"
          loading={deleting}
          onPress={confirmDelete}
          style={{marginTop: spacing.sm}}
        />
      </ScrollView>
    </Screen>
  );
}
