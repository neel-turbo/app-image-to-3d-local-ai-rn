import React from 'react';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {createGatewayClient} from '@threed/local-link';
import {useTheme} from '@threed/theme';
import {GalleryListScreen} from './screens/GalleryListScreen';
import {ModelDetailScreen} from './screens/ModelDetailScreen';
import './state/gallerySlice'; // registers the lazily injected reducer
import type {GalleryStackParamList} from './types';

const Stack = createNativeStackNavigator<GalleryStackParamList>();
// URL builders only (no network) — requests go through the shell's thunk services.
const urls = createGatewayClient();

/**
 * 3D Gallery mini app — exposed as `gallery/App` via Module Federation and
 * shipped over the air. It nests its own stack inside the shell's tab.
 */
export default function GalleryApp() {
  const {colors} = useTheme();
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: {backgroundColor: colors.surface},
        headerTintColor: colors.text,
        contentStyle: {backgroundColor: colors.background},
      }}>
      <Stack.Screen name="GalleryList" options={{headerShown: false}}>
        {() => <GalleryListScreen fileUrl={urls.fileUrl} />}
      </Stack.Screen>
      <Stack.Screen name="ModelDetail" options={{title: 'Model'}}>
        {props => <ModelDetailScreen {...props} gateway={urls} />}
      </Stack.Screen>
    </Stack.Navigator>
  );
}
