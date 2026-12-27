import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildRunArgs, cliHelp, cliLogin, cliLogout, cliStatus, createRunSession, createSessionStore, main,
  resolveDshBin, runHeadless, writeHeadlessPatch, ZMZAI_CLI_VERSION,
} from './zmzai-cli.mjs';
import { listAccountPatches, pickModelPatch, readDefaultModel } from './zmzai-model.mjs';
import { relayPatchRows } from './relay-patch.mjs';

const tempHome = async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zmzai-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

// 与 model-settings.mjs 产物同构的最小补丁：单行 YAML 流式花括号、键值可省引号。
const writeAccount = async (home, id, model = 'glm-5.3', provider = 'zmzai-relay') => {
  const dir = join(home, 'model-accounts', id);
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'cordis.patch.yml');
  await writeFile(file, [
    `- { "id": "agent-default-model", "config": { provider: ${provider}, model: ${model} } }`,
    '- { "id": "llm-pi-ai", "config": { providers: {} } }',
    '',
  ].join('\n'));
  return file;
};

// fake DSH：记录收到的参数/环境/stdin，然后按场景输出事件流（.cjs 使 require 可用）。
const fakeBin = async (dir, scenario = 'ok') => {
  const file = join(dir, `fake-dsh-${scenario}.cjs`);
  await writeFile(file, `
    const fs = require('node:fs');
    const scenario = ${JSON.stringify(scenario)};
    fs.writeFileSync(${JSON.stringify(join(dir, 'seen-' + scenario + '.json'))}, JSON.stringify({
      args: process.argv.slice(2), home: process.env.DSH_HOME,
      patchFiles: process.argv.filter((a, i) => process.argv[i - 1] === '--patch'),
      stdin: fs.readFileSync(0, 'utf8'),
    }));
    const send = line => process.stdout.write(JSON.stringify(line) + '\\n');
    send({ type: 'session', sessionId: 'session-fake' });
    if (scenario === 'split') {
      process.stdout.write('{"type":"final",');
      setTimeout(() => process.stdout.write('"text":"分块完成"}\\n'), 25);
      return;
    }
    if (scenario === 'ok' || scenario === 'stream') {
      send({ type: 'text', text: '好了' });
      send({ type: 'final', text: '好了' });
      process.exit(0);
    }
    if (scenario === 'error') { send({ type: 'error', message: 'boom' }); process.exit(1); }
    if (scenario === 'silent') process.exit(3);
    process.exit(9);
  `);
  return file;
};

test('模型补丁发现：最新账号优先，无效行跳过，ZMZAI_MODEL_PATCH 显式覆盖', async t => {
  const home = await tempHome(t);
  await writeAccount(home, 'old');
  const oldFile = join(home, 'model-accounts/old/cordis.patch.yml');
  const past = new Date(Date.now() - 3600_000);
  await utimes(oldFile, past, past);
  await writeAccount(home, 'new', 'glm-5.3-flash', 'yd2');
  assert.equal((await listAccountPatches(home)).length, 2);
  const newest = await pickModelPatch(home);
  assert.equal(newest, join(home, 'model-accounts/new/cordis.patch.yml'));
  const parsed = await readDefaultModel(newest);
  assert.deepEqual(parsed, { provider: 'yd2', model: 'glm-5.3-flash' });
  await writeFile(newest, JSON.stringify([{ id: 'agent-default-model', config: parsed }], null, 2));
  assert.deepEqual(await readDefaultModel(newest), parsed, '可读取桌面端保存的多行 JSON 补丁');
  assert.equal(await pickModelPatch(home, { env: { ZMZAI_MODEL_PATCH: '/explicit.yml' } }), '/explicit.yml');
  assert.equal(await pickModelPatch(await tempHome(t)), null);
});

test('runHeadless 保留跨 stdout 数据块的完整 NDJSON 消息', async t => {
  const homeDir = await tempHome(t);
  await writeAccount(homeDir, 'split');
  const bin = await fakeBin(homeDir, 'split');
  const result = await runHeadless({ bin, homeDir, task: '测试' });
  assert.equal(result, '分块完成');
});

