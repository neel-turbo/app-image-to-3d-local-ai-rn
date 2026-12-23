import React, {useCallback, useEffect} from 'react';
import {FlatList, Image, Pressable, RefreshControl, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useTrackScreen} from '@threed/analytics';
import {selectGatewayTarget, useAppDispatch, useAppSelector, type GatewayPort} from '@threed/store';
import {AppText, Badge, Banner, EmptyState, Screen} from '@threed/ui';
import {useTheme} from '@threed/theme';
import {fetchModels, selectGalleryError, selectGalleryStatus, selectModels} from '../state/gallerySlice';
import {formatBytes, formatDate, kindLabel} from '../format';
import type {GalleryStackParamList} from '../types';

export function GalleryListScreen({fileSource}: {fileSource: GatewayPort['fileSource']}) {
  useTrackScreen('Gallery');
  const dispatch = useAppDispatch();
  const navigation = useNavigation<NativeStackNavigationProp<GalleryStackParamList>>();
  const models = useAppSelector(selectModels);
  const status = useAppSelector(selectGalleryStatus);
  const error = useAppSelector(selectGalleryError);
  const target = useAppSelector(selectGatewayTarget);
  const buildSucceeded = useAppSelector(s => s.capture.status === 'succeeded');
  const {colors, radii, spacing} = useTheme();

  const refresh = useCallback(() => {
    void dispatch(fetchModels());
  }, [dispatch]);
  // Load on open, and again whenever the shell reports a finished build.
  useEffect(() => {
    refresh();
  }, [refresh, buildSucceeded]);

  if (!target?.token) {
    return (
      <Screen testID="gallery-screen">
        <EmptyState
          testID="gallery-unpaired"
          glyph="⌁"
          title="Connect your Mac"
          message="Pair in Profile → Your Mac. Models are built and stored on your Mac."
        />
      </Screen>
    );
  }

  const paired = target; // narrowed for the renderItem closure
  return (
    <Screen padded={false} testID="gallery-screen">
      <FlatList
        testID="gallery-list"
        data={models}
        numColumns={2}
        keyExtractor={m => m.id}
        contentContainerStyle={{padding: spacing.lg, gap: spacing.md}}
        columnWrapperStyle={{gap: spacing.md}}
        refreshControl={<RefreshControl refreshing={status === 'loading'} onRefresh={refresh} tintColor={colors.accent} />}
        ListHeaderComponent={
          <View style={{gap: spacing.md, marginBottom: spacing.sm}}>
            <AppText variant="title">3D Gallery</AppText>
            {error ? (
              <Banner
                testID="gallery-error"
                tone="danger"
                title="Couldn't load models"
                message={error}
                actionLabel="Retry"
                onAction={refresh}
              />
            ) : null}
          </View>
        }
        ListEmptyComponent={
          status === 'loaded' ? (
            <EmptyState testID="gallery-empty" title="No models yet" message="Capture an object on the Home tab and tap “Build 3D”." />
          ) : undefined
        }
        renderItem={({item}) => (
          <Pressable
            testID={`model-card-${item.id}`}
            accessibilityRole="button"
            accessibilityLabel={`Open ${item.title}`}
            onPress={() => navigation.navigate('ModelDetail', {id: item.id})}
            style={({pressed}) => ({
              flex: 1,
              opacity: pressed ? 0.8 : 1,
              backgroundColor: colors.surface,
              borderRadius: radii.lg,
              overflow: 'hidden',
              borderWidth: 1,
              borderColor: colors.border,
            })}>
            {item.files.thumbnail ? (
              <Image source={fileSource(paired, item.id, 'thumbnail')} style={{width: '100%', aspectRatio: 1}} />
            ) : (
              <View
                style={{
                  width: '100%',
                  aspectRatio: 1,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: colors.surfaceRaised,
                }}>
                <AppText variant="display" tone="accent">
                  ◆
                </AppText>
              </View>
            )}
            <View style={{padding: spacing.md, gap: spacing.xs}}>
              <AppText variant="heading" numberOfLines={1}>
                {item.title}
              </AppText>
              <AppText
                variant="caption"
                tone="muted">{`${formatDate(item.createdAt)} · ${formatBytes(item.files.glb?.sizeBytes)}`}</AppText>
              <Badge label={kindLabel(item.kind)} tone={item.kind === 'photogrammetry' ? 'info' : 'neutral'} />
            </View>
          </Pressable>
        )}
      />
    </Screen>
  );
}
