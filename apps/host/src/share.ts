import {Platform} from 'react-native';
import Share from 'react-native-share';
import {CachesDirectoryPath, downloadFile, exists, mkdir, readDir, unlink, writeFile} from '@dr.pogodin/react-native-fs';
import type {ShareOutcome, SharePort} from '@threed/store';

const SHARE_DIR = `${CachesDirectoryPath}/share`;

/** Keeps only the file being shared now: earlier ones are deleted (the cache can't grow). */
async function freshPath(filename: string): Promise<string> {
  if (await exists(SHARE_DIR)) {
    for (const item of await readDir(SHARE_DIR)) await unlink(item.path).catch(() => undefined);
  } else {
    await mkdir(SHARE_DIR);
  }
  return `${SHARE_DIR}/${filename}`;
}

const outcome = (r: {success?: boolean; dismissedAction?: boolean}): ShareOutcome =>
  r.success && !r.dismissedAction ? 'shared' : 'dismissed';

/**
 * The system share sheet, used by the Gallery mini app through `services.share`:
 * the model file is downloaded from the Mac into the app cache first, so every
 * target works (AirDrop, Messages, WhatsApp, Mail, Files, Drive…). On Android
 * react-native-share hands it out through its FileProvider (cache dir).
 */
export function createShareService(): SharePort {
  return {
    canShareFiles: true,
    async shareFile({url, headers, filename, mimeType, title, message}) {
      const path = await freshPath(filename);
      const {promise} = downloadFile({fromUrl: url, headers, toFile: path, connectionTimeout: 15_000, readTimeout: 120_000});
      const res = await promise;
      if (res.statusCode !== 200) {
        await unlink(path).catch(() => undefined);
        throw new Error(
          res.statusCode === 401
            ? 'Pair with your Mac again to share this model.'
            : `Couldn't download the model from your Mac (HTTP ${res.statusCode}).`,
        );
      }
      return outcome(
        await Share.open({
          url: `file://${path}`,
          filename,
          // Android filters share targets by type: a generic type keeps WhatsApp, Drive, Gmail… available.
          type: Platform.OS === 'android' ? 'application/octet-stream' : mimeType,
          title,
          subject: title,
          message,
          failOnCancel: false,
        }),
      );
    },
    async shareImage({base64, filename, title, message}) {
      const path = await freshPath(filename);
      await writeFile(path, base64, 'base64');
      return outcome(
        await Share.open({url: `file://${path}`, filename, type: 'image/png', title, subject: title, message, failOnCancel: false}),
      );
    },
    async shareLink({title, message, url}) {
      // iOS shows the URL as a rich link; Android shares the text (which includes the URL).
      return outcome(
        await Share.open({
          title,
          subject: title,
          message: Platform.OS === 'ios' ? message : `${message}\n${url}`,
          url: Platform.OS === 'ios' ? url : undefined,
          failOnCancel: false,
        }),
      );
    },
  };
}

/** Detox / simulators: no system share sheet to drive, so record and report success. */
export function createFakeShare(): SharePort & {shared: Array<{kind: string; name: string}>} {
  const shared: Array<{kind: string; name: string}> = [];
  return {
    shared,
    canShareFiles: true,
    shareFile: async ({filename}) => (shared.push({kind: 'file', name: filename}), 'shared'),
    shareImage: async ({filename}) => (shared.push({kind: 'image', name: filename}), 'shared'),
    shareLink: async ({url}) => (shared.push({kind: 'link', name: url}), 'shared'),
  };
}