test('headless 补丁与启动参数：0600、含禁用 zmzai-go、--patch 顺序固定', async t => {
  const home = await tempHome(t);
  const file = await writeHeadlessPatch(home);
  const info = await stat(file);
  if (process.platform !== 'win32') assert.equal(info.mode & 0o777, 0o600);
  const patch = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(patch.find(row => row.id === 'zmzai-go').disabled, true);
  assert.equal(patch.find(row => row.id === 'credentials').disabled, false);
  const args = buildRunArgs({ modelPatch: '/m.yml', headlessPatch: '/h.yml' });
  assert.deepEqual(args, ['--profile', 'headless', '--patch', '/h.yml', '--patch', '/m.yml', '--json']);
});

test('runHeadless：参数与环境正确、stdin 传任务、事件与 final 回调', async t => {
  const home = await tempHome(t);
  const bin = await fakeBin(home, 'ok');
  await writeAccount(home, 'acc');
  const events = []; const texts = [];
  const final = await runHeadless({
    bin, homeDir: home, cwd: home, task: '写一句话',
    onEvent: e => events.push(e), onText: x => texts.push(x),
  });
  assert.equal(final, '好了');
  assert.deepEqual(texts, ['好了']);
  assert.equal(events[0].type, 'session');
  const seen = JSON.parse(await readFile(join(home, 'seen-ok.json'), 'utf8'));
  assert.deepEqual(seen.args.slice(0, 2), ['--profile', 'headless']);
  assert.equal(seen.args.at(-1), '--json');
  assert.equal(seen.patchFiles[0], join(home, 'cli-headless.patch.yml'));
  assert.equal(seen.patchFiles[1], join(home, 'model-accounts/acc/cordis.patch.yml'));
  assert.equal(seen.home, home);
  assert.equal(seen.stdin, '写一句话\n');
});

test('runHeadless：error 事件与静默非零退出都报错', async t => {
  const home = await tempHome(t);
  await writeAccount(home, 'acc');
  await assert.rejects(
    runHeadless({ bin: await fakeBin(home, 'error'), homeDir: home, task: 'x' }),
    /boom/,
  );
  await assert.rejects(
    runHeadless({ bin: await fakeBin(home, 'silent'), homeDir: home, task: 'x' }),
    /退出码 3/,
  );
  await assert.rejects(
    runHeadless({ bin: resolveDshBin(home), homeDir: home, task: 'x' }),
    /未找到内嵌 DSH/,
  );
});

test('status：就绪与未就绪', async t => {
  const ready = await tempHome(t);
  await writeAccount(ready, 'acc', 'glm-5.3-flash', 'yd2');
  const ok = await cliStatus({ homeDir: ready, bin: 'BIN' });
  assert.equal(ok.ok, true);
  assert.deepEqual({ provider: ok.provider, model: ok.model }, { provider: 'yd2', model: 'glm-5.3-flash' });
  const empty = await tempHome(t);
  const missing = await cliStatus({ homeDir: empty, bin: 'BIN' });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /模型配置/);
  const noBin = await cliStatus({ homeDir: empty, bin: null });
  assert.match(noBin.reason, /DSH/);
});

