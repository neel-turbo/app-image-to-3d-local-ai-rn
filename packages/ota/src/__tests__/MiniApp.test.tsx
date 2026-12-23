import React from 'react';
import {Text} from 'react-native';
import {fireEvent, screen, waitFor} from '@testing-library/react-native';
import type {OtaManifest} from '@threed/contracts';
import {createTestStore, renderWithProviders} from '@test/utils';
import {createOtaController, MiniApp, OtaProvider, type FederationRuntime} from '..';

const manifest: OtaManifest = {
  schema: 1,
  generatedAt: 'now',
  platform: 'ios',
  hostVersion: '1.0.0',
  apps: {
    profile: {name: 'profile', version: '2.0.0', entry: 'e2', fallbacks: [{version: '1.0.0', entry: 'e1'}]},
    gallery: {name: 'gallery', version: '1.2.0', entry: 'g1', fallbacks: []},
  },
};

async function renderMiniApp(loadRemote: jest.Mock, name = 'profile') {
  const runtime: FederationRuntime = {registerRemotes: jest.fn(), loadRemote};
  const ota = createOtaController({
    runtime,
    platform: 'ios',
    hostVersion: '1.0.0',
    apps: ['profile', 'gallery'],
    useDevServers: false,
    fetch: jest.fn(async () => ({ok: true, status: 200, json: async () => manifest}) as Response),
  });
  const store = createTestStore({paired: true});
  await store.dispatch(ota.sync());
  const result = await renderWithProviders(<MiniApp name={name} />, {
    store,
    wrapper: ({children}) => <OtaProvider controller={ota}>{children}</OtaProvider>,
  });
  return {ota, ...result};
}

describe('<MiniApp />', () => {
  it('shows a spinner, then the federated component', async () => {
    const loadRemote = jest.fn(async () => ({default: () => <Text>Profile v2</Text>}));
    await renderMiniApp(loadRemote);
    expect(await screen.findByText('Profile v2')).toBeOnTheScreen();
  });

  it('isolates a crashing mini app and rolls back to the previous version', async () => {
    const Broken = () => {
      throw new Error('render bug in 2.0.0');
    };
    const loadRemote = jest
      .fn()
      .mockResolvedValueOnce({default: Broken})
      .mockResolvedValueOnce({default: () => <Text>Profile v1</Text>});
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const {store} = await renderMiniApp(loadRemote);
    expect(await screen.findByText('Profile v1')).toBeOnTheScreen();
    expect(store.getState().ota.badVersions.profile).toEqual(['2.0.0']);
    expect(store.getState().ota.apps.profile!.version).toBe('1.0.0');
    spy.mockRestore();
  });

  it('shows a retryable error when the remote cannot be loaded', async () => {
    const loadRemote = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({default: () => <Text>Gallery</Text>});
    await renderMiniApp(loadRemote, 'gallery');
    expect(await screen.findByTestId('gallery-error')).toBeOnTheScreen();
    expect(screen.getByText('offline')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Try again'}));
    await waitFor(() => expect(screen.getByText('Gallery')).toBeOnTheScreen());
  });
});
