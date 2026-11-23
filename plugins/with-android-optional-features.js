const { createRunOncePlugin, withAndroidManifest } = require('@expo/config-plugins');

// Google Play infers hardware requirements the manifest never states:
// android:screenOrientation="portrait" (app.json "orientation") implies a
// required android.hardware.screen.portrait, and expo-network's
// ACCESS_WIFI_STATE implies a required android.hardware.wifi. Play blocked
// 1.1.6 from review because those exclude devices (tablets, desktop, XR,
// phones without Wi-Fi). Neither is essential — the app runs fine on mobile
// data and in landscape-only hardware — so declare both optional.
const OPTIONAL_FEATURES = ['android.hardware.screen.portrait', 'android.hardware.wifi'];

const withAndroidOptionalFeatures = (config) =>
  withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    const features = (manifest['uses-feature'] = manifest['uses-feature'] || []);

    for (const name of OPTIONAL_FEATURES) {
      const existing = features.find((f) => f.$ && f.$['android:name'] === name);
      if (existing) {
        existing.$['android:required'] = 'false';
      } else {
        features.push({ $: { 'android:name': name, 'android:required': 'false' } });
      }
    }

    return config;
  });

module.exports = createRunOncePlugin(
  withAndroidOptionalFeatures,
  'with-android-optional-features',
  '1.0.0',
);
module.exports.OPTIONAL_FEATURES = OPTIONAL_FEATURES;
