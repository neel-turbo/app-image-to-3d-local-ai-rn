import {Platform} from 'react-native';
import Share from 'react-native-share';
import * as FS from '@dr.pogodin/react-native-fs';
import {createFakeShare, createShareService} from '../share';

const open = Share.open as jest.Mock;
const fs = FS as jest.Mocked<typeof FS>;

describe('share service (system share sheet)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('downloads the model into the app cache, then shares that file', async () => {
    (fs.exists as jest.Mock).mockResolvedValueOnce(true);
    (fs.readDir as jest.Mock).mockResolvedValueOnce([{path: '/cache/share/old.glb'}]);
    const result = await createShareService().shareFile({url: 'http://mac:8787/api/v1/models/m1/files/glb', headers: {authorization: 'Bearer t'}, filename: 'Mug.glb', mimeType: 'model/gltf-binary', title: 'Mug — 3D model'});
    expect(result).toBe('shared');
    expect(fs.unlink).toHaveBeenCalledWith('/cache/share/old.glb'); // the cache doesn't grow
    expect(fs.downloadFile).toHaveBeenCalledWith(expect.objectContaining({fromUrl: 'http://mac:8787/api/v1/models/m1/files/glb', headers: {authorization: 'Bearer t'}, toFile: '/cache/share/Mug.glb'}));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({url: 'file:///cache/share/Mug.glb', filename: 'Mug.glb', title: 'Mug — 3D model', failOnCancel: false}));
    expect(open.mock.calls[0][0].type).toBe(Platform.OS === 'android' ? 'application/octet-stream' : 'model/gltf-binary');
  });

  it('turns HTTP failures into messages and removes the partial file', async () => {
    (fs.downloadFile as jest.Mock).mockReturnValueOnce({jobId: 2, promise: Promise.resolve({jobId: 2, statusCode: 401, bytesWritten: 0})});
    await expect(createShareService().shareFile({url: 'u', filename: 'a.glb', mimeType: 'm', title: 't'})).rejects.toThrow('Pair with your Mac again');
    expect(fs.unlink).toHaveBeenCalledWith('/cache/share/a.glb');
    expect(open).not.toHaveBeenCalled();
  });

  it('writes a picture and reports a dismissed sheet', async () => {
    open.mockResolvedValueOnce({success: false, dismissedAction: true, message: ''});
    expect(await createShareService().shareImage({base64: 'iVBO', filename: 'Mug.png', title: 'Mug'})).toBe('dismissed');
    expect(fs.writeFile).toHaveBeenCalledWith('/cache/share/Mug.png', 'iVBO', 'base64');
    expect(open).toHaveBeenCalledWith(expect.objectContaining({url: 'file:///cache/share/Mug.png', type: 'image/png'}));
  });

  it('shares links as text with the URL', async () => {
    await createShareService().shareLink({title: 'Mug', message: 'Open it', url: 'http://mac:8787/s/abc'});
    const opts = open.mock.calls[0][0];
    expect(`${opts.message} ${opts.url ?? ''}`).toContain('http://mac:8787/s/abc');
  });

  it('the Detox fake records what was shared', async () => {
    const fake = createFakeShare();
    await fake.shareLink({title: 't', message: 'm', url: 'http://x/s/1'});
    expect(fake.shared).toEqual([{kind: 'link', name: 'http://x/s/1'}]);
  });
});
