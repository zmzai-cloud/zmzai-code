import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, realpath, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { startDsh, terminateChild } from './muzhi-start.mjs';
import { createBlogGateway } from './blog-gateway.mjs';
import { relayRefreshPath } from './relay-model-refresh.mjs';
import { chromium } from 'playwright';
import pkg from './package.json' with { type: 'json' };
import branding from './scripts/rebrand-client.cjs';

// 工作台冒烟走的是真实启动路径，桥接插件会跟着启用。把它指向一个没人监听的回环地址：
// 测试既不去解析、连接生产域名，子进程也不会因为连不上而变慢。
process.env.ZMZAI_GO_SERVER='http://127.0.0.1:9';

test('轻量续接只在同一工作区的新会话预填草稿，原会话保留', {skip: !process.env.WEB_SMOKE, timeout: 60000}, async t => {
  const homeDir = await realpath(await mkdtemp(join(tmpdir(), 'zmzai-handoff-')));
  // Close the session and stop its writer before removing the temporary history.
  let app, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      await terminateChild(app?.child);
      await rm(homeDir, { recursive:true, force:true, maxRetries:3 });
    }
  });
  app = await startDsh({models:[{model:'fixture'}]}, {url:'http://127.0.0.1:1',capability:'fixture'},
    {homeDir, workspace:join(homeDir,'project')});
  browser = await chromium.launch({channel:'chrome'});
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  // Test the current build patch without rewriting installed dependencies.
  await page.route(/\/plugins\/\?/, async route => {
    const response = await route.fetch();
    const body = await response.text();
    if (!body.includes('registerSessionMenus(ctx,actions)')) return route.fulfill({response});
    return route.fulfill({response, body:branding.customizeWorkbench('dsh-client-ui-workspace',body)});
  });
  await page.goto(app.url);
  await page.getByRole('button',{name:'继续',exact:true}).first().click();
  await page.getByText('fixture',{exact:true}).first().waitFor();
  const editor = page.locator('[data-composer-input]').last();
  const selected = page.locator('[data-row-key^="session:"][aria-selected="true"]');
  await selected.waitFor();
  await page.locator('[data-zmzai-starters] button').first().waitFor();
  // 元素出现不等于能输入：慢机器上编辑器要晚一点才设上 contenteditable
  await page.waitForFunction(()=>{const all=document.querySelectorAll('[data-composer-input]');return all[all.length-1]?.isContentEditable===true;},null,{timeout:20000});
  await editor.click();
  await page.keyboard.insertText('检查续接，不要部署');
  await editor.filter({hasText:'检查续接，不要部署'}).waitFor();
  await editor.press('Enter');
  const message = page.locator('[data-chat-flow-kind="user"]').first();
  await message.waitFor();
  const source = await selected.getAttribute('data-row-key');
  await selected.click({button:'right'});
  await page.getByText('轻量续接',{exact:true}).click();
  await editor.filter({hasText:'目标：检查续接，不要部署'}).waitFor();
  assert.ok((await editor.innerText()).includes(source.slice('session:'.length)));
  assert.equal(await message.count(),0);
  const destination = await selected.getAttribute('data-row-key');
  assert.notEqual(destination,source);
  const state = JSON.parse(await readFile(join(homeDir,'storages','workspace.json'),'utf8'));
  const workspace = state.tables.workspaces[state.global.defaultWorkspaceId];
  for (const key of [source,destination]) assert.ok(workspace.sessionIds.includes(key.slice('session:'.length)));
  await editor.fill('编辑交接草稿');
  await editor.filter({hasText:'编辑交接草稿'}).waitFor();
  await page.locator(`[data-row-key="${source}"]`).click();
  await message.filter({hasText:'检查续接，不要部署'}).waitFor();
});

