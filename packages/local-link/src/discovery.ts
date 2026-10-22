import {BONJOUR_PROTOCOL, BONJOUR_SERVICE_TYPE} from '@threed/contracts';
import type {DiscoveredGateway, DiscoveryPort} from '@threed/store';

/** Minimal surface of react-native-zeroconf we rely on (keeps tests simple). */
export interface ZeroconfLike {
  on(event: 'resolved', listener: (service: {name: string; host: string; port: number; addresses?: string[]; ipv4?: string[]}) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  scan(type?: string, protocol?: string, domain?: string): void;
  stop(): void;
  removeDeviceListeners(): void;
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Finds gateways advertising `_threed._tcp` on the LAN. Resolves after `timeoutMs`. */
export function createZeroconfDiscovery(factory: () => ZeroconfLike): DiscoveryPort {
  return {
    discover(timeoutMs: number): Promise<DiscoveredGateway[]> {
      return new Promise(resolve => {
        let zc: ZeroconfLike;
        try {
          zc = factory();
        } catch {
          resolve([]);
          return;
        }
        const found = new Map<string, DiscoveredGateway>();
        zc.on('resolved', service => {
          // Prefer an IPv4 literal: .local hostnames don't resolve on every Android.
          const address = service.ipv4?.[0] ?? service.addresses?.find(a => IPV4.test(a)) ?? service.host?.replace(/\.$/, '');
          if (!address || !service.port) return;
          found.set(service.name, {name: service.name, url: `http://${address}:${service.port}`});
        });
        zc.on('error', () => {});
        zc.scan(BONJOUR_SERVICE_TYPE, BONJOUR_PROTOCOL, 'local.');
        setTimeout(() => {
          try {
            zc.stop();
            zc.removeDeviceListeners();
          } finally {
            resolve([...found.values()].sort((a, b) => a.name.localeCompare(b.name)));
          }
        }, timeoutMs);
      });
    },
  };
}
