import {MINI_APPS, MINI_APP_DEV_PORTS, ROUTES} from '../index';

describe('API routes', () => {
  it('builds stable, encoded paths', () => {
    expect(ROUTES.capturePhotos('a b')).toBe('/api/v1/captures/a%20b/photos');
    expect(ROUTES.modelFile('m/1', 'glb')).toBe('/api/v1/models/m%2F1/files/glb');
    expect(ROUTES.otaManifest).toBe('/ota/v1/manifest');
    expect(ROUTES.viewer('x')).toBe('/viewer/x');
  });

  it('declares a dev port for every mini app', () => {
    for (const app of MINI_APPS) expect(MINI_APP_DEV_PORTS[app]).toBeGreaterThan(1024);
    expect(new Set(Object.values(MINI_APP_DEV_PORTS)).size).toBe(MINI_APPS.length);
  });
});
