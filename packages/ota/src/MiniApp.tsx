import React, {createContext, useCallback, useContext, useEffect, useState} from 'react';
import {ActivityIndicator, View} from 'react-native';
import {selectOtaApp, useAppDispatch, useAppSelector} from '@threed/store';
import {EmptyState} from '@threed/ui';
import {useTheme} from '@threed/theme';
import type {OtaController} from './controller';

const OtaContext = createContext<OtaController | null>(null);

export function OtaProvider({controller, children}: {controller: OtaController; children: React.ReactNode}) {
  return <OtaContext.Provider value={controller}>{children}</OtaContext.Provider>;
}

export function useOta(): OtaController {
  const controller = useContext(OtaContext);
  if (!controller) throw new Error('useOta() must be used inside <OtaProvider>');
  return controller;
}

class MiniAppErrorBoundary extends React.Component<
  {name: string; onError: (error: Error) => void; children: React.ReactNode},
  {failed: boolean}
> {
  override state = {failed: false};

  static getDerivedStateFromError() {
    return {failed: true};
  }

  override componentDidCatch(error: Error) {
    this.props.onError(error);
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

export interface MiniAppProps {
  name: string;
  /** Props forwarded to the federated component. */
  props?: Record<string, unknown>;
  testID?: string;
}

/**
 * Renders a Module Federation mini app: loads its remote through the OTA
 * controller, shows progress, and isolates crashes so a broken mini app can
 * never take the shell down. A crash blacklists that version on this device
 * and falls back to the previous one automatically.
 */
export function MiniApp({name, props, testID}: MiniAppProps) {
  const controller = useOta();
  const dispatch = useAppDispatch();
  const status = useAppSelector(state => selectOtaApp(state, name));
  const {colors} = useTheme();
  const [Component, setComponent] = useState<React.ComponentType<Record<string, unknown>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setError(null);
    setComponent(null);
    dispatch(controller.load(name))
      .unwrap()
      .then((mod: {default: React.ComponentType<Record<string, unknown>>}) => alive && setComponent(() => mod.default))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String((e as {message?: string})?.message ?? e)));
    return () => {
      alive = false;
    };
  }, [controller, dispatch, name, attempt]);

  const onRenderError = useCallback(
    async (renderError: Error) => {
      setComponent(null);
      const rolledBack = await dispatch(controller.rollback({app: name, error: renderError.message})).unwrap();
      if (rolledBack) setAttempt(a => a + 1);
      else setError(`${name} crashed: ${renderError.message}`);
    },
    [controller, dispatch, name],
  );

  if (error) {
    return (
      <EmptyState
        testID={`${testID ?? name}-error`}
        glyph="⚠︎"
        title={`Couldn't open ${name}`}
        message={error}
        actionLabel="Try again"
        onAction={() => setAttempt(a => a + 1)}
      />
    );
  }

  if (!Component) {
    return (
      <View testID={`${testID ?? name}-loading`} style={{flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background}}>
        <ActivityIndicator color={colors.accent} accessibilityLabel={`Loading ${name} ${status?.version ?? ''}`.trim()} />
      </View>
    );
  }

  return (
    <View testID={testID ?? name} style={{flex: 1}}>
      <MiniAppErrorBoundary key={attempt} name={name} onError={onRenderError}>
        <Component {...props} />
      </MiniAppErrorBoundary>
    </View>
  );
}
