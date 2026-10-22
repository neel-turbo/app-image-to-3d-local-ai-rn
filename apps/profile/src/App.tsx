import React from 'react';
import {useTrackScreen} from '@threed/analytics';
import {AppText, Screen} from '@threed/ui';
import profilePackage from '../package.json';
import {AboutSection} from './sections/AboutSection';
import {ConnectionSection} from './sections/ConnectionSection';
import {PrivacySection} from './sections/PrivacySection';
import {ProfileSection} from './sections/ProfileSection';
import {UpdatesSection} from './sections/UpdatesSection';

/**
 * Profile mini app — exposed as `profile/App` through Module Federation and
 * delivered over the air. Uses the shell's Redux store, theme, analytics and
 * OTA controller via shared singletons.
 */
export default function ProfileApp() {
  useTrackScreen('Profile', {miniapp_version: profilePackage.version});
  return (
    <Screen scroll testID="profile-screen">
      <AppText variant="title">Profile</AppText>
      <ProfileSection />
      <ConnectionSection />
      <UpdatesSection />
      <PrivacySection />
      <AboutSection profileVersion={profilePackage.version} />
    </Screen>
  );
}
