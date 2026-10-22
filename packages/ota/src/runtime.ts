import {loadRemote, registerRemotes} from '@module-federation/enhanced/runtime';

/** The two Module Federation runtime calls OTA needs (a port, so tests can fake it). */
export interface FederationRuntime {
  registerRemotes(remotes: Array<{name: string; entry: string}>, options?: {force?: boolean}): void;
  loadRemote<T>(id: string): Promise<T | null>;
}

export const moduleFederationRuntime: FederationRuntime = {
  registerRemotes: (remotes, options) => registerRemotes(remotes, options),
  loadRemote: id => loadRemote(id),
};
