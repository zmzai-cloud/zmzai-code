const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { stageWindows, discardStage } = require('../electron/windows-install.cjs');
const { _electron } = require('playwright');
const { windowsIcon, verifyBrand } = require('./windows-brand.cjs');

async function verify() {
  const { parseTag } = await import('./release.mjs');
  const { version, winName } = parseTag(process.argv[2]);
  const home = mkdtempSync(join(tmpdir(), 'code-win-'));
  const installed = process.argv[3] === '--installed';
  const bundle = installed ? join(process.env.LOCALAPPDATA, 'Programs', 'ZMZAI Code', 'app') : join(home, 'ZMZAI Code');
  let app;
  try {
    if (!installed) execFileSync('7z', ['x', resolve('dist', winName), '-o' + bundle, '-y']);
    const executablePath = join(bundle, 'ZMZAI Code.exe');
    const root = join(bundle, 'resources', 'app.asar');
    const pkg = JSON.parse(readFileSync(join(bundle, 'resources', 'app', 'package.json')));
    assert.equal(pkg.name, 'zmzai-code');
    assert.equal(pkg.version, version);
    assert.equal(pkg.updatePublicKey, process.env.UPDATE_PUBLIC_KEY || undefined);
    const icon = await windowsIcon();
    assert.ok(readFileSync(join(bundle, 'resources', 'icon.ico')).equals(icon), '窗口图标与品牌原图不一致');
    verifyBrand(readFileSync(executablePath), icon, version);
    if (installed) verifyBrand(readFileSync(join(bundle, '..', 'Uninstall.exe')), icon, version, true);
    for (const path of [executablePath, join(root + '.unpacked', 'node_modules/node-pty/prebuilds/win32-x64/conpty.node'),
      join(root + '.unpacked', 'node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node')]) {
      const pe = readFileSync(path);
      const start = pe.readUInt32LE(0x3c);
      assert.equal(pe.readUInt32LE(start), 0x4550);
      assert.equal(pe.readUInt16LE(start + 4), 0x8664);
    }
    const smokeErrors = [];
    for (const script of ['packaged-harness.mjs', 'packaged-windows-smoke.mjs']) {
      try {
        execFileSync(executablePath, [join(__dirname, script), root], {
          cwd: home, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', timeout: 180000,
        });
      } catch (error) { console.error(`${script}: ${error.message}`); smokeErrors.push(script); }
    }
    const profile = join(home, 'profile');
    if (pkg.updatePublicKey) {
      const zip = resolve('dist', winName);
      const hash = path => createHash('sha512').update(readFileSync(path)).digest('hex');
      const expected = hash(zip);
      const prepared = await stageWindows({executable:executablePath, profile, archive:zip,
        current:version, version, key:pkg.updatePublicKey, verify: path => assert.equal(hash(path),expected)});
      await discardStage(prepared);
    }
    app = await _electron.launch({ executablePath, args: ['--disable-gpu', '--user-data-dir=' + profile],
      cwd: home, timeout: 60000, env: { ...process.env, ZMZAI_DESKTOP_HOME: profile,
        ZMZAI_DSH_HOME: join(home, 'workspace'), BLOG_URL: 'https://127.0.0.1:1', RELAY_URL: 'https://127.0.0.1:1/api/v1' } });
    const page = await app.firstWindow({ timeout: 30000 });
    await page.locator('#email').waitFor({ timeout: 30000 });
    assert.equal(new URL(page.url()).hostname, '127.0.0.1');
    assert.match(await page.title(), /ZMZAI Code/);
    assert.equal(await page.locator('#password').isVisible(), true);
    assert.equal(await app.evaluate(({ app }) => app.isPackaged && app.getVersion()), version);
    assert.ok(await app.evaluate(({ nativeImage }, path) =>
      !nativeImage.createFromPath(path).isEmpty(), join(bundle, 'resources', 'icon.ico')),
    'Electron 无法加载 Windows 窗口图标');
    assert.ok(await app.evaluate(({Menu}) => {
      const menu = Menu.getApplicationMenu();
      return menu.getMenuItemById('check-updates')?.label === '检查更新' &&
        !menu.getMenuItemById('automatic-update') && !menu.getMenuItemById('install-update');
    }));
    if (smokeErrors.length) throw Error(`安装包运行验证失败：${smokeErrors.join(', ')}`);
    console.log('Windows x64', installed ? 'EXE 安装版' : 'ZIP 便携版', '更新目录、验签公钥、菜单和登录页验证通过', version);
  } finally {
    try { if (app) await app.close(); }
    finally { rmSync(home, { recursive: true, force: true, maxRetries: 5 }); }
  }
}
verify().catch(error => { console.error(error.message); process.exitCode = 1; });
