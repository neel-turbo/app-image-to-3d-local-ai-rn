import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react-native';
import {ThemeProvider} from '@threed/theme';
import {Avatar, Banner, Button, clampProgress, EmptyState, formatPercent, initialsOf, ProgressBar, progressLabel, TextField} from '..';

const wrap = (ui: React.ReactElement) => render(<ThemeProvider scheme="dark">{ui}</ThemeProvider>);

describe('Button', () => {
  it('calls onPress and exposes an accessible label', async () => {
    const onPress = jest.fn();
    await wrap(<Button title="Build 3D" onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button', {name: 'Build 3D'}));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('is disabled while loading and shows a spinner', async () => {
    const onPress = jest.fn();
    await wrap(<Button title="Save" loading onPress={onPress} />);
    expect(screen.getByTestId('button-spinner')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button'));
    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByRole('button')).toBeDisabled();
  });
});

describe('TextField', () => {
  it('shows errors as alerts and hints otherwise', async () => {
    const {rerender} = await wrap(<TextField label="Name" hint="Visible to you" value="" onChangeText={() => {}} />);
    expect(screen.getByText('Visible to you')).toBeOnTheScreen();
    await rerender(
      <ThemeProvider scheme="dark">
        <TextField label="Name" error="Please enter your name." value="" onChangeText={() => {}} />
      </ThemeProvider>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Please enter your name.');
    expect(screen.queryByText('Visible to you')).toBeNull();
  });

  it('forwards text changes', async () => {
    const onChangeText = jest.fn();
    await wrap(<TextField label="Name" value="" onChangeText={onChangeText} />);
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Ada');
    expect(onChangeText).toHaveBeenCalledWith('Ada');
  });
});

describe('Avatar', () => {
  it.each([
    ['Ada Lovelace', 'AL'],
    ['  grace  ', 'G'],
    ['Alan Mathison Turing', 'AT'],
    ['', '?'],
  ])('initialsOf(%p) = %p', (name, expected) => {
    expect(initialsOf(name)).toBe(expected);
  });

  it('renders initials', async () => {
    await wrap(<Avatar name="Ada Lovelace" testID="avatar" />);
    expect(screen.getByText('AL')).toBeOnTheScreen();
  });
});

describe('ProgressBar', () => {
  it('clamps and reports progress to accessibility', async () => {
    expect(clampProgress(1.7)).toBe(1);
    expect(clampProgress(-1)).toBe(0);
    expect(clampProgress(NaN)).toBe(0);
    await wrap(<ProgressBar testID="pb" progress={0.426} />);
    expect(screen.getByTestId('pb').props.accessibilityValue).toEqual({min: 0, max: 100, now: 43});
  });

  it.each([NaN, undefined, null, Infinity, -Infinity])('never shows a made-up number for %p', async value => {
    expect(formatPercent(value as never)).toBeNull();
    expect(progressLabel('Saving model', value as never)).toBe('Saving model');
    await wrap(<ProgressBar testID="pb" progress={value as never} />);
    const bar = screen.getByTestId('pb');
    expect(bar.props.accessibilityValue).toEqual({min: 0, max: 100});
    expect(bar.props.accessibilityState).toEqual({busy: true});
    expect(JSON.stringify(bar.props.accessibilityValue)).not.toMatch(/NaN|null/);
  });

  it('formats known progress', () => {
    expect(formatPercent(0.426)).toBe('43%');
    expect(formatPercent(1.4)).toBe('100%');
    expect(progressLabel('Meshing', 0.5)).toBe('Meshing · 50%');
    expect(progressLabel('', 0.5)).toBe('50%');
    expect(progressLabel(undefined, undefined)).toBe('');
  });
});

describe('EmptyState & Banner', () => {
  it('fire their actions', async () => {
    const onEmpty = jest.fn();
    const onBanner = jest.fn();
    await wrap(
      <>
        <EmptyState title="No models" actionLabel="Capture" onAction={onEmpty} />
        <Banner tone="danger" title="Oops" message="Failed" actionLabel="Retry" onAction={onBanner} />
      </>,
    );
    await fireEvent.press(screen.getByRole('button', {name: 'Capture'}));
    await fireEvent.press(screen.getByRole('button', {name: 'Retry'}));
    expect(onEmpty).toHaveBeenCalled();
    expect(onBanner).toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Oops');
  });
});

describe('icons, gradients and icon buttons', () => {
  const {Gradient, Icon, IconButton, ICONS} = require('..') as typeof import('..');
  const {gradients} = require('@threed/theme') as typeof import('@threed/theme');

  // Icons are decorative (aria-hidden): screen readers read the button labels instead.
  it('draws a vector icon from the app set', async () => {
    await wrap(<Icon name="camera" size={20} />);
    expect(screen.getByTestId('icon-camera', {includeHiddenElements: true})).toBeOnTheScreen();
    expect(Object.keys(ICONS)).toEqual(expect.arrayContaining(['home', 'gallery', 'profile', 'camera', 'build']));
  });

  it('shows a Button icon before its title', async () => {
    await wrap(<Button title="Ask local AI" icon="bot" variant="secondary" />);
    expect(screen.getByTestId('icon-bot', {includeHiddenElements: true})).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Ask local AI'})).toBeOnTheScreen();
  });

  it('renders children over a gradient', async () => {
    await wrap(
      <Gradient colors={gradients.dark.brand} testID="hero">
        <Icon name="cube" />
      </Gradient>,
    );
    expect(screen.getByTestId('hero')).toContainElement(screen.getByTestId('icon-cube', {includeHiddenElements: true}));
  });

  it('gives icon-only buttons a spoken label and selected state', async () => {
    const onPress = jest.fn();
    await wrap(<IconButton icon="grid" label="Guide grid on" active variant="glass" onPress={onPress} />);
    const button = screen.getByRole('button', {name: 'Guide grid on'});
    expect(button).toBeSelected();
    await fireEvent.press(button);
    expect(onPress).toHaveBeenCalled();
  });

  it('keeps a brand gradient per colour scheme', () => {
    for (const scheme of ['dark', 'light'] as const) expect(gradients[scheme].brand).toHaveLength(3);
  });
});
