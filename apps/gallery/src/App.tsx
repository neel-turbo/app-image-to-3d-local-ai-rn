import React, {useMemo} from 'react';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {useAppDispatch} from '@threed/store';
import {useTheme} from '@threed/theme';
import {GalleryListScreen} from './screens/GalleryListScreen';
import {ModelDetailScreen} from './screens/ModelDetailScreen';
import {galleryGateway} from './state/gallerySlice'; // also registers the lazily injected reducer
import type {GalleryStackParamList} from './types';

const Stack = createNativeStackNavigator<GalleryStackParamList>();

/**
 * 3D Gallery mini app — exposed as `gallery/App` via Module Federation and
 * shipped over the air. It nests its own stack inside the shell's tab.
 */
export default function GalleryApp() {
  const {colors} = useTheme();
  const dispatch = useAppDispatch();
  const gateway = useMemo(() => dispatch(galleryGateway()), [dispatch]);
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: {backgroundColor: colors.surface},
        headerTintColor: colors.text,
        contentStyle: {backgroundColor: colors.background},
      }}>
      <Stack.Screen name="GalleryList" options={{headerShown: false}}>
        {() => <GalleryListScreen fileSource={gateway.fileSource} />}
      </Stack.Screen>
      <Stack.Screen name="ModelDetail" options={{title: 'Model'}}>
        {props => <ModelDetailScreen {...props} gateway={gateway} />}
      </Stack.Screen>
    </Stack.Navigator>
  );
}