test('main 分发：help/version/status/exec/run/未知命令', async t => {
  const home = await tempHome(t);
  const bin = await fakeBin(home, 'ok');
  await writeAccount(home, 'acc');
  const captured = { out: [], err: [] };
  const { log, error } = console;
  t.after(() => { console.log = log; console.error = error; });
  console.log = (...a) => captured.out.push(a.join(' '));
  console.error = (...a) => captured.err.push(a.join(' '));
  const noSession = async () => null; // 测试环境不碰钥匙串

  assert.equal(await main(['help'], { bin, homeDir: home }), 0);
  assert.match(captured.out.at(-1), new RegExp(`zmzai ${ZMZAI_CLI_VERSION}`));
  assert.equal(await main(['--version'], { bin, homeDir: home }), 0);
  assert.equal(captured.out.at(-1), ZMZAI_CLI_VERSION);
  assert.equal(await main([], { bin, homeDir: home }), 1);
  assert.equal(await main(['bogus'], { bin, homeDir: home }), 2);
  assert.match(captured.err.at(-1), /未知命令/);

  // login：注入假登录流程，验证输出与退出码；不再有"尚未实现"占位。
  let loginHome;
  const fakeLogin = async ({ homeDir, log: logLine }) => {
    loginHome = homeDir;
    logLine('请在浏览器打开 http://127.0.0.1:1/#ticket 完成登录');
    return { model: 'demo', profile: { email: 'a@example.test' }, gateway: { close: async () => {} } };
  };
  assert.equal(await main(['login'], { bin, homeDir: home, loginSession: fakeLogin }), 0);
  assert.equal(loginHome, home);
  assert.match(captured.out.at(-1), /已登录 a@example\.test，默认模型 demo/);
  const failingLogin = async () => { throw Error('登录超时'); };
  assert.equal(await main(['login'], { bin, homeDir: home, loginSession: failingLogin }), 1);
  assert.match(captured.err.at(-1), /登录超时/);

  // logout：注入假退出流程。
  const fakeLogout = async () => true;
  assert.equal(await main(['logout'], { bin, homeDir: home, logoutSession: fakeLogout }), 0);
  assert.match(captured.out.at(-1), /已退出登录/);
  assert.equal(await main(['logout'], { bin, homeDir: home, logoutSession: async () => false }), 1);

  captured.out.length = 0;
  assert.equal(await main(['status'], { bin, homeDir: home }), 0);
  assert.match(captured.out.at(-1), /已就绪：模型 zmzai-relay\/glm-5\.3/);

  captured.out.length = 0;
  assert.equal(await main(['exec', '只说', '好了'], { bin, homeDir: home, createSession: noSession }), 0);
  assert.equal(captured.out.at(-1), '好了');

  captured.out.length = 0;
  assert.equal(await main(['run'], { bin, homeDir: home, stdin: async () => '任务\n', createSession: noSession }), 0);
  const lines = captured.out.filter(Boolean).map(line => JSON.parse(line));
  assert.equal(lines.at(-1).type, 'final');
  const seen = JSON.parse(await readFile(join(home, 'seen-ok.json'), 'utf8'));
  assert.equal(seen.stdin, '任务\n');

  assert.equal(await main(['status'], { bin, homeDir: await tempHome(t) }), 1);
  assert.match(captured.out.at(-1), /未就绪/);
});

test('resolveDshBin：安装树内命中，缺依赖目录返回 null', async t => {
  assert.ok(resolveDshBin().endsWith(join('node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')));
  assert.equal(resolveDshBin(await tempHome(t)), null);
});

// —— 第二步：会话模式（本地网关）与登录自举 ——

const memoryStore = () => { let value = null; return { async get() { return value }, async set(v) { value = v }, async delete() { value = null } }; };

// 与 blog-session.test.mjs 同款假上游：login/me/models/logout。
const fakeUpstream = () => {
  const upstream = createServer((req, res) => {
    if (req.url === '/api/login') { res.setHeader('set-cookie', 'muzhi_session=valid; HttpOnly'); res.end('{}'); return; }
    if (req.url === '/api/me' && req.headers.cookie === 'muzhi_session=valid') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ user: { id: 'user-1', name: 'Test', email: 'a@example.test' } })); return; }
    if (req.url === '/api/v1/models' && req.headers.cookie === 'muzhi_session=valid') { res.setHeader('content-type', 'application/json'); res.end('{"models":[{"model":"demo","maxInputTokens":1000,"maxOutputTokens":500}]}'); return; }
    if (req.url === '/api/logout') { res.end('{}'); return; }
    res.writeHead(401).end();
  });
  return new Promise(resolve => upstream.listen(0, '127.0.0.1', () => resolve({ server: upstream, origin: `http://127.0.0.1:${upstream.address().port}` })));
};

test('createRunSession：恢复会话、写一次性补丁（网关地址+凭据行），结束清理', async t => {
  const home = await tempHome(t);
  const { server, origin } = await fakeUpstream();
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
  const store = memoryStore(); await store.set('muzhi_session=valid');
  const session = await createRunSession({ homeDir: home, blogUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true, sessionStore: store });
  assert.ok(session, '应恢复出运行会话');
  const patch = JSON.parse(await readFile(session.runPatch, 'utf8'));
  assert.equal(patch[0].config.provider, 'zmzai-relay');
  assert.equal(patch[0].config.model, 'demo');
  assert.match(patch.find(row => row.id === 'llm-pi-ai').config.providers['zmzai-relay'].baseURL, /^http:\/\/127\.0\.0\.1:\d+\/relay$/);
  // 凭据行：恢复会话在全新目录里会按 legacy-owner 规则把 owner 记为当前账号
  // （延续桌面恢复语义），settings.legacy=true 时凭据走 legacy 路径 <home>/.credentials.yaml。
  const credentialsPath = patch.find(row => row.id === 'credentials').config.path;
  assert.ok(
    credentialsPath === join(home, '.credentials.yaml')
      || credentialsPath === join(home, 'model-accounts', createHash('sha256').update(JSON.stringify([origin, 'user-1'])).digest('hex'), '.credentials.yaml'),
    `凭据路径 ${credentialsPath} 不符合 legacy/账号目录两种约定`,
  );
  assert.equal(session.model, 'demo');
  // 关闭网关后再次 createRunSession 仍可恢复（会话在 store 里）。
  await session.gateway.close();
  await rm(session.runPatch, { force: true });
});

