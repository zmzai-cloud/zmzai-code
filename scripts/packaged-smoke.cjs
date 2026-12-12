const { _electron } = require('playwright');
const { createInterface } = require('node:readline');
const { mkdtemp, rm } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
(async () => {
  const input = JSON.parse(await new Promise(r => rl.once('line', r))); rl.close();
  const dir = await mkdtemp(join(tmpdir(), 'lectern-packaged-smoke-'));
  const namespace = 'cloud.zmzai.dsh.test.' + randomBytes(12).toString('hex');
  let electronApp;
  try {
    const executablePath = process.env.PACKAGED_EXEC || resolve('dist/mac-arm64/Lectern.app/Contents/MacOS/Lectern');
    electronApp = await _electron.launch({ executablePath, args: [], cwd: process.cwd(), env: { ...process.env, ZMZAI_DSH_HOME: dir, ZMZAI_KEYCHAIN_NAMESPACE: namespace, RELAY_MODEL: 'glm-5.3-flash' }, timeout: 60000 });
    const page = await electronApp.firstWindow();
    await page.locator('#email').waitFor({ timeout: 60000 });
    if (!(await page.getByRole('heading', { name: '用户登录' }).count())) throw Error('登录页文案错误');
    await page.locator('#email').fill(input.email); await page.locator('#password').fill(input.password); input.password = '';
    await page.locator('#submit').click();
    await page.getByText('让想法落地', { exact: true }).waitFor({ timeout: 30000 }).catch(async error => { console.log('登录后状态：', (await page.locator('body').innerText()).slice(-700)); throw error; });
    const continueButton = page.getByRole('button', { name: '继续', exact: true }); if (await continueButton.count()) { const notice = await page.locator('body').innerText(); if (/DeepSeek Harness|\bDSH\b/.test(notice)) throw Error('首次提示仍含上游产品名称'); await continueButton.first().click(); }
    await page.waitForTimeout(1200);
    const brand = await page.locator('[class*="_brandName"]').first().evaluate(el => getComputedStyle(el, '::after').content);
    if (!brand.includes('ZMZAI Code')) throw Error('ZMZAI Code 样式未生效');
    const editor = page.locator('[data-composer-input="true"]').last();
    await editor.click(); await editor.fill('计算 2+2，只回复计算结果。'); await editor.press('End'); await editor.press('Space');
    await page.getByRole('button', { name: '发送消息' }).first().click();
    await page.getByText('4', { exact: true }).first().waitFor({ timeout: 90000 });
    await electronApp.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('logout').click());
    await page.locator('#email').waitFor({ timeout: 60000 });
    console.log('通过：中文登录、ZMZAI Code 样式、真实模型、菜单退出。');
  } finally {
    await electronApp?.close(); await rm(dir, { recursive: true, force: true });
    const cleanup = spawnSync(process.execPath, ['muzhi-start.mjs', '--logout'], { cwd: process.cwd(), env: { ...process.env, ZMZAI_KEYCHAIN_NAMESPACE: namespace }, stdio: 'ignore', timeout: 30000 });
    if (cleanup.status !== 0) { console.error('隔离测试会话的退出未确认'); process.exitCode = 1; }
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
