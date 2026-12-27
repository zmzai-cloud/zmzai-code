import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDsh } from './muzhi-start.mjs';
import { repairPreset } from './repair-preset.mjs';

test('专注修复沿用项目和计划指令，限制单次读取并选择当前平台的终端', async () => {
  for (const [platform, shell] of [['darwin', 'tool-bash'], ['win32', 'tool-pwsh']]) {
    const { config } = await repairPreset(platform);
    assert.equal(config.id, 'zmzai-repair');
    const plugins = new Map(config.plugins.map(row => [row.id, row]));
    assert.ok(plugins.has('agent-instructions') && plugins.has('compaction') && plugins.has('tool-ask-user'));
    assert.match(plugins.get('planning').config[0].config.section, /exit_plan_mode/);
    assert.equal(plugins.get('tool-fs').config.readLimit, 240);
    assert.equal(plugins.get('tool-fs-search').config.grepMaxMatches, 40);
    assert.deepEqual([...plugins.keys()].filter(id => /^tool-(?:bash|pwsh)$/.test(id)), [shell]);
    assert.ok(!plugins.get(shell).disabled);
    assert.ok(!plugins.has('delegation') && !plugins.has('tool-web') && !plugins.has('tool-schedule'));
    assert.equal(JSON.stringify(config).includes('process.platform'), false);
  }
});

test('DSH 启动配置映射模型并只传入临时令牌', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'blog-start-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const childFile = join(dir, 'fake-dsh.cjs');
  await writeFile(childFile, `const fs=require('fs'); const i=process.argv.indexOf('--port'); fs.writeFileSync(${JSON.stringify(join(dir, 'env.json'))}, JSON.stringify({ key: process.env.ZMZAI_RELAY_API_KEY, home: process.env.DSH_HOME })); console.log('dsh web: http://127.0.0.1:'+process.argv[i+1]+'/?token=fake'); setInterval(()=>{},1000);`);
  const result = await startDsh({ models: [
    { model: 'demo', maxInputTokens: 1000, maxOutputTokens: 500, allowedReasoningEfforts: ['low', 'high'] },
    { model: 'glm-5.3-flash', maxInputTokens: 1000, maxOutputTokens: 500, allowedReasoningEfforts: ['minimal', 'high'], inputModalities: ['text', 'image'] },
  ] }, { url: 'http://127.0.0.1:1234', capability: 'temporary-capability' }, { homeDir: join(dir, 'home'), dshPath: childFile });
  t.after(() => result.child.kill('SIGTERM'));
  const patch = await readFile(join(dir, 'home/cordis.patch.yml'), 'utf8');
  const config = JSON.parse(patch);
  const search = config.find(row => row.id === 'session-search-sqlite');
  assert.ok(search?.config?.warmupDelayMs > 0 && search.config.warmupDelayMs < 5000,
    '使用工作台已有的延迟索引，首批扫描应早于 DSH 默认的五秒');
  assert.ok(search.config.buildSessions > 2 && search.config.buildSliceMs < 50,
    '短会话批量构建，长会话更早让出执行时间');
  assert.equal(search.config.warmup, undefined, '保留工作台原有的预热开关');
  assert.equal(search.disabled, undefined, '不强行启用被关闭的搜索插件');
  const tasks = config.flatMap(entry => entry.insert ?? []).filter(row => row.id === 'zmzai-task-projection');
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].name, new URL('./task-projection.mjs', import.meta.url).href);
  assert.deepEqual(tasks[0].inject, ['sessionProjections']);
  const queue = config.flatMap(entry => entry.insert ?? []).filter(row => row.id === 'zmzai-task-queue');
  assert.deepEqual(queue, [{
    id: 'zmzai-task-queue', name: new URL('./task-queue.mjs', import.meta.url).href,
    inject: ['connection', 'sessionController', 'workspaceRegistry', 'sessionProjections', 'typertGateway'],
  }]);
  assert.equal(config.flatMap(entry => entry.insert ?? []).filter(row => row.config?.id === 'zmzai-repair').length, 1);
  assert.ok(!config.some(entry => entry.id === 'agent-preset-registry'), '保留工作台原来的默认模式');
  assert.equal(config[0].config.provider, 'zmzai-relay');
  for (const id of ['llm-deepseek', 'llm-deepseek-account', 'deepseek-account', 'web-search-deepseek', 'web-deepseek-api']) {
    assert.equal(config.find(entry => entry.id === id)?.disabled, true, id);
  }
  assert.equal(config[0].config.model, 'demo');
  const limits = config[1].config.providers['zmzai-relay'];
  assert.ok(limits.streamIdleTimeoutMs > 325_000, '等待 Relay 的空闲超时处理完再重试');
  assert.deepEqual(limits.compat, { maxTokensField: 'max_tokens' }, '输出上限走 relay 全程认的 max_tokens 字段，避免 16384 截断');
  assert.equal(limits.maxRequestImageBytes, 20 * 1024 * 1024);
  assert.equal(limits.requestImageBudgetCount, 20);
  assert.equal(limits.requestImageMaxBytes, 524288);
  assert.equal(config[1].config.providers['zmzai-relay'].models[0].contextWindow, 1000);
  // 文本模型不声明模态；目录标记多模态的模型透传 input，read_image 才可用
  assert.equal(config[1].config.providers['zmzai-relay'].models[0].input, undefined);
  assert.deepEqual(config[1].config.providers['zmzai-relay'].models[1].input, ['text', 'image']);
  assert.equal(config.find(entry => entry.id === 'locale').config.preference, 'zh');
  assert.equal(patch.includes('temporary-capability'), false);
  assert.equal((JSON.parse(await readFile(join(dir, 'env.json'), 'utf8'))).key, 'temporary-capability');
  assert.match(result.url, /^http:\/\/127\.0\.0\.1:\d+\/\?token=fake$/);
});