test('createRunSession：无会话/无法恢复时返回 null 回退', async t => {
  const home = await tempHome(t);
  const { server, origin } = await fakeUpstream();
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
  const store = memoryStore(); // 未存会话
  assert.equal(await createRunSession({ homeDir: home, blogUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true, sessionStore: store }), null);
  const noStore = await createRunSession({ homeDir: home, blogUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true, sessionStore: undefined });
  assert.equal(noStore, null, '没有会话存储时不能走会话模式');
});

test('runHeadless 会话模式：注入 ZMZAI_RELAY_API_KEY 与一次性补丁，结束清理', async t => {
  const home = await tempHome(t);
  const { server, origin } = await fakeUpstream();
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
  const store = memoryStore(); await store.set('muzhi_session=valid');
  const session = await createRunSession({ homeDir: home, blogUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true, sessionStore: store });
  const bin = await fakeBin(home, 'stream');
  await runHeadless({ bin, homeDir: home, task: '任务', session });
  const seen = JSON.parse(await readFile(join(home, 'seen-stream.json'), 'utf8'));
  // runHeadless 直接 spawn node [bin, --profile, headless, ...]；fake bin 的
  // process.argv.slice(2) 从 --profile 开始（不含 node 与 bin 路径）。
  assert.deepEqual(seen.args.slice(0, 3), ['--profile', 'headless', '--patch']);
  assert.ok(seen.patchFiles.includes(session.runPatch), '命令复用本次登录生成的补丁');
  await assert.rejects(stat(session.runPatch), { code: 'ENOENT' });
  assert.equal(seen.home, home);
  assert.equal(seen.args.at(-1), '--json');
});

