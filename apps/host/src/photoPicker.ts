import {launchImageLibrary} from 'react-native-image-picker';
import type {PhotoPickerPort} from '@threed/store';

/** What the C++ decoder (stb_image) can read. */
const READABLE = /^image\/(jpe?g|png)$/i;

/** file:// URI → plain path, which the native modules and the subject files expect. */
export const toPath = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\//, ''));

/**
 * The system photo picker: PHPicker on iOS, the Android Photo Picker on 13+.
 * Neither needs a storage permission. The library copies each photo into the
 * app cache, so the files stay readable after the picker closes.
 */
export function createPhotoPicker(): PhotoPickerPort {
  return {
    async pick({limit}) {
      const res = await launchImageLibrary({
        mediaType: 'photo',
        selectionLimit: limit,
        // iOS: HEIC photos come back as JPEG. Android converts HEIC by default.
        assetRepresentationMode: 'compatible',
        // Big enough for a sharp cut-out, small enough to decode fast on the phone.
        maxWidth: 4032,
        maxHeight: 4032,
        quality: 0.9,
        includeBase64: false,
        includeExtra: false,
      });
      if (res.didCancel) return {paths: [], skipped: 0};
      if (res.errorCode) throw new Error(res.errorMessage || `Couldn't open your photos (${res.errorCode}).`);
      const assets = res.assets ?? [];
      const readable = assets.filter(a => a.uri && (!a.type || READABLE.test(a.type)));
      return {paths: readable.map(a => toPath(a.uri!)), skipped: assets.length - readable.length};
    },
  };
}

let fakeCount = 0;
/** Detox/simulators: returns sample paths (the fake maths reads any path). */
export function createFakePhotoPicker(): PhotoPickerPort {
  return {
    async pick({limit}) {
      return {paths: Array.from({length: Math.min(limit, 1)}, () => `/simulated/picked-${++fakeCount}.jpg`), skipped: 0};
    },
  };
}
