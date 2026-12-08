// Windows only: the Android SDK's default CMake 3.22.1 ships ninja 1.10, which can't create
// paths over 260 characters, so react-native-worklets' native build fails. CMake 3.31.6's
// ninja 1.12 can (with Windows long paths on). prebuild regenerates android/, so this writes
// cmake.dir into android/local.properties every time.
const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const CMAKE_VERSION = '3.31.6';

module.exports = function withWindowsCmake(config) {
  return withDangerousMod(config, [
    'android',
    (config) => {
      if (process.platform !== 'win32') return config;
      const sdk =
        process.env.ANDROID_HOME ||
        process.env.ANDROID_SDK_ROOT ||
        path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
      const cmake = path.join(sdk, 'cmake', CMAKE_VERSION);
      if (!fs.existsSync(cmake)) {
        console.warn(
          `[with-windows-cmake] CMake ${CMAKE_VERSION} isn't in ${sdk}. Install it with: sdkmanager "cmake;${CMAKE_VERSION}"`,
        );
        return config;
      }
      // .properties files need ':' and '\' escaped
      const esc = (p) => p.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
      const file = path.join(config.modRequest.platformProjectRoot, 'local.properties');
      const kept = fs.existsSync(file)
        ? fs
            .readFileSync(file, 'utf8')
            .split(/\r?\n/)
            .filter((line) => line && !/^(sdk|cmake)\.dir=/.test(line))
        : [];
      fs.writeFileSync(file, [...kept, `sdk.dir=${esc(sdk)}`, `cmake.dir=${esc(cmake)}`, ''].join('\n'));
      return config;
    },
  ]);
};
