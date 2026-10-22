import {Bonjour} from 'bonjour-service';
import {BONJOUR_PROTOCOL, BONJOUR_SERVICE_TYPE} from '@threed/contracts';

/** Advertises `_threed._tcp` so phones on the same Wi-Fi find the Mac automatically. */
export function advertise(name: string, port: number, version: string): () => Promise<void> {
  const bonjour = new Bonjour();
  bonjour.publish({name, type: BONJOUR_SERVICE_TYPE, protocol: BONJOUR_PROTOCOL, port, txt: {version, api: 'v1'}});
  return () =>
    new Promise(resolve => {
      bonjour.unpublishAll(() => {
        bonjour.destroy();
        resolve();
      });
    });
}
