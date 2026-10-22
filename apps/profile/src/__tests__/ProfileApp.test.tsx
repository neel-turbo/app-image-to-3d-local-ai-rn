import React from 'react';
import {act, fireEvent, screen, waitFor} from '@testing-library/react-native';
import {createOtaController, OtaProvider, type FederationRuntime} from '@threed/ota';
import {remoteRegistered, remoteLoaded, remoteFailed} from '@threed/store';
import {createTestServices, createTestStore, renderWithProviders} from '@test/utils';
import ProfileApp from '../App';

async function renderProfile({paired = false} = {}) {
  const services = createTestServices({discovery: {discover: jest.fn(async () => [{name: 'Studio', url: 'http://10.0.0.5:8787'}])}});
  const store = createTestStore({services, paired});
  const runtime: FederationRuntime = {registerRemotes: jest.fn(), loadRemote: jest.fn()};
  const ota = createOtaController({runtime, platform: 'ios', hostVersion: '1.0.0', apps: ['profile', 'gallery'], useDevServers: true});
  const syncSpy = jest.spyOn(ota, 'sync');
  const r = await renderWithProviders(<ProfileApp />, {
    store,
    services,
    wrapper: ({children}) => <OtaProvider controller={ota}>{children}</OtaProvider>,
  });
  return {...r, store, services, syncSpy};
}

describe('Profile mini app', () => {
  it('validates and saves the name', async () => {
    const {store} = await renderProfile();
    expect(screen.getByTestId('profile-display-name')).toHaveTextContent('Your name');
    expect(screen.getByTestId('profile-save')).toBeDisabled();

    await fireEvent.changeText(screen.getByTestId('profile-name-input'), '   ');
    await fireEvent.press(screen.getByTestId('profile-save'));
    expect(store.getState().user.name).toBe('');

    await fireEvent.changeText(screen.getByTestId('profile-name-input'), 'Robert"); DROP');
    await fireEvent.press(screen.getByTestId('profile-save'));
    expect(screen.getByRole('alert')).toHaveTextContent(/Use letters/);

    await fireEvent.changeText(screen.getByTestId('profile-name-input'), '  Grace   Hopper ');
    await fireEvent.press(screen.getByTestId('profile-save'));
    expect(store.getState().user.name).toBe('Grace Hopper');
    expect(screen.getByTestId('profile-display-name')).toHaveTextContent('Grace Hopper');
    expect(screen.getByText('Saved ✓')).toBeOnTheScreen();
  });

  it('discovers a Mac and pairs with the 6-digit code', async () => {
    const {store, services} = await renderProfile();
    await fireEvent.press(screen.getByTestId('connection-scan'));
    await fireEvent.press(await screen.findByTestId('gateway-Studio'));
    expect(store.getState().connection.gatewayUrl).toBe('http://10.0.0.5:8787');

    expect(screen.getByTestId('connection-pair')).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('connection-code-input'), '123456');
    await fireEvent.press(screen.getByTestId('connection-pair'));
    await waitFor(() => expect(store.getState().connection.token).toBe('tok-1'));
    expect(services.gateway.pair).toHaveBeenCalledWith(expect.objectContaining({baseUrl: 'http://10.0.0.5:8787'}), '123456', 'ThreeD phone', expect.any(String));
    expect(await screen.findByTestId('connection-forget')).toBeOnTheScreen();
    expect(screen.getByTestId('connection-services')).toHaveTextContent(/Ollama up/);
  });

  it('shows pairing errors', async () => {
    await renderProfile();
    await fireEvent.changeText(screen.getByTestId('connection-url-input'), '10.0.0.5:8787');
    await fireEvent(screen.getByTestId('connection-url-input'), 'endEditing');
    await fireEvent.changeText(screen.getByTestId('connection-code-input'), '000000');
    await fireEvent.press(screen.getByTestId('connection-pair'));
    expect(await screen.findByTestId('connection-error')).toHaveTextContent('Invalid pairing code');
  });

  it('unpairs', async () => {
    const {store} = await renderProfile({paired: true});
    await fireEvent.press(screen.getByTestId('connection-forget'));
    expect(store.getState().connection.token).toBeNull();
    expect(screen.getByTestId('connection-pair')).toBeOnTheScreen();
  });

  it('lists mini app versions, pending updates and skipped versions', async () => {
    const {store, syncSpy} = await renderProfile();
    await act(async () => {
      store.dispatch(remoteRegistered({app: 'profile', version: '1.0.0', entry: 'e'}));
      store.dispatch(remoteLoaded({app: 'profile'}));
      store.dispatch(remoteRegistered({app: 'profile', version: '1.1.0', entry: 'e2'}));
      store.dispatch(remoteFailed({app: 'gallery', version: '2.0.0', error: 'crash'}));
    });
    expect(screen.getByTestId('ota-profile')).toHaveTextContent(/1\.0\.0 → 1\.1\.0 on restart/);
    expect(screen.getByTestId('ota-gallery')).toHaveTextContent(/skipped 2\.0\.0/);
    expect(screen.getByTestId('ota-restart')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('ota-check'));
    expect(syncSpy).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('ota-clear-bad'));
    expect(store.getState().ota.badVersions).toEqual({});
  });

  it('turns analytics off everywhere', async () => {
    const {store, services} = await renderProfile();
    await fireEvent(screen.getByTestId('privacy-analytics-switch'), 'valueChange', false);
    expect(store.getState().user.analyticsConsent).toBe(false);
    expect(services.analytics.setConsent).toHaveBeenCalledWith(false);
  });
});
