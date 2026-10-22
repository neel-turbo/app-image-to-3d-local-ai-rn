/**
 * Design tokens — the only place colours, spacing and type sizes are defined.
 * Shell, Profile and Gallery all render through these, so a mini app shipped
 * over the air always matches the binary it runs inside.
 */

export type ColorScheme = 'dark' | 'light';

export interface Palette {
  background: string;
  surface: string;
  surfaceRaised: string;
  border: string;
  text: string;
  textMuted: string;
  textInverse: string;
  primary: string;
  primaryPressed: string;
  accent: string;
  success: string;
  warning: string;
  danger: string;
  overlay: string;
  cameraScrim: string;
}

export const palettes: Record<ColorScheme, Palette> = {
  dark: {
    background: '#0B0F1A',
    surface: '#141A2A',
    surfaceRaised: '#1C2438',
    border: '#2A3350',
    text: '#F2F5FF',
    textMuted: '#A3ADC8',
    textInverse: '#0B0F1A',
    primary: '#4C6EF5',
    primaryPressed: '#3B5BDB',
    accent: '#7CC4FF',
    success: '#3DD68C',
    warning: '#FFC145',
    danger: '#FF6B6B',
    overlay: 'rgba(11, 15, 26, 0.72)',
    cameraScrim: 'rgba(0, 0, 0, 0.45)',
  },
  light: {
    background: '#F6F8FF',
    surface: '#FFFFFF',
    surfaceRaised: '#EEF1FB',
    border: '#D5DBEE',
    text: '#111628',
    textMuted: '#5A6380',
    textInverse: '#FFFFFF',
    primary: '#3B5BDB',
    primaryPressed: '#2F4AC0',
    accent: '#1C7ED6',
    success: '#2B9A66',
    warning: '#C98A00',
    danger: '#E03131',
    overlay: 'rgba(17, 22, 40, 0.55)',
    cameraScrim: 'rgba(0, 0, 0, 0.45)',
  },
};

/**
 * Gradients (start → end, drawn top-left to bottom-right). One brand gradient
 * for primary actions and headers, plus soft tints for cards and the camera.
 */
export interface Gradients {
  /** Brand: primary buttons, active tab, hero header. */
  brand: readonly [string, string, string];
  /** Calm background wash behind screens. */
  backdrop: readonly [string, string];
  /** Success (ready to build). */
  success: readonly [string, string];
  /** Subtle card tint. */
  card: readonly [string, string];
}

export const gradients: Record<ColorScheme, Gradients> = {
  dark: {
    brand: ['#7C5CFF', '#4C6EF5', '#22C3EE'],
    backdrop: ['#0B0F1A', '#121A33'],
    success: ['#1FB978', '#3DD68C'],
    card: ['#182038', '#141A2A'],
  },
  light: {
    brand: ['#6D4CFF', '#3B5BDB', '#0EA5E9'],
    backdrop: ['#F6F8FF', '#E9EEFF'],
    success: ['#1C9B63', '#2BB673'],
    card: ['#FFFFFF', '#F3F5FE'],
  },
};

export const spacing = {xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48} as const;
export const radii = {sm: 8, md: 12, lg: 18, xl: 24, pill: 999} as const;

export const typography = {
  display: {fontSize: 30, lineHeight: 36, fontWeight: '800'},
  title: {fontSize: 22, lineHeight: 28, fontWeight: '700'},
  heading: {fontSize: 17, lineHeight: 22, fontWeight: '600'},
  body: {fontSize: 15, lineHeight: 21, fontWeight: '400'},
  caption: {fontSize: 12, lineHeight: 16, fontWeight: '500'},
  mono: {fontSize: 12, lineHeight: 16, fontWeight: '500', fontFamily: 'Menlo'},
} as const;

export type TypographyVariant = keyof typeof typography;

export interface Theme {
  scheme: ColorScheme;
  colors: Palette;
  spacing: typeof spacing;
  radii: typeof radii;
  typography: typeof typography;
  gradients: Gradients;
}

export function createTheme(scheme: ColorScheme = 'dark'): Theme {
  return {scheme, colors: palettes[scheme], spacing, radii, typography, gradients: gradients[scheme]};
}

/** WCAG relative luminance — used by tests to keep text legible in both schemes. */
export function relativeLuminance(hex: string): number {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}
