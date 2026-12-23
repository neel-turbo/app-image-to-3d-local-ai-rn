import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, Linking, Platform, ScrollView, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {useTrackScreen} from '@threed/analytics';
import {selectGatewayTarget, useAppDispatch, useAppSelector, type GatewayPort} from '@threed/store';
import {AppText, Banner, Button, Card, EmptyState, ListItem, Screen} from '@threed/ui';
import {useTheme} from '@threed/theme';
import {deleteModel, selectDeleting, selectModelById} from '../state/gallerySlice';
import {formatBytes, formatDate, kindLabel} from '../format';
import type {GalleryStackParamList} from '../types';
import {openSceneViewer} from '../sceneViewer';
import {ModelViewer, type ModelViewerHandle} from './ModelViewer';
import {SharePanel} from './SharePanel';

type Props = NativeStackScreenProps<GalleryStackParamList, 'ModelDetail'> & {gateway: Pick<GatewayPort, 'modelLinks'>};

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
  const [viewer, setViewer] = useState<string | null>(null);
  const [viewerError, setViewerError] = useState<string | null>(null);

  // The 3D page opens with a ticket for this one model; the phone's token never goes into an address.
  const loadViewer = useCallback(async () => {
    if (!target) return;
    setViewerError(null);
    try {
      setViewer((await gateway.modelLinks(target, id)).viewer);
    } catch (e) {
      setViewerError(e instanceof Error ? e.message : String(e));
    }
  }, [gateway, target, id]);
  useEffect(() => {
    void loadViewer();
  }, [loadViewer]);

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
  const openAr = async () => {
    let links: Awaited<ReturnType<GatewayPort['modelLinks']>>;
    try {
      links = await gateway.modelLinks(target, id); // fresh: the one from opening the screen may have expired
    } catch (e) {
      return Alert.alert('AR unavailable', e instanceof Error ? e.message : String(e));
    }
    if (Platform.OS === 'ios' && model.files.usdz) return Linking.openURL(links.file('usdz'));
    // A lighter copy (textures ≤ 2048 px) exists when the viewer GLB keeps 4K textures: Scene Viewer shows those grey.
    const kind = model.files.arGlb ? 'arGlb' : 'glb';
    // Scene Viewer caches by URL: tag it with the file hash so a re-processed GLB is fetched again.
    const version = model.files[kind]?.sha256.slice(0, 12);
    return openSceneViewer(version ? `${links.file(kind)}&v=${version}` : links.file(kind));
  };

  return (
    <Screen testID="model-detail" padded={false}>
      <ScrollView testID="model-detail-scroll" scrollEnabled={scrollEnabled} contentContainerStyle={{padding: spacing.lg, gap: spacing.lg}}>
        <AppText testID="model-title" variant="title">
          {model.title}
        </AppText>
        {viewer ? (
          <ModelViewer ref={viewerRef} uri={`${viewer}&embed=1`} onInteraction={active => setScrollEnabled(!active)} />
        ) : viewerError ? (
          <Banner testID="viewer-unavailable" tone="danger" title="Couldn't open the 3D view" message={viewerError} actionLabel="Retry" onAction={loadViewer} />
        ) : (
          <View style={{height: 380}} />
        )}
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
