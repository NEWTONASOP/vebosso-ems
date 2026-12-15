const fs = require('node:fs');
const path = require('node:path');
const { withMainApplication } = require('expo/config-plugins');

module.exports = config => withMainApplication(config, mod => {
  const app = mod.modResults;
  const marker = '    super.onCreate()';
  const install = 'com.facebook.react.modules.network.OkHttpClientProvider.setOkHttpClientFactory';
  if (!app.contents.includes(install)) {
    if (app.language !== 'kt' || !app.contents.includes(marker)) {
      throw new Error('Cannot locate Android MainApplication.onCreate for network fallback');
    }
    app.contents = app.contents.replace(marker, marker + `
    ${install} {
      com.vebosso.network.RouteFallback.configure(
        com.facebook.react.modules.network.OkHttpClientProvider.createClientBuilder(this)
      ).build()
    }`);
  }
  const dest = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/java/com/vebosso/network');
  fs.mkdirSync(dest, { recursive: true });
  fs.copyFileSync(require.resolve('./RouteFallback.java'), path.join(dest, 'RouteFallback.java'));
  return mod;
});
