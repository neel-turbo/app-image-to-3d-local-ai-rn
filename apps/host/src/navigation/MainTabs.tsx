import React from 'react';
import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';
import {MiniApp} from '@threed/ota';
import {Gradient, Icon, type IconName} from '@threed/ui';
import {useTheme} from '@threed/theme';
import {HomeScreen} from '../screens/HomeScreen';
import type {MainTabParamList} from './types';

const Tab = createBottomTabNavigator<MainTabParamList>();

// Mini apps are rendered through <MiniApp>, which loads them over the air.
function GalleryTab() {
  return <MiniApp name="gallery" testID="gallery-miniapp" />;
}
function ProfileTab() {
  return <MiniApp name="profile" testID="profile-miniapp" />;
}

/** Tab icon: the vector icon, on a small brand-gradient pill when its tab is active. */
function TabIcon({name, focused, color}: {name: IconName; focused: boolean; color: string}) {
  const {gradients} = useTheme();
  if (!focused) return <Icon name={name} size={22} color={color} />;
  return (
    <Gradient colors={gradients.brand} direction="horizontal" style={{width: 44, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center'}}>
      <Icon name={name} size={20} color="#FFFFFF" strokeWidth={2.2} />
    </Gradient>
  );
}
const icon = (name: IconName) => (props: {focused: boolean; color: string}) => <TabIcon name={name} {...props} />;

export function MainTabs() {
  const {colors} = useTheme();
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarStyle: {backgroundColor: colors.surface, borderTopColor: colors.border, paddingTop: 6},
        tabBarLabelStyle: {fontSize: 11, fontWeight: '600'},
        tabBarActiveTintColor: colors.text,
        tabBarInactiveTintColor: colors.textMuted,
      }}>
      <Tab.Screen name="Home" component={HomeScreen} options={{tabBarIcon: icon('home'), tabBarButtonTestID: 'tab-home'}} />
      <Tab.Screen name="Gallery" component={GalleryTab} options={{tabBarIcon: icon('gallery'), tabBarButtonTestID: 'tab-gallery'}} />
      <Tab.Screen name="Profile" component={ProfileTab} options={{tabBarIcon: icon('profile'), tabBarButtonTestID: 'tab-profile'}} />
    </Tab.Navigator>
  );
}
