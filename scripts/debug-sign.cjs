const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { auditPeerClosure } = require('./runtime-peers.cjs');
const { rebrandClientAssets } = require('./rebrand-client.cjs');
function signDebugApp(bundle, run = spawnSync) {
  for (const args of [['--force', '--deep', '--sign', '-', bundle], ['--verify', '--deep', '--strict', bundle]]) {
    const result = run('/usr/bin/codesign', args, { encoding: 'utf8' });
    if (result.error || result.status !== 0) throw new Error(`调试签名或验证失败：${String(result.error?.message || result.stderr || result.status).slice(0, 800)}`);
  }
}
async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const bundle = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const appRoot = join(bundle, 'Contents', 'Resources', 'app');
  const missing = auditPeerClosure(appRoot);
  if (missing.length) throw new Error(`安装包缺少 ${missing.length} 个必需 peer：${missing.slice(0, 12).map(x => `${x.owner} → ${x.peer}`).join('；')}`);
  const branding = rebrandClientAssets(appRoot, { appVersion: context.packager.appInfo.version });
  console.log(`已整理 ${branding.replacements} 处内置界面文案`);
  signDebugApp(bundle);
}
module.exports = afterPack;
module.exports.signDebugApp = signDebugApp;
