// Local Apple Silicon preview only. Keep the release manifest, signing and
// update channel unchanged. This prerelease is intentionally not an RC tag.
const { build } = require('../package.json');
const productName = 'ZMZAI Code Preview';
const version = '1.3.0-ui.3';
module.exports = {
  ...build,
  appId: 'cloud.zmzai.code.preview',
  productName,
  extraMetadata: { version, productName },
  directories: { output: 'dist/ui-preview/' + version },
  mac: { ...build.mac, extendInfo: { ...build.mac.extendInfo, CFBundleDisplayName: productName } },
};
