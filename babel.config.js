// Root Babel config: used by Jest for every React Native workspace and by
// Re.Pack's babel-swc-loader (each app has its own babel.config.js that
// extends this one).
module.exports = {
  presets: ['module:@react-native/babel-preset'],
};
