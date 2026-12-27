// 无参数检查隔离的桌面登录页和工作台启动。需要真实模型时，显式传 --live，并从 stdin 输入一行 JSON。
const assert = require('node:assert/strict');
const { _electron } = require('playwright');
const { createInterface } = require('node:readline');
const { mkdtemp, mkdir, readFile, realpath, rm } = require('node:fs/promises');
const { basename, join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');

async function runLive(page, electronApp) {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let input;
  try {
    const { value } = await rl[Symbol.asyncIterator]().next();
    input = JSON.parse(value);
  } finally { rl.close(); }
  await page.locator('#email').fill(input.email);
  await page.locator('#password').fill(input.password);
  input = null;
  await page.locator('#submit').click();
  const continueButton = page.getByRole('button', { name: '继续', exact: true }).first();
  const editor = page.locator('[data-composer-input="true"]').last();
  await continueButton.or(editor).first().waitFor({ timeout: 60000 });
  if (await continueButton.isVisible()) {
    assert.doesNotMatch(await page.locator('body').innerText(), /DeepSeek Harness|\bDSH\b/i);
    await continueButton.click();
  }
  await editor.waitFor({ timeout: 30000 });
  const brand = await page.locator('[class*="_brandName"]').first().evaluate(el =>
    [el.innerText, getComputedStyle(el, '::after').content].join(' '));
  assert.match(brand, /ZMZAI Code/);
  await editor.fill('计算 2+2，只回复计算结果。');
  await editor.press('End');
  await editor.press('Space');
  await page.getByRole('button', { name: '发送消息' }).first().click();
  await page.getByText('4', { exact: true }).first().waitFor({ timeout: 90000 });
  await electronApp.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('logout').click());
  await page.getByRole('button', { name: '确认退出', exact: true }).click();
  await page.locator('#use-email').waitFor({ timeout: 60000 });
  console.log('已验证工作台、真实模型和菜单退出登录');
}

