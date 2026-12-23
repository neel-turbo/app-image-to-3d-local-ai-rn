import * as Keychain from 'react-native-keychain';
import type {SecretStore} from '@threed/store';

const SERVICE = 'dev.threed.app.gateway';

/**
 * The pairing token in the iOS Keychain / Android Keystore. It never leaves this
 * device (not in iCloud or computer backups) and needs no Face ID or fingerprint:
 * the app must be able to reconnect by itself.
 */
export function createKeychainSecrets(): SecretStore {
  return {
    async get() {
      const saved = await Keychain.getGenericPassword({service: SERVICE});
      return saved ? {owner: saved.username, secret: saved.password} : null;
    },
    async set(owner, secret) {
      const saved = await Keychain.setGenericPassword(owner, secret, {
        service: SERVICE,
        accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
        storage: Keychain.STORAGE_TYPE.AES_GCM_NO_AUTH, // Android
      });
      if (!saved) throw new Error('The phone did not save the pairing.');
    },
    async clear() {
      await Keychain.resetGenericPassword({service: SERVICE});
    },
  };
}
