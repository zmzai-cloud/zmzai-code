// The installer embeds the exact portable archive used by the ZIP updater.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { build, Platform, Arch } = require('electron-builder');
const { auditPeerClosure } = require('./runtime-peers.cjs');
const { rebrandClientAssets } = require('./rebrand-client.cjs');
const { windowsIcon, brandExecutable, verifyBrand } = require('./windows-brand.cjs');
const root = path.resolve(__dirname, '..');
const pkg = require('../package.json');
async function buildWindows() {
  const stage = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'zmzai-win-'));
  try {
    const archives = new Set(Object.values({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies })
      .filter(spec => spec.startsWith('file:')).map(spec => spec.slice(5)));
    for (const file of archives) {
      if (!file.endsWith('.tgz') || path.isAbsolute(file) || file.split(/[\\/]/).includes('..'))
        throw Error(`不支持的本地依赖路径：${file}`);
    }
    for (const file of ['package-lock.json', ...archives, ...pkg.build.files.filter(f => !f.includes('*'))]) {
      if (file.endsWith('.swift')) continue;
      const dest = path.join(stage, file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(root, file), dest);
    }
    fs.cpSync(path.join(root, 'assets'), path.join(stage, 'assets'), {
      recursive: true, filter: src => path.basename(src) !== 'keychain-helper'
    });
    execFileSync(process.execPath, [process.env.npm_execpath, 'ci', '--os=win32', '--cpu=x64',
      '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: stage, stdio: 'inherit' });
    for (const file of archives) fs.unlinkSync(path.join(stage, file));
    const config = { ...pkg.build, electronVersion: pkg.devDependencies.electron,
      // Type declarations are not needed at runtime.
      files: [...pkg.build.files, '!node_modules/**/*.d.ts', '!node_modules/**/*.d.mts',
        '!node_modules/**/*.d.cts'],
      electronDist: process.env.WIN_ELECTRON_DIST || null, npmRebuild: false, publish: null,
      directories: { output: path.join(root, 'dist') },
      // Skip electron-builder's Wine-dependent resource editor. afterPack
      // applies the same brand to the ZIP, installed application and windows.
      win: { signAndEditExecutable: false },
      artifactName: 'ZMZAI-Code-${version}-Windows-${arch}.${ext}',
      async afterPack({ appOutDir }) {
        const app = path.join(appOutDir, 'resources', 'app');
        const missing = auditPeerClosure(app);
        if (missing.length) throw Error(JSON.stringify(missing.slice(0, 10)));
        for (const file of [
          'node_modules/@deepseek-ai/dsh/lib/bin.js',
          'node_modules/node-pty/prebuilds/win32-x64/conpty.node',
          'node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node',
        ]) fs.accessSync(path.join(app, file));
        rebrandClientAssets(app);
        await require('./windows-asar.cjs').packWindowsApp(path.dirname(app));
        const icon = await windowsIcon();
        const program = path.join(appOutDir, pkg.build.productName + '.exe');
        fs.writeFileSync(path.join(appOutDir, 'resources', 'icon.ico'), icon);
        fs.writeFileSync(program, brandExecutable(fs.readFileSync(program), icon, pkg.version));
        verifyBrand(fs.readFileSync(program), icon, pkg.version);
        const { marker } = require('../electron/windows-install.cjs');
        const files = fs.readdirSync(appOutDir).filter(file => file !== marker);
        fs.writeFileSync(path.join(appOutDir, marker), JSON.stringify({ version: pkg.version, arch: 'x64', files }));
      }
    };
    fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({ ...pkg, build: undefined }));
    await build({ projectDir: stage, targets: Platform.WINDOWS.createTarget(['zip'], Arch.x64), config, publish: 'never' });
    await require('./build-installer.cjs').buildInstaller(pkg.version);
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}
module.exports = { buildWindows };
if (require.main === module) buildWindows().catch(error => { console.error(error); process.exitCode = 1; });