async function smoke() {
  const live = process.argv.includes('--live');
  const preview = process.argv.includes('--ui-preview') ? require('./ui-preview.cjs') : null;
  const product = preview?.productName ?? 'ZMZAI Code';
  const output = preview?.directories.output ?? 'dist';
  const executablePath = resolve(process.env.PACKAGED_EXEC || join(output, 'mac-arm64', product + '.app', 'Contents/MacOS', product));
  const bundle = resolve(executablePath, '../../..');
  assert.equal(basename(bundle), product + '.app');
  const metadata = (app, key) => execFileSync('/usr/bin/plutil',
    ['-extract', key, 'raw', join(app, 'Contents/Info.plist')], { encoding:'utf8' }).trim();
  for (const key of ['CFBundleExecutable', 'CFBundleName', 'CFBundleDisplayName']) {
    assert.equal(metadata(bundle, key), product);
  }
  for (const suffix of ['', ' (GPU)', ' (Plugin)', ' (Renderer)']) {
    const name = product + ' Helper' + suffix;
    const app = join(bundle, 'Contents/Frameworks', name + '.app');
    assert.equal(metadata(app, 'CFBundleExecutable'), name);
    assert.equal(metadata(app, 'CFBundleDisplayName'), name);
  }
  const resources = join(bundle, 'Contents/Resources/app');
  const read = name => readFile(join(resources, name), 'utf8');
  // 旧包会无条件覆盖 userData 并读取钥匙串，在启动任何子进程之前拒绝。
  assert.ok((await read('desktop.mjs')).includes('ZMZAI_DESKTOP_HOME'), '此安装包尚不支持隔离桌面数据');
  assert.ok((await read('muzhi-start.mjs')).includes('ZMZAI_SESSION_EPHEMERAL'), '此安装包尚不支持临时登录');
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { timeout: 120000 });
  const version = JSON.parse(await read('package.json')).version;
  if (preview) {
    assert.equal(metadata(bundle, 'CFBundleIdentifier'), preview.appId);
    assert.equal(version, preview.extraMetadata.version);
    assert.match(version, /^\d+\.\d+\.\d+-ui\.\d+$/);
    const settings = await read('node_modules/@deepseek-ai/dsh-client-ui-settings-general/lib/client.js');
    assert.ok(settings.includes('t(`general.currentVersion`,{version:`' + version + '`})'));
  }
  const home = await realpath(await mkdtemp(join(tmpdir(), 'zmzai-desktop-')));
  let desktop = join(home, 'desktop');
  let electronApp;
  try {
    execFileSync(executablePath, [join(__dirname, 'packaged-harness.mjs'), resources], {
      cwd: home, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', timeout: 60000,
    });
    if (!preview) await mkdir(desktop, { mode: 0o700 });
    electronApp = await _electron.launch({
      executablePath,
      args: preview ? ['--use-mock-keychain'] : ['--use-mock-keychain', '--user-data-dir=' + desktop],
      cwd: home, timeout: 60000,
      env: {
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: home, CFFIXED_USER_HOME: home,
        TMPDIR: home, LANG: 'zh_CN.UTF-8',
        // Preview defaults must provide isolation without the test forcing them.
        ...(!preview && { ZMZAI_DSH_HOME: join(home, 'workspace'), ZMZAI_DESKTOP_HOME: desktop, ZMZAI_SESSION_EPHEMERAL: '1' }),
        ZMZAI_KEYCHAIN_NAMESPACE: 'cloud.zmzai.test.' + randomUUID(),
        ...(live ? { RELAY_MODEL: process.env.RELAY_MODEL || 'glm-5.3-flash' }
          : { BLOG_URL: 'https://127.0.0.1:1', MUZHI_URL: 'https://127.0.0.1:1', RELAY_URL: 'https://127.0.0.1:1/api/v1' }),
      },
    });
    const page = await electronApp.firstWindow({ timeout: 30000 });
    if (live) {
      await page.locator('#use-email').click();
      await page.locator('#back').click();
      await page.locator('#use-email').click();
    }
    await page.locator('#email').waitFor({ timeout: 30000 });
    if (preview) {
      // macOS can expose /private/var as /var through Electron's path API.
      const appHome = await electronApp.evaluate(({ app }) => app.getPath('home'));
      assert.equal(await realpath(appHome), home);
      const profile = join(appHome, 'Library', 'Application Support', 'zmzai-code-ui-preview');
      desktop = join(profile, 'desktop');
      const defaults = await electronApp.evaluate(({ app }) => ({
        name: app.getName(), ephemeral: process.env.ZMZAI_SESSION_EPHEMERAL,
        sessions: process.env.ZMZAI_DSH_HOME, workspace: process.env.ZMZAI_WORKSPACE,
      }));
      assert.deepEqual(defaults, {
        name: product, ephemeral: '1', sessions: join(profile, 'sessions'),
        workspace: join(appHome, product, 'default-workspace'),
      });
    }
    const firstPageIsLogin = await electronApp.evaluate(({ BrowserWindow }) => {
      const [main] = BrowserWindow.getAllWindows();
      const pages = main.webContents.navigationHistory.getAllEntries().filter(entry => entry.url !== 'about:blank');
      return pages.length === 1 && pages[0].url === main.webContents.getURL();
    });
    assert.ok(firstPageIsLogin, '启动时应直接进入登录页，不经过临时页面');
    const restored = await electronApp.evaluate(({ app, BrowserWindow }) => {
      const [main] = BrowserWindow.getAllWindows();
      const url = main.webContents.getURL();
      main.close();
      if (main.isDestroyed() || main.isVisible()) return false;
      app.emit('activate');
      return main.isVisible() && main.webContents.getURL() === url;
    });
    assert.ok(restored, '关闭按钮应隐藏工作台，点击 Dock 应恢复同一窗口');
    const details = await electronApp.evaluate(({ app, Menu, BrowserWindow }) => ({
      version: app.getVersion(), packaged: app.isPackaged, profile: app.getPath('userData'),
      ready: BrowserWindow.getAllWindows().some(win => win.isVisible() && !win.webContents.isCrashed()),
      menu: ['account', 'check-updates', 'automatic-update', 'install-update', 'rollback'].map(id => Menu.getApplicationMenu().getMenuItemById(id)?.label),
    }));
    assert.deepEqual(details, { version, packaged: true, profile: desktop, ready: true, menu: ['账户与用量', '检查更新', '自动更新', '重启并更新', '回滚上一版本'] });
    assert.equal(new URL(page.url()).hostname, '127.0.0.1');
    assert.match(await page.title(), /ZMZAI Code/);
    const body = await page.locator('body').innerText();
    assert.match(body, /使用 (?:ZMZAI|Muzhi) 账号登录/);
    assert.doesNotMatch(body, /DeepSeek Harness|\bDSH\b|Lectern/i);
    assert.equal(await page.locator('#password[type="password"]').isVisible(), true);
    assert.equal(await page.locator('#submit').isEnabled(), true);
    assert.equal(await page.locator('form').evaluate(form => form.checkValidity()), false);
    if (process.env.SMOKE_SCREENSHOT) await page.screenshot({ path: resolve(process.env.SMOKE_SCREENSHOT) });
    console.log('已验证 ZMZAI Code ' + version + ' 的签名完整性、桌面窗口、中文登录页和更新菜单');
    if (live) await runLive(page, electronApp);
    else {
      // 认证服务指向不可用的本地端口，确认失败后仍能重试，完全不使用真实账户。
      await page.locator('#email').fill('offline@example.invalid');
      await page.locator('#password').fill('fixture');
      await page.locator('#submit').click();
      await page.locator('[role="alert"]').filter({ hasText: /[\u4e00-\u9fff]/ }).waitFor({ timeout: 20000 });
      assert.equal(await page.locator('#submit').isEnabled(), true);
      console.log('已验证离线登录失败后的重试入口');
    }
  } finally {
    try {
      if (electronApp) {
        const child = electronApp.process();
        const timer = setTimeout(() => { if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL'); }, 15000);
        try { await electronApp.close(); } finally { clearTimeout(timer); }
        assert.equal(child.exitCode, 0, '应用未正常退出');
      }
    } finally { await rm(home, { recursive: true, force: true, maxRetries: 3 }); }
  }
}

smoke().catch(error => {
  // 不将 live 模式的登录信息或带令牌的 URL 写进日志。
  console.error(process.argv.includes('--live') ? '真实任务验收未通过' : error.message);
  process.exitCode = 1;
});