const fakeChild = (dir) => join(dir, 'fake-dsh.cjs');
const fakeChildSource = (dir) => `const fs=require('fs'); const i=process.argv.indexOf('--port'); fs.writeFileSync(${JSON.stringify(join(dir, 'env.json'))}, JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([k]) => /^ZMZAI_GO_|^DSH_HOME$|^ZMZAI_RELAY_API_KEY$/.test(k))))); console.log('dsh web: http://127.0.0.1:'+process.argv[i+1]+'/?token=fake'); setInterval(()=>{},1000);`;

test('ZMZAI Go：桥接插件链接进 profile，patch 行启用，子进程只拿到票据与续签地址、不拿 cookie', async t => {
  const { prepareGo } = await import('./muzhi-start.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'go-prepare-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.equal(await prepareGo({ url: 'http://127.0.0.1:1', mintGoTicket: async () => ({ ticket: 't' }) }, dir, { bridgeDir: join(dir, 'missing') }), null, '插件不存在时静默关闭');
  const gateway = { url: 'http://127.0.0.1:4321', mintGoTicket: async deviceId => { assert.match(deviceId, /^[0-9a-f-]{36}$/); return { ticket: 'one-time-ticket', expiresAt: 1 }; } };
  // 不指定桥接目录：走 prepareGo 的默认值，也就是生产用的已安装的包（npm ci 之后一定在）
  const go = await prepareGo(gateway, join(dir, 'home'), { serverUrl: 'https://go.example' });
  assert.equal(go.patch.insert[0].name, '@zmzai/go-bridge');
  assert.deepEqual(go.patch.insert[0].inject, ['typertGateway', 'connection', 'sessionController', 'workspaceRegistry', 'modelController', 'zmzaiQueue']);
  assert.equal(go.env.ZMZAI_GO_TICKET, 'one-time-ticket');
  assert.equal(go.env.ZMZAI_GO_SERVER, 'https://go.example');
  assert.equal(go.env.ZMZAI_GO_TICKET_URL, `http://127.0.0.1:4321/zmzai-go/ticket?deviceId=${go.deviceId}`);
  await access(join(dir, 'home', 'profiles', 'web', 'node_modules', '@zmzai', 'go-bridge', 'package.json'), undefined);
  // 签票失败（未登录 / 服务不可达）不影响启用，插件会靠续签地址自行恢复
  const offline = await prepareGo({ url: 'http://127.0.0.1:4321', mintGoTicket: async () => { throw new Error('请先登录'); } }, join(dir, 'home'), { log: () => {} });
  assert.equal(offline.env.ZMZAI_GO_TICKET, undefined);
  assert.ok(offline.env.ZMZAI_GO_TICKET_URL);
  // 签票卡住（服务端慢或不可达）不能拖住启动：到时限就先不带票据启动，插件靠续签地址自己拿票
  const began = Date.now();
  const stuck = await prepareGo({ url: 'http://127.0.0.1:4321', mintGoTicket: () => new Promise(() => {}) }, join(dir, 'home'), { ticketWaitMs: 50 });
  assert.ok(Date.now() - began < 2000, '启动没有被签票拖住');
  assert.equal(stuck.env.ZMZAI_GO_TICKET, undefined);
  assert.ok(stuck.env.ZMZAI_GO_TICKET_URL);
  // 再次调用：同一台电脑身份稳定
  assert.equal(offline.deviceId, go.deviceId);
});

test('ZMZAI Go：startDsh 写入 patch 行并把票据环境变量交给子进程；cookie 从不出现', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'go-start-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(fakeChild(dir), fakeChildSource(dir));
  const result = await startDsh({ models: [{ model: 'demo' }] }, { url: 'http://127.0.0.1:1234', capability: 'temporary-capability', mintGoTicket: async () => ({ ticket: 'one-time-ticket' }) }, { homeDir: join(dir, 'home'), dshPath: fakeChild(dir) });
  t.after(() => result.child.kill('SIGTERM'));
  const config = JSON.parse(await readFile(join(dir, 'home/cordis.patch.yml'), 'utf8'));
  const row = config.flatMap(entry => Array.isArray(entry.insert) ? entry.insert : []).find(row => row.id === 'zmzai-go');
  assert.equal(row?.name, '@zmzai/go-bridge');
  assert.equal(row.config.enabled, true);
  const env = JSON.parse(await readFile(join(dir, 'env.json'), 'utf8'));
  assert.equal(env.ZMZAI_GO_TICKET, 'one-time-ticket');
  assert.match(env.ZMZAI_GO_DEVICE_ID, /^[0-9a-f-]{36}$/);
  assert.match(env.ZMZAI_GO_TICKET_URL, /^http:\/\/127\.0\.0\.1:\d+\/zmzai-go\/ticket\?deviceId=/);
  assert.equal(env.ZMZAI_GO_SERVER, 'https://go.zmzai.cloud');
  assert.equal('muzhi_session' in env, false);
  assert.equal(result.go, env.ZMZAI_GO_DEVICE_ID);
});