test('cliLogin：浏览器登录后写账号补丁（与桌面同构），legacy-owner 归属规则生效', async t => {
  const home = await tempHome(t);
  const { server, origin } = await fakeUpstream();
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
  const store = memoryStore();
  const openedUrls = [];
  // onReady 拿到网关地址与一次性 token 后，按浏览器同一契约 POST /login 驱动登录，
  // 否则 cliLogin 的 await done 永远等待（生产中正是在等用户操作）。
  const onReady = async ({ url, token }) => {
    const response = await fetch(`${url}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: url, 'x-login-token': token },
      body: JSON.stringify({ email: 'a@example.test', password: 'secret' }),
    });
    assert.equal(response.status, 200, await response.text());
  };
  const result = await cliLogin({
    homeDir: home, blogUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true,
    sessionStore: store, open: url => openedUrls.push(url), onReady, log: () => {},
  });
  assert.equal(result.model, 'demo');
  assert.equal(result.profile.email, 'a@example.test');
  assert.ok(openedUrls.length >= 1 && /^http:\/\/127\.0\.0\.1:\d+\/#/.test(openedUrls[0]), '应打印并打开本地登录地址');
  const key = createHash('sha256').update(JSON.stringify([origin, 'user-1'])).digest('hex');
  const patchFile = join(home, 'model-accounts', key, 'cordis.patch.yml');
  const patch = JSON.parse(await readFile(patchFile, 'utf8'));
  assert.equal(patch[0].config.provider, 'zmzai-relay');
  assert.equal(patch[0].config.model, 'demo');
  assert.match(patch.find(row => row.id === 'llm-pi-ai').config.providers['zmzai-relay'].baseURL, /^http:\/\/127\.0\.0\.1:\d+\/relay$/);
  assert.equal(patch.find(row => row.id === 'credentials').config.path, join(home, 'model-accounts', key, '.credentials.yaml'));
  // fresh login 不认领 legacy 凭据：owner 记为 unassigned（model-settings 规则）。
  assert.equal(await readFile(join(home, 'model-accounts/legacy-owner'), 'utf8'), 'unassigned');
  await result.gateway.close();
});

test('cliLogin：已有有效会话时直接复用，不再要求登录', async t => {
  const home = await tempHome(t);
  const { server, origin } = await fakeUpstream();
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
  const store = memoryStore(); await store.set('muzhi_session=valid');
  const openedUrls = [];
  const result = await cliLogin({
    homeDir: home, blogUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true,
    sessionStore: store, open: url => openedUrls.push(url), log: () => {},
  });
  assert.equal(openedUrls.length, 0, '已恢复会话时不应再打开浏览器');
  assert.equal(result.model, 'demo');
  await result.gateway.close();
});

test('cliLogout：调用远端退出并清除本地会话', async t => {
  const { server, origin } = await fakeUpstream();
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
  const store = memoryStore(); await store.set('muzhi_session=valid');
  const ok = await cliLogout({ blogUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true, sessionStore: store });
  assert.deepEqual(ok, { ok: true });
  assert.equal(await store.get(), null);
});

test('createSessionStore：ZMZAI_SESSION_EPHEMERAL=1 与 win32 返回 undefined', async t => {
  assert.equal(createSessionStore({ origin: 'https://auth.zmzai.cloud', ephemeral: true }), undefined);
  assert.equal(createSessionStore({ origin: 'https://auth.zmzai.cloud', platform: 'win32' }), undefined);
  const store = createSessionStore({ origin: 'https://auth.zmzai.cloud', platform: 'darwin', ephemeral: false });
  assert.ok(store, 'darwin 应返回钥匙串 store');
});

test('relayPatchRows：与桌面 startDsh 写出的 provider 行同构', async t => {
  const catalog = { models: [
    { model: 'demo', maxInputTokens: 1000, maxOutputTokens: 500, allowedReasoningEfforts: ['low', 'high'] },
    { model: 'glm-5.3-flash', maxInputTokens: 1000, maxOutputTokens: 500, allowedReasoningEfforts: ['minimal', 'high'], inputModalities: ['text', 'image'] },
  ] };
  const { rows, tail, model, models } = relayPatchRows(catalog, { gatewayUrl: 'http://127.0.0.1:4321' });
  assert.equal(model, 'demo');
  assert.equal(models.length, 2);
  assert.deepEqual(rows[0].config, { provider: 'zmzai-relay', model: 'demo' });
  const relay = rows[1].config.providers['zmzai-relay'];
  assert.equal(relay.baseURL, 'http://127.0.0.1:4321/relay');
  assert.ok(relay.streamIdleTimeoutMs > 325_000);
  assert.deepEqual(relay.compat, { maxTokensField: 'max_tokens' });
  assert.equal(relay.models[0].input, undefined, '纯文本模型不声明模态');
  assert.deepEqual(relay.models[1].input, ['text', 'image']);
  assert.equal(tail.find(row => row.id === 'locale').config.preference, 'zh');
  assert.equal(tail.find(row => row.id === 'llm-deepseek').disabled, true);
  assert.equal(tail.find(row => row.id === 'desktop-product-telemetry').disabled, true);
});

test('命令行首次执行前保护旧工作区，支持离线校验和还原到新目录', async t => {
  const home = await tempHome(t);
  const bin = await fakeBin(home);
  await writeAccount(home, 'acc');
  await mkdir(join(home, 'storages'));
  const legacy = JSON.stringify({ unit: { name: 'workspace', version: 2 }, global: { workspaceIds: [] } });
  await writeFile(join(home, 'storages', 'workspace.json'), legacy);
  await runHeadless({ bin, homeDir: home, task: '检查' });
  const path = join(home, 'migration-backups');
  const [snapshot] = await readdir(path);
  const backup = join(path, snapshot), restored = join(home, 'copy');
  const output = [];
  const { log, error } = console;
  t.after(() => { console.log = log; console.error = error; });
  console.log = (...a) => output.push(a.join(' '));
  console.error = () => {};
  const run = (...args) => main(['migration', ...args], { homeDir: home, bin: null });
  assert.equal(await run('list'), 0);
  assert.ok(output.join('\n').includes(backup));
  assert.equal(await run('verify', backup), 0);
  assert.equal(await run('restore', backup, restored), 0);
  assert.equal(await readFile(join(restored, 'storages', 'workspace.json'), 'utf8'), legacy);
  assert.equal(await run('restore', backup, home), 1);
  assert.equal(await run('restore', backup), 2);
});
