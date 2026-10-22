import React from 'react';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {useTheme} from '@threed/theme';
import type {BootstrapDeps} from '../bootstrap';
import {CaptureScreen} from '../screens/CaptureScreen';
import {SplashScreen} from '../screens/SplashScreen';
import {MainTabs} from './MainTabs';
import type {RootStackParamList} from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();

export function RootNavigator({bootstrapDeps}: {bootstrapDeps: BootstrapDeps}) {
  const {colors} = useTheme();
  return (
    <Stack.Navigator screenOptions={{headerShown: false, contentStyle: {backgroundColor: colors.background}}}>
      <Stack.Screen name="Splash">{props => <SplashScreen {...props} deps={bootstrapDeps} />}</Stack.Screen>
      <Stack.Screen name="Main" component={MainTabs} options={{animation: 'fade'}} />
      <Stack.Screen name="Capture" component={CaptureScreen} options={{presentation: 'fullScreenModal', animation: 'slide_from_bottom', contentStyle: {backgroundColor: '#000'}}} />
    </Stack.Navigator>
  );
}