test('ZMZAI Go：startDsh 在没有桥接插件时不写 patch 行，也不设环境变量', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'go-none-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(fakeChild(dir), fakeChildSource(dir));
  const result = await startDsh({ models: [{ model: 'demo' }] }, { url: 'http://127.0.0.1:1234', capability: 'k' }, { homeDir: join(dir, 'home'), dshPath: fakeChild(dir), goBridgeDir: join(dir, 'no-bridge') });
  t.after(() => result.child.kill('SIGTERM'));
  const config = JSON.parse(await readFile(join(dir, 'home/cordis.patch.yml'), 'utf8'));
  assert.equal(config.flatMap(entry => Array.isArray(entry.insert) ? entry.insert : []).some(row => row.id === 'zmzai-go'), false);
  const env = JSON.parse(await readFile(join(dir, 'env.json'), 'utf8'));
  assert.deepEqual(Object.keys(env).filter(k => k.startsWith('ZMZAI_GO_')), []);
  assert.equal(result.go, null);
});

test('启动时先验证已保存会话，再启动工作台', async () => {
  const { restoreAndStart } = await import('./muzhi-start.mjs');
  let started = false;
  const result = await restoreAndStart({ restore: async () => ({ ok: true, catalog: { models: [{ model: 'demo' }] } }) }, async catalog => { started = true; assert.equal(catalog.models[0].model, 'demo'); return 'http://localhost/'; });
  assert.equal(started, true);
  assert.equal(result, 'http://localhost/');
  assert.equal(await restoreAndStart({ restore: async () => ({ ok: false }) }, () => { throw Error('不能启动'); }), null);
});

