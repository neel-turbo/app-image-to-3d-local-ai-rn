import React, {forwardRef, useCallback, useImperativeHandle, useRef, useState} from 'react';
import {View} from 'react-native';
import {WebView, type WebViewMessageEvent} from 'react-native-webview';
import {AppText, Button} from '@threed/ui';
import {useTheme} from '@threed/theme';
import {openArIntent} from '../sceneViewer';

/** True when both URLs share scheme, host and port. */
export const sameOrigin = (a: string, b: string) => {
  const origin = (u: string) => /^([a-z]+:\/\/[^/?#]+)/i.exec(u)?.[1]?.toLowerCase() ?? null;
  return origin(a) !== null && origin(a) === origin(b);
};

/** Camera presets understood by the gateway's viewer page (gateway/src/viewer.ts). */
export const VIEWS = [
  {id: 'front', label: 'Front'},
  {id: 'back', label: 'Back'},
  {id: 'left', label: 'Left'},
  {id: 'right', label: 'Right'},
  {id: 'top', label: 'Top'},
  {id: 'bottom', label: 'Bottom'},
  {id: 'three-quarter', label: '3/4'},
  {id: 'reset', label: 'Reset'},
] as const;
export type ViewId = (typeof VIEWS)[number]['id'];

type PageMessage =
  | {type: 'ready'}
  | {type: 'progress'; value: number | null}
  | {type: 'error'; message: string}
  | {type: 'interaction'; active: boolean}
  | {type: 'autorotate'; on: boolean}
  | {type: 'snapshot'; data?: string; error?: string};

export interface ModelViewerHandle {
  /** PNG (base64) of what is on screen now. Rejects if the page can't make one in 10 s. */
  snapshot(): Promise<string>;
}

const call = (fn: string, arg: string | boolean) => `window.threedViewer && window.threedViewer.${fn}(${JSON.stringify(arg)}); true;`;

/**
 * The 3D model in a WebView (<model-viewer> served by the Mac), with native
 * buttons for every side, top and underneath, and an auto-rotate switch.
 * `onInteraction` lets the screen stop scrolling while a finger orbits the model.
 */
export const ModelViewer = forwardRef<ModelViewerHandle, {uri: string; onInteraction?: (active: boolean) => void}>(function ModelViewer(
  {uri, onInteraction},
  ref,
) {
  const {colors, radii, spacing} = useTheme();
  // WebView<P = undefined> would make its props `never`; {} keeps them.
  const web = useRef<WebView<{}>>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  const [current, setCurrent] = useState<ViewId | null>(null);
  const pendingSnapshot = useRef<{resolve: (b64: string) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout>} | null>(
    null,
  );

  useImperativeHandle(ref, () => ({
    snapshot: () =>
      new Promise<string>((resolve, reject) => {
        if (!ready) return reject(new Error('The 3D view is still loading.'));
        pendingSnapshot.current?.reject(new Error('Replaced by a newer snapshot'));
        const timer = setTimeout(() => {
          pendingSnapshot.current = null;
          reject(new Error('The 3D view did not answer.'));
        }, 10_000);
        pendingSnapshot.current = {resolve, reject, timer};
        web.current?.injectJavaScript('window.threedViewer && window.threedViewer.snapshot(); true;');
      }),
  }));

  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      let msg: PageMessage;
      try {
        msg = JSON.parse(e.nativeEvent.data) as PageMessage;
      } catch {
        return;
      }
      if (msg.type === 'ready') {
        setReady(true);
        setError(null);
      } else if (msg.type === 'error') setError(msg.message);
      else if (msg.type === 'autorotate') setAutoRotate(msg.on);
      else if (msg.type === 'snapshot') {
        const pending = pendingSnapshot.current;
        pendingSnapshot.current = null;
        if (!pending) return;
        clearTimeout(pending.timer);
        if (msg.data) pending.resolve(msg.data);
        else pending.reject(new Error(msg.error ?? 'No picture'));
      } else if (msg.type === 'interaction') {
        if (msg.active) setCurrent(null); // the user is choosing their own angle
        onInteraction?.(msg.active);
      }
    },
    [onInteraction],
  );

  const show = (id: ViewId) => {
    web.current?.injectJavaScript(call('view', id));
    setCurrent(id === 'reset' ? null : id);
    if (id !== 'reset') setAutoRotate(false);
  };
  const toggleSpin = () => {
    web.current?.injectJavaScript(call('setAutoRotate', !autoRotate));
    setAutoRotate(!autoRotate);
  };

  return (
    <View style={{gap: spacing.sm}}>
      <View
        style={{height: 380, borderRadius: radii.lg, overflow: 'hidden', backgroundColor: colors.surface}}
        onTouchStart={() => onInteraction?.(true)}
        onTouchEnd={() => onInteraction?.(false)}
        onTouchCancel={() => onInteraction?.(false)}>
        <WebView
          ref={web}
          testID="model-viewer"
          source={{uri}}
          originWhitelist={['http://*', 'https://*']}
          style={{backgroundColor: colors.surface}}
          onMessage={onMessage}
          // <model-viewer>'s own AR button navigates to intent://; the WebView would hand
          // that to Linking.openURL, which can't open it.
          onShouldStartLoadWithRequest={req => {
            if (req.url.startsWith('intent://')) {
              void openArIntent(req.url);
              return false;
            }
            // Stay on the gateway's viewer: no navigating this WebView to other sites.
            return req.url === 'about:blank' || sameOrigin(req.url, uri);
          }}
          setSupportMultipleWindows={false}
          // The page owns every gesture (orbit, pinch, pan); nothing should scroll or bounce.
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          nestedScrollEnabled
          allowsInlineMediaPlayback
        />
      </View>
      {error ? (
        <AppText testID="viewer-error" tone="danger">
          {error}
        </AppText>
      ) : (
        <AppText testID="viewer-hint" variant="caption" tone="muted">
          {ready ? 'Drag in any direction to orbit · pinch to zoom · two fingers to move' : 'Loading the 3D model…'}
        </AppText>
      )}
      <View testID="viewer-views" accessibilityRole="toolbar" style={{flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs}}>
        {VIEWS.map(v => (
          <Button
            key={v.id}
            testID={`view-${v.id}`}
            compact
            title={v.label}
            accessibilityLabel={
              v.id === 'reset' ? 'Reset the view' : `View from the ${v.label === '3/4' ? 'three-quarter angle' : v.label.toLowerCase()}`
            }
            variant={current === v.id ? 'primary' : 'secondary'}
            onPress={() => show(v.id)}
          />
        ))}
        <Button
          testID="view-autorotate"
          compact
          title={autoRotate ? 'Stop spinning' : 'Auto-rotate'}
          variant="ghost"
          onPress={toggleSpin}
        />
      </View>
    </View>
  );
});
