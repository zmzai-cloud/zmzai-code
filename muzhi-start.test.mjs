import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDsh } from './muzhi-start.mjs';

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
  assert.equal(config[0].config.provider, 'zmzai-relay');
  for (const id of ['llm-deepseek', 'llm-deepseek-account', 'deepseek-account', 'web-search-deepseek', 'web-deepseek-api']) {
    assert.equal(config.find(entry => entry.id === id)?.disabled, true, id);
  }
  assert.equal(config[0].config.model, 'demo');
  const limits = config[1].config.providers['zmzai-relay'];
  assert.ok(limits.streamIdleTimeoutMs > 325_000, '等待 Relay 的空闲超时处理完再重试');
  assert.equal(limits.maxRequestImageBytes, 6 * 1024 * 1024);
  // DSH rounds down to a whole number of base64 quartets.
  assert.equal(Math.floor(limits.maxRequestImageBytes / limits.requestImageBudgetCount / 4) * 3, 524286);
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
