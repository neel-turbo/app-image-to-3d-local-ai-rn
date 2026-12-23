import * as Keychain from 'react-native-keychain';
import {createKeychainSecrets} from '../secrets';

describe('pairing token in the Keychain / Keystore', () => {
  it('stores, reads and clears it, for this device only and without asking for a fingerprint', async () => {
    const secrets = createKeychainSecrets();
    expect(await secrets.get()).toBeNull();
    await secrets.set('http://10.0.0.2:8787', 'secret');
    expect(await secrets.get()).toEqual({owner: 'http://10.0.0.2:8787', secret: 'secret'});
    const options = (Keychain.setGenericPassword as jest.Mock).mock.calls[0][2];
    expect(options).toMatchObject({accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, storage: Keychain.STORAGE_TYPE.AES_GCM_NO_AUTH});
    expect(options.accessControl).toBeUndefined();
    await secrets.clear();
    expect(await secrets.get()).toBeNull();
  });

  it('a refused save is an error, so the caller can keep the pairing another way', async () => {
    (Keychain.setGenericPassword as jest.Mock).mockResolvedValueOnce(false);
    await expect(createKeychainSecrets().set('a', 'b')).rejects.toThrow('did not save');
  });
});
