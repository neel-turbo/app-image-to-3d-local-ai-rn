import React from 'react';
import {Text} from 'react-native';
import {render, screen} from '@testing-library/react-native';
import {contrastRatio, createTheme, makeStyles, palettes, ThemeProvider, useTheme} from '..';

describe('palettes', () => {
  it.each(['dark', 'light'] as const)('%s text meets WCAG AA on background and surfaces', scheme => {
    const p = palettes[scheme];
    for (const bg of [p.background, p.surface, p.surfaceRaised]) {
      expect(contrastRatio(p.text, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.textMuted, bg)).toBeGreaterThanOrEqual(3);
    }
  });

  it('contrast ratio is symmetric and 21:1 for black on white', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#123456', '#ABCDEF')).toBeCloseTo(contrastRatio('#ABCDEF', '#123456'), 10);
  });

  it('createTheme picks the palette', () => {
    expect(createTheme('light').colors).toBe(palettes.light);
    expect(createTheme().scheme).toBe('dark');
  });
});

describe('ThemeProvider', () => {
  function Probe() {
    const t = useTheme();
    return <Text testID="probe">{t.scheme}</Text>;
  }
  const useStyles = makeStyles(t => ({box: {backgroundColor: t.colors.background}}));
  function Styled() {
    const s = useStyles();
    return <Text testID="styled" style={s.box}>x</Text>;
  }

  it('provides the forced scheme and theme-aware styles', async () => {
    await render(
      <ThemeProvider scheme="light">
        <Probe />
        <Styled />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('probe')).toHaveTextContent('light');
    expect(screen.getByTestId('styled')).toHaveStyle({backgroundColor: palettes.light.background});
  });

  it('defaults to dark without a provider', async () => {
    await render(<Probe />);
    expect(screen.getByTestId('probe')).toHaveTextContent('dark');
  });
});