test('默认数据目录独立于源码，允许显式指定原验证目录', async () => {
  const { resolveDshHome } = await import('./muzhi-start.mjs');
  assert.equal(resolveDshHome({ platform: 'darwin', homeDir: '/Users/example', env: {} }), '/Users/example/Library/Application Support/zmzai-dsh');
  assert.equal(resolveDshHome({ platform: 'linux', homeDir: '/home/example', env: { XDG_DATA_HOME: '/data' } }), '/data/zmzai-dsh');
  assert.equal(resolveDshHome({ platform: 'darwin', homeDir: '/Users/example', env: { ZMZAI_DSH_HOME: '/tmp/existing' } }), '/tmp/existing');
});

test('桌面退出完成后通知窗口并停止服务，远端失败不得伪报成功', async () => {
  const { logoutDesktop } = await import('./muzhi-start.mjs');
  const messages = []; let stopped = 0;
  await logoutDesktop({ logout: async () => ({ ok: false }) }, () => { stopped++; }, message => messages.push(message));
  assert.deepEqual(messages, [{ type: 'logout-result', ok: false }]);
  assert.equal(stopped, 1);
});

test('关闭工作台等待子进程退出', async () => {
  const { terminateChild } = await import('./muzhi-start.mjs');
  const { EventEmitter } = await import('node:events');
  const child = new EventEmitter(); child.exitCode = null; child.signalCode = null;
  child.kill = () => { setTimeout(() => { child.exitCode = 0; child.emit('exit', 0); }, 10); return true; };
  await terminateChild(child, 1000);
  assert.equal(child.exitCode, 0);
});

test('仅选择目录允许的推理档，显式选择优先，错误档位不启动', async () => {
  const { defaultEffort } = await import('./muzhi-start.mjs');
  const model = {id:'glm-5.3-flash',reasoningEfforts:{minimal:'minimal',high:'high'}};
  assert.equal(defaultEffort(model), 'minimal');
  assert.equal(defaultEffort(model,'high'),'high');
  assert.equal(defaultEffort({id:'glm-5.4',reasoningEfforts:{minimal:'minimal',high:'high'}}), 'minimal');
  assert.equal(defaultEffort({id:'other'}),undefined);
  assert.equal(defaultEffort({id:'other',reasoningEfforts:{high:'high'}}),undefined);
  assert.throws(()=>defaultEffort(model,'bad'),/推理/);
});

test('离线恢复时保留凭据并回到登录页，工作台本身启动异常仍明确失败',async()=>{
  const {restoreAndStart}=await import('./muzhi-start.mjs');
  const offline={restore:async()=>{throw Error('网络断开')}};
  let fallback=false;
  assert.equal(await restoreAndStart(offline,()=>assert.fail(),()=>{fallback=true;}),null);
  assert.equal(fallback,true);
  await assert.rejects(restoreAndStart({restore:async()=>({ok:true,catalog:{}})},async()=>{throw Error('启动失败')},()=>assert.fail()),/启动失败/);
});

test('Auth 默认地址、旧环境变量和新配置优先级', async () => {
  const { resolveBlogUrl } = await import('./muzhi-start.mjs');
  assert.equal(resolveBlogUrl({}), 'https://auth.zmzai.cloud');
  assert.equal(resolveBlogUrl({ MUZHI_URL: 'https://old.example' }), 'https://old.example');
  assert.equal(resolveBlogUrl({ BLOG_URL: 'https://new.example', MUZHI_URL: 'https://old.example' }), 'https://new.example');
});

