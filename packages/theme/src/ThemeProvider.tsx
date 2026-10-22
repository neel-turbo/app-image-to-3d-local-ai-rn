import React, {createContext, useContext, useMemo} from 'react';
import {StyleSheet, useColorScheme, type ImageStyle, type TextStyle, type ViewStyle} from 'react-native';
import {createTheme, type ColorScheme, type Theme} from './tokens';

const ThemeContext = createContext<Theme>(createTheme('dark'));

export interface ThemeProviderProps {
  /** Force a scheme; defaults to the OS setting (dark when unknown). */
  scheme?: ColorScheme;
  children: React.ReactNode;
}

export function ThemeProvider({scheme, children}: ThemeProviderProps) {
  const system = useColorScheme();
  const resolved: ColorScheme = scheme ?? (system === 'light' ? 'light' : 'dark');
  const theme = useMemo(() => createTheme(resolved), [resolved]);
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}

/**
 * Memoised, theme-aware StyleSheet factory:
 *   const useStyles = makeStyles(t => ({ root: { backgroundColor: t.colors.background } }));
 */
type NamedStyles<T> = {[P in keyof T]: ViewStyle | TextStyle | ImageStyle};

export function makeStyles<T extends NamedStyles<T>>(factory: (theme: Theme) => T) {
  return function useStyles(): T {
    const theme = useTheme();
    return useMemo(() => StyleSheet.create(factory(theme)) as T, [theme]);
  };
}
