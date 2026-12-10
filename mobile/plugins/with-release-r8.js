const { withAppBuildGradle, withGradleProperties } = require('@expo/config-plugins');

const minifyKey = 'android.enableMinifyInReleaseBuilds';

module.exports = function withReleaseR8(config) {
  config = withGradleProperties(config, (config) => {
    const properties = config.modResults.filter(entry => entry.type !== 'property' || entry.key !== minifyKey);
    config.modResults = [...properties, { type: 'property', key: minifyKey, value: 'true' }];
    return config;
  });

  return withAppBuildGradle(config, (config) => {
    const { contents } = config.modResults;
    const preset = /getDefaultProguardFile\((["'])proguard-android(?:-optimize)?\.txt\1\)/g;
    if (!contents.includes(minifyKey) || [...contents.matchAll(preset)].length !== 1) {
      throw new Error('Expo Android release R8 configuration changed; check the release Gradle template.');
    }
    config.modResults.contents = contents.replace(preset, 'getDefaultProguardFile("proguard-android-optimize.txt")');
    return config;
  });
};
