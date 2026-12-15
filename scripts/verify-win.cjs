const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { _electron } = require('playwright');

async function verify() {
  const { parseTag } = await import('./release.mjs');
  const { version, winName } = parseTag(process.argv[2]);
  const home = mkdtempSync(join(tmpdir(), 'code-win-'));
  const bundle = join(home, 'ZMZAI Code');
  let app;
  try {
    execFileSync('7z', ['x', resolve('dist', winName), '-o' + bundle, '-y']);
    const executablePath = join(bundle, 'ZMZAI Code.exe');
    const root = join(bundle, 'resources', 'app');
    const pkg = JSON.parse(readFileSync(join(root, 'package.json')));
    assert.equal(pkg.name, 'zmzai-code');
    assert.equal(pkg.version, version);
    assert.equal(pkg.updatePublicKey, process.env.UPDATE_PUBLIC_KEY || undefined);
    for (const path of [executablePath, join(root, 'node_modules/node-pty/prebuilds/win32-x64/conpty.node'),
      join(root, 'node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node')]) {
      const pe = readFileSync(path);
      const start = pe.readUInt32LE(0x3c);
      assert.equal(pe.readUInt32LE(start), 0x4550);
      assert.equal(pe.readUInt16LE(start + 4), 0x8664);
    }
    execFileSync(executablePath, [join(__dirname, 'packaged-harness.mjs'), root], {
      cwd: home, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', timeout: 60000,
    });
    const profile = join(home, 'profile');
    app = await _electron.launch({ executablePath, args: ['--disable-gpu', '--user-data-dir=' + profile],
      cwd: home, timeout: 60000, env: { ...process.env, ZMZAI_DESKTOP_HOME: profile,
        ZMZAI_DSH_HOME: join(home, 'workspace'), BLOG_URL: 'https://127.0.0.1:1', RELAY_URL: 'https://127.0.0.1:1/api/v1' } });
    const page = await app.firstWindow({ timeout: 30000 });
    await page.locator('#email').waitFor({ timeout: 30000 });
    assert.equal(new URL(page.url()).hostname, '127.0.0.1');
    assert.match(await page.title(), /ZMZAI Code/);
    assert.equal(await page.locator('#password').isVisible(), true);
    assert.equal(await app.evaluate(({ app }) => app.isPackaged && app.getVersion()), version);
    console.log('Windows x64 ZIP、验签公钥和登录页验证通过', version);
  } finally {
    try { if (app) await app.close(); }
    finally { rmSync(home, { recursive: true, force: true, maxRetries: 5 }); }
  }
}
verify().catch(error => { console.error(error.message); process.exitCode = 1; });
