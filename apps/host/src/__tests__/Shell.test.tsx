import React from 'react';
import {Text} from 'react-native';
import {fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {Analytics, type AnalyticsProvider} from '@threed/analytics';
import type {FederationRuntime} from '@threed/ota';
import {createMemoryStorage, createTestServices} from '@test/utils';
import {Shell} from '../App';
import type {ShellServices} from '../services';

const provider = (): jest.Mocked<AnalyticsProvider> => ({name: 'spy', track: jest.fn(), screen: jest.fn(), error: jest.fn(), identify: jest.fn(), setConsent: jest.fn()});

function makeShell(loadRemote: FederationRuntime['loadRemote']) {
  const spy = provider();
  const base = createTestServices();
  const services: ShellServices = {...base, storage: createMemoryStorage(), analytics: new Analytics([spy])};
  const runtime: FederationRuntime = {registerRemotes: jest.fn(), loadRemote};
  return {services, runtime, spy};
}

// The real mini apps, loaded through the (faked) Module Federation runtime.
const realMiniApps = jest.fn(async (id: string) => {
  if (id === 'profile/App') return require('../../../profile/src/App');
  if (id === 'gallery/App') return require('../../../gallery/src/App');
  return null;
}) as unknown as FederationRuntime['loadRemote'];

describe('Shell super app (integration)', () => {
  it('Splash bootstraps, then lands on Home', async () => {
    const {services, runtime} = makeShell(realMiniApps);
    await render(<Shell services={services} runtime={runtime} />);
    expect(screen.getByTestId('splash-screen')).toBeOnTheScreen();
    expect(await screen.findByTestId('home-screen', {}, {timeout: 4000})).toBeOnTheScreen();
    expect(runtime.registerRemotes).toHaveBeenCalledWith([{name: 'profile', entry: 'http://localhost:9001/ios/mf-manifest.json'}], {force: true});
  });

  it('opens the Profile mini app over Module Federation and renames the user', async () => {
    const {services, runtime, spy} = makeShell(realMiniApps);
    await render(<Shell services={services} runtime={runtime} />);
    await screen.findByTestId('home-screen', {}, {timeout: 4000});
    await fireEvent.press(screen.getByTestId('tab-profile'));
    expect(await screen.findByTestId('profile-screen')).toBeOnTheScreen();
    expect(runtime.loadRemote).toHaveBeenCalledWith('profile/App');

    await fireEvent.changeText(screen.getByTestId('profile-name-input'), 'Ada Lovelace');
    await fireEvent.press(screen.getByTestId('profile-save'));
    expect(screen.getByTestId('profile-display-name')).toHaveTextContent('Ada Lovelace');
    expect(screen.getByText('AL')).toBeOnTheScreen();
    await waitFor(() => expect(spy.track).toHaveBeenCalledWith('profile_name_updated', expect.anything()));
    expect(screen.getByTestId('about-native-core')).toHaveTextContent('Native math core: unavailable');
  });

  it('opens the Gallery mini app (asks to pair first)', async () => {
    const {services, runtime} = makeShell(realMiniApps);
    await render(<Shell services={services} runtime={runtime} />);
    await screen.findByTestId('home-screen', {}, {timeout: 4000});
    await fireEvent.press(screen.getByTestId('tab-gallery'));
    expect(await screen.findByTestId('gallery-unpaired')).toBeOnTheScreen();
  });

  it('a broken mini app never takes the shell down', async () => {
    const spyErr = jest.spyOn(console, 'error').mockImplementation(() => {});
    const loadRemote = jest.fn(async (id: string) =>
      id === 'gallery/App'
        ? {
            default: () => {
              throw new Error('boom');
            },
          }
        : {default: () => <Text>ok</Text>},
    ) as unknown as FederationRuntime['loadRemote'];
    const {services, runtime} = makeShell(loadRemote);
    await render(<Shell services={services} runtime={runtime} />);
    await screen.findByTestId('home-screen', {}, {timeout: 4000});
    await fireEvent.press(screen.getByTestId('tab-gallery'));
    expect(await screen.findByTestId('gallery-miniapp-error')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('tab-home'));
    expect(screen.getByTestId('home-screen')).toBeOnTheScreen();
    spyErr.mockRestore();
  });
});
