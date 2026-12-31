// Build from the already verified application payload. Using makensis directly
// keeps the updater's file list intact and does not require Wine on macOS.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { NSIS_PATH, NsisTargetOptions } = require('app-builder-lib/out/targets/nsis/nsisUtil');
const { appBuilderPath } = require('app-builder-bin');

async function buildInstaller(version) {
  const { parseTag } = await import('./release.mjs');
  const { winName, winSetupName } = parseTag('zmzai-code-v' + version);
  const root = path.resolve(__dirname, '..');
  const dist = path.join(root, 'dist');
  const payload = path.join(dist, winName);
  if (!fs.statSync(payload).size) throw Error('Windows ZIP 为空');
  const work = fs.mkdtempSync(path.join(dist, 'setup-'));
  try {
    const icon = JSON.parse(execFileSync(appBuilderPath, ['icon', '--format=ico',
      '--input', path.join(root, 'assets/icon-mac.png'), '--out', work], { encoding: 'utf8' })).icons[0].file;
    // Reuse electron-builder's pinned, checksum-verified NSIS toolchain.
    NsisTargetOptions.resolve({});
    const nsis = await NSIS_PATH();
    const windows = process.platform === 'win32';
    const compiler = path.join(nsis, windows ? 'Bin/makensis.exe' : process.platform === 'darwin' ? 'mac/makensis' : 'linux/makensis');
    const prefix = windows ? '/' : '-';
    const [stable, rc = '0'] = version.split('-rc.');
    const definitions = { VERSION: version, FILE_VERSION: stable + '.' + rc, PAYLOAD: payload, ICON_FILE: icon };
    const args = ['V2', 'WX', 'INPUTCHARSET', 'UTF8', ...Object.entries(definitions).map(([key, value]) => 'D' + key + '=' + value)];
    execFileSync(compiler, [...args.map(arg => arg === 'UTF8' ? arg : prefix + arg), prefix + 'NOCD',
      path.join(__dirname, 'windows-setup.nsi')], { cwd: work, stdio: 'inherit', env: { ...process.env, NSISDIR: nsis } });
    fs.renameSync(path.join(work, 'ZMZAI-Code-Installer.exe'), path.join(dist, winSetupName));
    console.log('Windows x64 安装版', winSetupName);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

module.exports = { buildInstaller };
if (require.main === module) {
  buildInstaller(require('../package.json').version).catch(error => { console.error(error); process.exitCode = 1; });
}