test('隔离工作台首次使用新目录，升级保留旧目录和会话，用户指定的目录不变', {skip: !process.env.WEB_SMOKE}, async t => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'zmzai-default-')));
  t.after(() => rm(base, {recursive: true, force: true}));
  const browser = await chromium.launch({channel: 'chrome'});
  t.after(() => browser.close());
  const homeDir = join(base, 'app'), workspace = join(base,'projects','default-workspace');
  const file = join(homeDir,'storages','workspace.json');
  const read = async () => JSON.parse(await readFile(file,'utf8'));
  async function run(checkStarters = false) {
    const page = await browser.newPage();
    const app = await startDsh({models:[{model:'example'}]}, {url:'http://127.0.0.1:1',capability:'test'}, {homeDir, workspace});
    try {
      if (checkStarters) await page.addInitScript(() => {
        window.zmzaiSettings = {
          subscribe: fn => { window.settingsListener = fn; return () => {}; },
          send: (action, value) => {
            window.settingsAction = action;
            if (action === 'taskAlerts') window.settingsListener(action, { supported: true, failed: value?.kind === 'failed' && value.enabled });
            if (action === 'account') window.settingsListener('account', { name: '测试账号', email: 'demo@example.test', balance: '12.00', requests: 2 });
            if (action === 'load') window.settingsListener('update', { current: '1.1.6', windows: false, auto: true });
            if (action === 'diagnostics') window.settingsListener('diagnostics', { report: '测试诊断报告' });
          },
        };
      });
      await page.goto(app.url);
      const next=page.getByRole('button',{name:'继续',exact:true});
      await Promise.race([next.waitFor(),page.locator('[data-composer-input]').last().waitFor()]);
      if (checkStarters) {
        const notice = page.getByRole('dialog', { name: '欢迎使用 ZMZAI Code' });
        await notice.waitFor({ timeout: 10000 });
        assert.deepEqual(await notice.locator('li strong').allTextContents(), ['打开项目', '描述任务', '确认权限']);
        assert.deepEqual(await notice.locator('kbd').allTextContents(), ['@', '/']);
        assert.match(await notice.innerText(), /只读/);
        assert.equal(await page.locator('#root').evaluate(root => root.inert), true);
        await page.keyboard.press('Escape');
        await notice.getByRole('button', {name:'继续', exact:true}).press('Enter');
      }
      await page.locator('[data-composer-input]').last().waitFor();
      if (checkStarters) {
        const editor = page.locator('[data-composer-input]').last();
        const buttons = page.locator('[data-zmzai-starters] button');
        const drafts = ['请只读检查当前项目', '请审查当前未提交的改动', '请确定本项目适用的测试命令', '请先复现一条失败测试'];
        // The starter is already visible beneath the closing onboarding dialog.
        // Its focus trap still owns the arrow keys until Continue unmounts.
        await next.waitFor({ state: 'detached', timeout: 5000 });
        assert.equal(await page.locator('#root').evaluate(root => root.inert), false);
        await buttons.first().waitFor({ state: 'visible' });
        await buttons.first().press('ArrowUp');
        assert.ok(await buttons.last().evaluate(el => el === document.activeElement));
        await page.keyboard.press('ArrowDown');
        assert.ok(await buttons.first().evaluate(el => el === document.activeElement));
        for (const [i,expected] of drafts.entries()) {
          if (i === 0) await page.keyboard.press('Enter');
          else await buttons.nth(i).click({timeout:5000});
          await editor.filter({hasText:expected}).waitFor({timeout:3000});
          assert.equal(await buttons.first().isVisible(),false);
          assert.equal(await page.locator('[data-chat-turn]').count(),0);
          await editor.press('ControlOrMeta+a');
          await editor.press('Backspace');
          await buttons.first().waitFor({timeout:3000});
        }
        const menu = page.getByRole('button', {name:'工作台菜单'});
        await menu.evaluate(el => { el.dataset.accountName = '测试账号'; el.dataset.initial = '测'; });
        const settings = page.getByRole('dialog', {name:'设置'});
        const openItem = async (label, section) => {
          await menu.click();
          await page.getByRole('menuitem', {name:label}).click({timeout:5000});
          await settings.getByRole('heading', {name:section,exact:true}).waitFor({timeout:5000});
          assert.equal(await settings.getByRole('button', {name:section,exact:true}).getAttribute('aria-current'), 'true');
        };
        await menu.click();
        const popup = page.getByRole('menu').filter({hasText:'测试账号'});
        await popup.waitFor({timeout:5000});
        assert.deepEqual(await popup.getByRole('menuitem').allTextContents().then(items => items.map(s => s.startsWith('设置') ? '设置' : s)), ['账户与用量','ZMZAI Go','任务通知','请求诊断','版本更新','设置','帮助与反馈','退出登录']);
        await page.keyboard.press('Escape');
        await page.setViewportSize({width:820,height:600});
        await menu.evaluate(el => { el.dataset.accountName = '测试账号 · 一个很长的昵称和很长的名称'; document.body.setAttribute('data-ds-dark-theme',''); });
        await menu.click();
        await popup.waitFor({timeout:5000});
        assert.equal(await popup.evaluate(el => el.scrollWidth <= el.clientWidth), true);
        await popup.getByRole('menuitem',{name:'设置'}).click();
        await settings.getByText('当前版本：' + pkg.version, {exact:true}).waitFor({timeout:5000});
        await page.keyboard.press('Escape');
        await page.evaluate(() => document.body.removeAttribute('data-ds-dark-theme'));
        await page.setViewportSize({width:1280,height:720});
        await openItem('账户与用量','账户与用量');
        await settings.getByText('¥12.00',{exact:true}).waitFor({timeout:5000});
        const settingsSearch = settings.getByRole('searchbox',{name:'搜索设置'});
        await settingsSearch.fill('没有这个功能');
        await settings.getByRole('status').filter({hasText:'没有匹配的设置'}).waitFor({timeout:3000});
        assert.equal(await settings.getByText('¥12.00',{exact:true}).isVisible(), true);
        await settingsSearch.fill('权限');
        await settingsSearch.press('ArrowDown');
        assert.equal(await page.evaluate(() => document.activeElement.dataset.zmSection), 'general');
        await page.keyboard.press('Enter');
        assert.equal(await settingsSearch.inputValue(), '');
        await settingsSearch.fill('配对');
        await settingsSearch.press('Enter');
        await settings.getByRole('heading',{name:'ZMZAI Go',exact:true}).waitFor({timeout:3000});
        assert.equal(await settingsSearch.inputValue(), '');
        await page.keyboard.press('Escape');
        await openItem('任务通知','任务通知');
        const failedAlert = settings.getByRole('switch', {name:'测试失败'});
        assert.equal(await failedAlert.getAttribute('aria-checked'), 'false');
        await failedAlert.click();
        await settings.getByRole('switch', {name:'测试失败', checked:true}).waitFor({timeout:3000});
        assert.equal(await settings.getByRole('switch', {checked:false}).count(), 2);
        await page.keyboard.press('Escape');
        await openItem('请求诊断','请求诊断');
        await settings.getByText('测试诊断报告').waitFor({timeout:5000});
        await page.keyboard.press('Escape');
        await openItem('帮助与反馈','帮助与反馈');
        await settings.getByRole('button',{name:'查看指南'}).click();
        assert.equal(await page.evaluate(() => window.settingsAction), 'guide');
        await page.keyboard.press('Escape');
        await openItem('ZMZAI Go','ZMZAI Go');
        assert.equal(await page.evaluate(() => window.settingsAction), 'pair');
        await page.evaluate(() => window.settingsListener('go', { image: 'data:image/png;base64,AA==', code: '12345678', expiresAt: Date.now() + 30000 }));
        await settings.getByRole('img', {name:'ZMZAI Go 手机配对二维码'}).waitFor();
        await settings.getByText('1234 5678', {exact:true}).waitFor();
        await page.evaluate(() => window.settingsListener('go', { expiresAt: Date.now() - 1 }));
        await settings.getByText('配对码已过期，请重新生成。').waitFor({timeout:3000});
        assert.equal(await settings.getByRole('img', {name:'ZMZAI Go 手机配对二维码'}).count(),0);
        await settings.getByRole('button',{name:'重新生成'}).click();
        await page.keyboard.press('Escape');
        await settings.waitFor({state:'hidden', timeout:3000});
        await openItem('版本更新','版本更新');
        await settings.getByRole('switch', {name:'自动更新'}).waitFor({timeout:5000});
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('zmzai-open-settings',{detail:'rollback'})));
        await settings.getByText('回滚后将退出并暂停自动更新，请先保存工作。').waitFor({timeout:3000});
        await settings.getByRole('alert').getByText(/RC7 及更早版本无法读取升级后的工作区.*取消回滚.*快照还原到独立目录/).waitFor({timeout:3000});
        await settings.getByRole('button', {name:'取消', exact:true}).click();
        await settings.getByRole('button', {name:'检查更新'}).click();
        assert.equal(await page.evaluate(() => window.settingsAction), 'checkUpdates');
        await page.evaluate(() => window.settingsListener('update', { current: '1.1.6', windows: true, available: true, message: '发现新版本' }));
        await settings.getByRole('button', {name:'下载并重启'}).waitFor();
        assert.equal(await settings.locator('[data-zmzai-settings]').getByRole('switch').count(), 0, 'Windows 不显示 macOS 自动更新开关');
        await settings.getByRole('button', {name:'下载并重启'}).click();
        await settings.getByText('确认后下载更新并重启，请先保存工作。').waitFor();
        await settings.getByRole('button', {name:'取消', exact:true}).click();
        await page.keyboard.press('Escape');
        await openItem('退出登录','账户与用量');
        assert.equal(await page.evaluate(() => window.settingsAction), 'account');
        await settings.getByText('退出后将清除本机登录状态，保留项目和会话。').waitFor();
        await settings.getByRole('button', {name:'取消', exact:true}).click();
        await settings.getByRole('button', {name:'模型', exact:true}).click();
        const rows = settings.getByRole('listitem');
        await rows.getByText('ZMZAI Relay', {exact:true}).waitFor({timeout:5000});
        assert.equal(await rows.count(), 1);
        assert.equal(await rows.getByText('内置', {exact:true}).isVisible(), true);
        assert.equal(await rows.getByRole('button').count(), 0);
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('zmzai-open-settings',{detail:'go'})));
        await settings.getByRole('heading',{name:'ZMZAI Go'}).waitFor({timeout:5000});
        await settings.getByRole('button', {name:'模型', exact:true}).click();
        await settings.getByRole('button', {name:'添加模型提供商'}).click();
        await settings.getByText('自定义模型 API', {exact:true}).click();
        await settings.getByRole('textbox', {name:'Provider ID'}).waitFor({timeout:5000});
        await settings.getByRole('button', {name:'关闭', exact:true}).click();
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('zmzai-open-settings',{detail:'go'})));
        await settings.getByRole('heading',{name:'ZMZAI Go'}).waitFor({timeout:5000});
        await settings.getByRole('button', {name:'关闭', exact:true}).click();
        await editor.fill('检查快捷卡片');
        await editor.press('Enter');
        await page.locator('[data-chat-flow-kind="user"]').first().waitFor({timeout:5000});
        await page.locator('[data-zmzai-starters]').waitFor({state:'detached', timeout:2000});
        await page.getByRole('button', {name:'新建会话', exact:true}).first().click();
        await buttons.first().waitFor({timeout:5000});
        assert.equal(await buttons.count(), drafts.length);
      }
      for (let i=0;i<50;i++) {
        if ((await read().catch(()=>null))?.global?.defaultWorkspaceId) break;
        await page.waitForTimeout(100);
      }
    } finally { await page.close(); await terminateChild(app.child); }
    return read();
  }
  const first=await run(true);
  const id=first.global.defaultWorkspaceId, old=first.tables.workspaces[id];
  const directories = (state, key = id) => state.tables.environments[state.tables.workspaces[key].defaultEnvironmentId].resources;
  const main = (state, key) => directories(state, key)[0].path;
  assert.equal(main(first), workspace);
  const custom=join(base,'custom'); await mkdir(custom);
  directories(first)[0].path = custom;
  directories(first).push({ kind: 'dir', path: workspace });
  await writeFile(file, JSON.stringify(first));
  assert.deepEqual(directories(await run()), directories(first));
  const legacy = join(process.env.HOME, 'Documents','deepseek-harness','default-workspace');
  directories(first)[0].path = legacy;
  await writeFile(file,JSON.stringify(first));
  const upgraded=await run();
  assert.deepEqual(directories(upgraded), directories(first));
  assert.deepEqual(upgraded.tables.workspaces[id].sessionIds,old.sessionIds);
  assert.equal(main(upgraded, upgraded.global.defaultWorkspaceId),workspace);
  assert.equal((await run()).global.workspaceIds.length,2);
});

