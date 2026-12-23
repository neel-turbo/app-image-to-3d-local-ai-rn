import {Alert, AppState, Linking, NativeModules, Platform} from 'react-native';

type IntentLauncher = {openIntentUri(uri: string): Promise<void>};

const SCENE_VIEWER = 'https://arvr.google.com/scene-viewer/1.0';

/** The intent:// URI that opens a GLB in Google's Scene Viewer (AR on Android). */
export const sceneViewerIntent = (glbUrl: string) => {
  const query = `file=${encodeURIComponent(glbUrl)}&mode=ar_preferred`;
  const fallback = encodeURIComponent(`${SCENE_VIEWER}?${query}`);
  return `intent://arvr.google.com/scene-viewer/1.0?${query}#Intent;scheme=https;package=com.google.android.googlequicksearchbox;action=android.intent.action.VIEW;S.browser_fallback_url=${fallback};end;`;
};

/**
 * Only Scene Viewer, nothing else. The 3D page can ask for any `intent://` address,
 * and a page is not to be trusted with starting apps or opening other links.
 */
export const isSceneViewerIntent = (uri: string) => /^intent:\/\/arvr\.google\.com\/scene-viewer\/[^#]*#Intent;/i.test(uri);

/**
 * Opens an `intent://` URI. Linking.openURL can't (RN does ACTION_VIEW on the raw
 * URI and throws "Could not open URL"), so this goes through the host's native
 * IntentLauncher, which parses it with Intent.parseUri.
 */
export async function openIntentUri(uri: string): Promise<void> {
  const launcher = NativeModules.IntentLauncher as IntentLauncher | undefined;
  try {
    if (!isSceneViewerIntent(uri)) throw new Error('Not an AR link');
    if (Platform.OS === 'android' && launcher) return await launcher.openIntentUri(uri);
    // Older host without the module: open the https fallback instead.
    const fallback = /S\.browser_fallback_url=([^;]+)/.exec(uri)?.[1];
    const url = fallback ? decodeURIComponent(fallback) : '';
    if (!url.startsWith('https://arvr.google.com/')) throw new Error('No fallback URL');
    await Linking.openURL(url);
  } catch {
    Alert.alert('AR unavailable', 'Install or update the Google app and Google Play Services for AR to view models in AR.');
  }
}

/** AR that closes this fast closed by itself (nobody looks at a model for under 6 s). */
export const QUICK_RETURN_MS = 6000;

/**
 * Calls `onQuickReturn` if the app is back in front within QUICK_RETURN_MS of opening
 * AR — e.g. the Google app's Scene Viewer crashing on start (seen with Google app
 * 17.66 on Android 15/16, even for Google's own sample model). Returns a stop function.
 */
export function watchQuickReturn(onQuickReturn: () => void, now: () => number = Date.now): () => void {
  const openedAt = now();
  let left = false;
  const stop = () => {
    clearTimeout(timer);
    sub.remove();
  };
  const sub = AppState.addEventListener('change', state => {
    if (state !== 'active') {
      left = true;
      return;
    }
    if (left) {
      stop();
      if (now() - openedAt < QUICK_RETURN_MS) onQuickReturn();
    }
  });
  // Give up watching if AR never opened (e.g. no Google app).
  const timer = setTimeout(stop, QUICK_RETURN_MS * 5);
  return stop;
}

/** Opens Scene Viewer for a model and explains if it closes straight away. */
export const openSceneViewer = (glbUrl: string) => openArIntent(sceneViewerIntent(glbUrl));

/** Opens an AR intent:// URI (ours, or model-viewer's AR button) and explains if it closes straight away. */
export async function openArIntent(uri: string): Promise<void> {
  const stop = watchQuickReturn(() =>
    Alert.alert(
      'AR closed straight away',
      'Google’s AR viewer (in the Google app) stopped as it opened. This is a problem in the Google app, not your model — it happens with Google’s own samples too.\n\n' +
        'Try: Play Store → Google → Update. If it still closes: Settings → Apps → Google → Storage → Clear cache, or ⋮ → Uninstall updates.\n\n' +
        'You can still turn, zoom and share the model here in the app.',
    ),
  );
  try {
    await openIntentUri(uri);
  } catch {
    stop();
  }
}
