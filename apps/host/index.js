import {AppRegistry} from 'react-native';
import {ScriptManager} from '@callstack/repack/client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import App from './src/App';
import {name as appName} from './app.json';

// Persist Re.Pack's script cache metadata so OTA mini apps open offline after
// their first download (bundles themselves are cached on disk by Re.Pack).
if (!__DEV__) {
  ScriptManager.shared.setStorage(AsyncStorage);
}

AppRegistry.registerComponent(appName, () => App);
