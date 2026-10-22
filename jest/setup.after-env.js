/* eslint-env jest */
// Extends expect with RNTL matchers (toBeOnTheScreen, toHaveTextContent, ...).
require('@testing-library/react-native');

// Keep test output readable: React Navigation and RN warn about things that are
// irrelevant in a renderer without a native view hierarchy.
const originalWarn = console.warn;
beforeAll(() => {
  jest.spyOn(console, 'warn').mockImplementation((...args) => {
    const msg = String(args[0] ?? '');
    if (/Sending `onAnimatedValueUpdate`|useNativeDriver|Animated:/.test(msg)) return;
    originalWarn(...args);
  });
});
afterAll(() => {
  console.warn.mockRestore?.();
});