test('同一台设备按账号保存自定义模型与密钥，重启和切换账号后可恢复', {skip: !process.env.WEB_SMOKE, timeout: 180000}, async t => {
  const {accountSettings} = await import('./model-settings.mjs');
  const homeDir = await realpath(await mkdtemp(join(tmpdir(), 'code-provider-')));
  t.after(() => rm(homeDir, {recursive:true, force:true}));
  const browser = await chromium.launch({channel:'chrome'});
  t.after(() => browser.close());

  let firstOpen = true;
  async function settingsPage(account, check) {
    const settings = await accountSettings(homeDir, 'https://auth.example.test', account);
    const app = await startDsh({models:[{model:'test'}]}, {url:'http://127.0.0.1:1', capability:'fixture'},
      {homeDir, settings, workspace:join(homeDir,'project')});
    const page = await browser.newPage();
    page.setDefaultTimeout(20000);
    try {
      await page.goto(app.url);
      if (firstOpen) {
        await page.getByRole('button',{name:'继续',exact:true}).first().click();
        firstOpen = false;
      }
      await page.locator('[data-row-key^="session:"][aria-selected="true"]').waitFor();
      await page.getByText('test',{exact:true}).first().waitFor();
      await page.getByRole('button',{name:'工作台菜单'}).click();
      await page.getByText('设置',{exact:true}).click();
      const dialog = page.getByRole('dialog',{name:'设置'});
      await dialog.getByRole('button',{name:'模型',exact:true}).click();
      await dialog.getByText('ZMZAI Relay',{exact:true}).waitFor();
      await check(dialog, settings);
    } finally {
      await page.close();
      await terminateChild(app.child);
    }
  }
  const channel = '本地测试渠道';
  const saved = dialog => dialog.getByRole('listitem').filter({hasText:channel})
    .getByRole('img',{name:'API 密钥已配置'}).waitFor();
  await settingsPage('A', async dialog => {
    const input = (name,value) => dialog.getByRole('textbox',{name,exact:true}).fill(value);
    await dialog.getByRole('button',{name:'添加模型提供商'}).click();
    await dialog.getByText('自定义模型 API',{exact:true}).click();
    await input('Provider ID','team-test');
    await input('显示名称',channel);
    await input('API 地址','https://example.invalid/v1');
    await input('API 密钥','sk-fixture-only');
    await dialog.getByRole('button',{name:'添加模型',exact:true}).click();
    await input('模型 ID 1','local-model');
    await dialog.getByRole('button',{name:'创建提供商'}).click();
    await saved(dialog);
  });
  await settingsPage('A',saved);
  await settingsPage('B',async (dialog,settings) => {
    assert.equal(await dialog.getByRole('listitem').count(),1);
    const credentials = await readFile(settings.credentials,'utf8').catch(error=>{
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
    assert.ok(!credentials.includes('sk-fixture-only'));
  });
  await settingsPage('A',async dialog => {
    await saved(dialog);
    await dialog.getByRole('button',{name:/编辑 本地测试渠道/}).click();
    await dialog.getByText('local-model',{exact:true}).waitFor();
  });
});

test('刷新模型列表在当前工作台替换 Relay 模型并保留草稿和自定义渠道', { skip: !process.env.WEB_SMOKE, timeout: 90000 }, async t => {
  const homeDir = await realpath(await mkdtemp(join(tmpdir(), 'zmzai-model-refresh-')));
  // The native picker shows search for more than four choices. Refreshing to
  // a shorter list must also clear the previous search and preserve the draft.
  const initial = { models: ['retired-relay', 'retained-relay', 'small', 'medium', 'large'].map(model => ({ model })) };
  let catalog = initial;
  let fail = false;
  let modelReads = 0;
  const upstream = createServer((req, res) => {
    if (req.url === '/api/login') {
      res.setHeader('set-cookie', 'muzhi_session=refresh-fixture; Path=/');
      res.end('{"ok":true}');
      return;
    }
    if (req.url !== '/v1/models' || req.headers.cookie !== 'muzhi_session=refresh-fixture' || req.headers.authorization) {
      res.writeHead(401).end();
      return;
    }
    modelReads++;
    res.writeHead(fail ? 503 : 200, { 'content-type': 'application/json' })
      .end(JSON.stringify(fail ? { error: 'fixture unavailable' } : catalog));
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${upstream.address().port}`;
  let gateway, app, browser;
  t.after(async () => {
    await browser?.close();
    if (app) await terminateChild(app.child);
    await gateway?.close();
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
    await rm(homeDir, { recursive: true, force: true });
  });
  gateway = await createBlogGateway({ blogUrl: origin, relayUrl: origin + '/v1', allowLoopbackHttp: true });
  await gateway.login('fixture@example.test', 'fixture-password');
  assert.equal((await fetch(gateway.url + '/relay/models')).status, 401);
  app = await startDsh(await gateway.models(), gateway, {
    homeDir,
    workspace: join(homeDir, 'project'),
    custom: { providers: JSON.stringify([{ name: 'fixture-custom', baseURL: 'https://example.invalid/v1', models: [{ id: 'local-only' }] }]) },
  });
  const appOrigin = new URL(app.url).origin;
  const unauthenticated = await fetch(appOrigin + relayRefreshPath, { method: 'POST' });
  assert.equal(unauthenticated.status, 401);

  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage();
  page.setDefaultTimeout(14000);
  await page.goto(app.url);
  await page.getByRole('button', { name: '继续', exact: true }).first().click();
  const session = page.locator('[data-row-key^="session:"][aria-selected="true"]');
  await session.waitFor();
  const sessionKey = await session.getAttribute('data-row-key');
  const draft = page.locator('[data-composer-input]').last();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-composer-input]')].at(-1)?.isContentEditable);
  await draft.click();
  await page.keyboard.insertText('刷新时保留我的草稿');
  await draft.filter({ hasText: '刷新时保留我的草稿' }).waitFor();
  await page.getByRole('button', { name: /选择模型.*retired-relay/ }).last().click();
  const menu = page.locator('[data-model-menu]');
  const refresh = menu.getByRole('menuitem', { name: '刷新模型列表' });

  const modelRow = menu.getByRole('menuitem', { name: /^模型/ });
  await modelRow.click();
  await menu.getByRole('searchbox').fill('retained');
  await menu.getByRole('menuitemradio', { name: 'retained-relay' }).waitFor();
  assert.equal(await menu.getByRole('menuitemradio', { name: 'retired-relay' }).count(), 0);
  await menu.getByRole('button', { name: '返回模型设置' }).click();
  assert.ok(await modelRow.evaluate(el => el === document.activeElement));
  assert.equal(await draft.innerText(), '刷新时保留我的草稿');

  fail = true;
  await refresh.click();
  await menu.getByRole('alert').getByText('Relay 模型列表读取失败，请稍后重试。').waitFor();
  assert.equal(modelReads, 2);
  assert.equal(await draft.innerText(), '刷新时保留我的草稿', '刷新失败后保留草稿');
  assert.ok(await menu.getByText('retired-relay', { exact: true }).isVisible());

  fail = false;
  catalog = { models: [
    { model: 'updated-relay', maxInputTokens: 1000000, maxOutputTokens: 64000, allowedReasoningEfforts: ['low', 'high'] },
    { model: 'retained-relay' },
  ] };
  await refresh.click();
  await menu.getByRole('status').getByText('已刷新 2 个 Relay 模型').waitFor();
  assert.equal(modelReads, 3);
  assert.equal(await draft.innerText(), '刷新时保留我的草稿', '刷新成功后保留草稿');
  if (await modelRow.count()) await modelRow.click();
  const latest = menu.getByRole('menuitemradio', { name: 'updated-relay' });
  await latest.waitFor();
  assert.equal(await menu.getByRole('menuitemradio', { name: 'retired-relay' }).count(), 0);
  await menu.getByRole('menuitemradio', { name: 'retained-relay' }).waitFor();
  await menu.getByRole('menuitemradio', { name: 'local-only' }).waitFor();
  await latest.click();
  await page.getByRole('button', { name: /选择模型.*updated-relay/ }).last().waitFor();
  assert.equal(await session.getAttribute('data-row-key'), sessionKey);
  assert.equal(await draft.innerText(), '刷新时保留我的草稿');
  assert.equal(app.child.exitCode, null);
});

test('不在项目中工作与同名项目分开，切换保留草稿', {skip: !process.env.WEB_SMOKE, timeout: 60000}, async t => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'zm-outside-')));
  t.after(() => rm(base, {recursive:true, force:true}));
  const homeDir = join(base, 'home');
  const project = join(base, 'project', 'default-workspace');
  const outside = join(base, 'app', 'default-workspace');
  const browser = await chromium.launch({channel:'chrome'});
  t.after(() => browser.close());
  const start = async workspace => {
    const app = await startDsh({models:[{model:'example'}]}, {url:'http://127.0.0.1:1',capability:'test'}, {homeDir, workspace});
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    try {
      await page.goto(app.url);
      const editor = page.locator('[data-composer-input=true]').last();
      const chip = page.locator('[data-content-phase="hero"]').getByRole('button',{name:'选择工作区',exact:true});
      const next = page.getByRole('button',{name:'继续',exact:true}).first();
      await page.addLocatorHandler(next, async () => next.click());
      await page.locator('[data-composer-input=true][contenteditable=true]').last().waitFor();
      const label = '不在项目中工作';
      if (workspace === project) return;
      const projectName = await chip.innerText();
      assert.notEqual(projectName, label);
      await editor.click();
      await page.keyboard.insertText('项目外草稿');
      await editor.filter({hasText:'项目外草稿'}).waitFor();
      const choose = async name => {
        await chip.click();
        await page.getByRole('menu').getByText(name,{exact:true}).click();
        await chip.getByText(name,{exact:true}).waitFor();
        await editor.filter({hasText:'项目外草稿'}).waitFor();
      };
      await choose(label);
      await choose(projectName);
      await choose(label);
      await chip.click();
      const menu = page.getByRole('menu');
      await menu.getByText(label,{exact:true}).waitFor();
      assert.equal(await menu.getByText(projectName,{exact:true}).count(), 1);
      await page.keyboard.press('Escape');
      await choose(projectName);
      const state = JSON.parse(await readFile(join(homeDir,'storages','workspace.json'),'utf8'));
      const id = state.global.defaultWorkspaceId;
      assert.deepEqual(Object.values(state.tables.environments).map(env=>env.resources[0].path).sort(), [outside,project].sort());
      await page.locator(`[data-row-key^="workspace:"][data-row-key*="${id}"]`).click({button:'right'});
      await page.getByText('删除工作区',{exact:true}).click();
      await page.getByRole('dialog').getByRole('button',{name:'删除',exact:true}).click();
      await chip.getByText(label,{exact:true}).waitFor();
      await editor.filter({hasText:'项目外草稿'}).waitFor();
    } finally {
      await page.close();
      await terminateChild(app.child);
    }
  };
  await start(project);
  await start(outside);
});