test('自定义渠道配置文件：有效注入环境变量，缺失或损坏时安全跳过', async () => {
  const { loadCustomProviderConfig } = await import('./muzhi-start.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'custom-providers-'));
  t_cfg(dir);
  // 缺失 → null（不抛错）
  assert.equal(await loadCustomProviderConfig(dir), null);
  // 有效配置
  await writeFile(join(dir, 'custom-providers.json'), JSON.stringify({
    providers: [{ name: 'yingdao', baseURL: 'https://newapi.example/v1', apiKey: 'sk-x', textOnlyModels: ['glm-5.3'] }],
    vision: [{ target: 'glm-5.3', reader: 'glm-5.3-flash' }],
  }));
  const loaded = await loadCustomProviderConfig(dir);
  assert.deepEqual(JSON.parse(loaded.providers), [{ name: 'yingdao', baseURL: 'https://newapi.example/v1', apiKey: 'sk-x', textOnlyModels: ['glm-5.3'] }]);
  assert.deepEqual(JSON.parse(loaded.vision), [{ target: 'glm-5.3', reader: 'glm-5.3-flash' }]);
  // 损坏 JSON → null（不抛错）
  await writeFile(join(dir, 'custom-providers.json'), '{broken');
  assert.equal(await loadCustomProviderConfig(dir), null);
  // 空配置 → null
  await writeFile(join(dir, 'custom-providers.json'), '{}');
  assert.equal(await loadCustomProviderConfig(dir), null);
});
function t_cfg(dir) { /* 清理由外层 rm 处理 */ }

test('自定义渠道经本地网关代理，纯文本模型声明图片输入与网关能力鉴权', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'blog-start-custom-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const childFile = join(dir, 'fake-dsh.cjs');
  await writeFile(childFile, `console.log('dsh web: http://127.0.0.1:'+process.argv[process.argv.indexOf('--port')+1]+'/?token=fake'); setInterval(()=>{},1000);`);
  const custom = { providers: JSON.stringify([{
    name: 'yingdao', baseURL: 'https://newapi.example/v1', apiKey: 'sk-secret', textOnlyModels: ['glm-5.3'],
    models: [
      { id: 'glm-5.3', name: 'glm-5.3', input: ['text', 'image'], reasoningEfforts: { low: 'low', high: 'high' } },
      { id: 'glm-5.3-flash', name: 'glm-5.3-flash', input: ['text', 'image'] },
    ],
  }]) };
  const result = await startDsh({ models: [{ model: 'demo' }] }, { url: 'http://127.0.0.1:4321', capability: 'cap-token' }, { homeDir: join(dir, 'home'), dshPath: childFile, custom });
  t.after(() => result.child.kill('SIGTERM'));
  const patch = await readFile(join(dir, 'home/cordis.patch.yml'), 'utf8');
  const providers = JSON.parse(patch).find(entry => entry.id === 'llm-pi-ai').config.providers;
  assert.equal(providers.yingdao.baseURL, 'http://127.0.0.1:4321/custom/yingdao');
  assert.equal(providers.yingdao.apiKeyEnv, 'ZMZAI_RELAY_API_KEY');
  assert.equal(providers.yingdao.api, 'openai-completions');
  assert.deepEqual(providers.yingdao.models.map(m => m.id), ['glm-5.3', 'glm-5.3-flash']);
  assert.deepEqual(providers.yingdao.models[0].input, ['text', 'image']);
  assert.deepEqual(providers.yingdao.models[0].reasoningEfforts, { low: 'low', high: 'high' });
  assert.equal(patch.includes('sk-secret'), false);
});

test('旧工作区无法创建快照时不启动新版 DSH，也不改旧数据', async t => {
  const homeDir = await mkdtemp(join(tmpdir(), 'upgrade-guard-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));
  await mkdir(join(homeDir, 'storages'));
  const legacy = JSON.stringify({ unit: { name: 'workspace', version: 2 } });
  const path = join(homeDir, 'storages', 'workspace.json');
  await writeFile(path, legacy);
  await writeFile(join(homeDir, 'migration-backups'), '保留原有文件');
  await writeFile(fakeChild(homeDir), fakeChildSource(homeDir));
  await assert.rejects(startDsh({ models: [{ model: 'demo' }] }, { url: 'http://127.0.0.1:1', capability: 'test' }, {
    homeDir, dshPath: fakeChild(homeDir), onChild: child => t.after(() => child.kill()),
  }), /升级保护/);
  assert.equal(await readFile(path, 'utf8'), legacy);
  await assert.rejects(access(join(homeDir, 'env.json')), { code: 'ENOENT' });
});
