import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fork } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBlogGateway } from './blog-gateway.mjs';

async function serve(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { server, origin: 'http://127.0.0.1:' + server.address().port };
}

function cleanProxies(t) {
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'ALL_PROXY', 'all_proxy']) {
    const original = process.env[key];
    delete process.env[key];
    t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
  }
}

test('Windows 代理只接收远端 CONNECT，不接收回环登录、凭据或失败重放', async t => {
  cleanProxies(t);
  const auth = await serve(t, (_, res) => res.setHeader('set-cookie', 'muzhi_session=PRIVATE').end('{}'));
  const proxy = await serve(t);
  const requests = [], origins = [];
  proxy.server.on('connect', (req, client) => {
    requests.push({ url: req.url, cookie: req.headers.cookie, auth: req.headers.authorization });
    client.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
  });
  const gateway = await createBlogGateway({
    blogUrl: auth.origin, allowLoopbackHttp: true, relayUrl: 'https://relay.invalid:443/api/v1',
    resolveProxy: async origin => { origins.push(origin); return 'PROXY ' + new URL(proxy.origin).host + '; DIRECT'; },
  });
  t.after(() => gateway.close());
  assert.ok((await gateway.login('user@example.test', 'PRIVATE')).ok);
  await assert.rejects(gateway.models());
  const expected = { url: 'relay.invalid:443', cookie: undefined, auth: undefined };
  assert.deepEqual(requests, [expected]);
  assert.deepEqual(origins, ['https://relay.invalid']);
  process.env.HTTPS_PROXY = proxy.origin;
  const res = await fetch(gateway.url + '/relay/chat/completions', {
    method: 'POST', headers: {authorization: 'Bearer ' + gateway.capability}, body: '{"model":"demo"}',
  });
  assert.equal(res.status, 502);
  assert.deepEqual(requests, [expected, expected]);
  assert.equal(origins.length, 1);
  process.env.HTTPS_PROXY = 'invalid://user:PRIVATE@host';
  await assert.rejects(gateway.models(), e => e.code === 'PROXY_CONFIG_ERROR' && !String(e).includes('PRIVATE'));
  assert.equal(requests.length, 2);
});

test('系统代理解析失败不应静默直连 Auth，原始异常不进入提示', async t => {
  cleanProxies(t);
  const gateway = await createBlogGateway({
    blogUrl: 'https://auth.invalid', relayUrl: 'https://relay.invalid',
    resolveProxy: async () => { throw Error('PRIVATE'); },
  });
  t.after(() => gateway.close());
  await assert.rejects(gateway.login('a', 'b'), e => e.code === 'PROXY_CONFIG_ERROR' && !String(e).includes('PRIVATE'));
});

test('后端启动在目录成功后单独识别账号查询失败，且不启动工作台', async t => {
  const upstream = await serve(t, (req, res) => {
    if (req.url === '/api/login') return res.setHeader('set-cookie', 'muzhi_session=demo').end('{}');
    if (req.url === '/api/v1/models') return res.end('{"models":[{"model":"demo"}]}');
    res.writeHead(503).end('PRIVATE');
  });
  const home = await mkdtemp(join(tmpdir(), 'zmzai-profile-'));
  t.after(() => rm(home, {recursive: true, force: true}));
  const child = fork(new URL('./muzhi-start.mjs', import.meta.url), [], {silent: true, env: {
    ...process.env, ZMZAI_DSH_HOME: home, ZMZAI_DESKTOP_HOME: home, ZMZAI_SESSION_EPHEMERAL: '1',
    AUTH_URL: upstream.origin, RELAY_URL: upstream.origin + '/api/v1', ZMZAI_CUSTOM_PROVIDERS: '',
  }});
  t.after(async () => {
    if (child.exitCode !== null) return;
    const done = once(child, 'exit');
    child.kill();
    await done;
  });
  const [ready] = await once(child, 'message', {signal: AbortSignal.timeout(10000)});
  assert.equal(ready.type, 'login-ready');
  const {origin,hash} = new URL(ready.url);
  const response = await fetch(origin + '/login', {
    method: 'POST', headers: {origin, 'x-login-token':hash.slice(1), 'content-type':'application/json'},
    body: '{"email":"user@example.test","password":"dummy"}',
  });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /账号信息/);
});

test('桌面 IPC 在登录前即可解析系统代理，只发送 origin，主进程断开时及时结束', async t => {
  const { EventEmitter } = await import('node:events');
  const { createProxyResolver, serveProxyResolution } = await import('./windows-proxy.mjs');
  const channel = new EventEmitter();
  channel.connected = true;
  const messages = [];
  channel.send = (msg, callback) => {
    messages.push(msg);
    queueMicrotask(() => { channel.emit('message', msg); callback?.(); });
  };
  const resolve = createProxyResolver(channel);
  serveProxyResolution(channel, async origin => {
    if (origin === 'https://blocked.invalid') throw Error('PRIVATE');
    return origin === 'https://auth.invalid' ? 'DIRECT' : 'PROXY 127.0.0.1:8090';
  });
  assert.deepEqual(await Promise.all([resolve('https://auth.invalid'),resolve('https://relay.invalid')]),
    ['DIRECT','PROXY 127.0.0.1:8090']);
  assert.deepEqual(Object.keys(messages[0]).sort(), ['id','origin','type']);
  await assert.rejects(resolve('https://blocked.invalid'), {code:'PROXY_CONFIG_ERROR'});
  const controller = new AbortController();
  const cancelled = resolve('https://auth.invalid', controller.signal);
  controller.abort();
  await assert.rejects(cancelled, {name:'AbortError'});
  const pending = resolve('https://relay.invalid');
  channel.connected = false;
  channel.emit('disconnect');
  await assert.rejects(pending, {code:'PROXY_CONFIG_ERROR'});
  await assert.rejects(resolve('https://auth.invalid'), {code:'PROXY_CONFIG_ERROR'});
});

test('系统与环境代理遵守域名和端口例外，拒绝无效代理，不从失败的代理切到直连', async t => {
  const { proxyFor } = await import('./windows-proxy.mjs');
  const system = async () => 'PROXY 127.0.0.1:8080; DIRECT';
  const env = { HTTPS_PROXY:'http://env.invalid:9000', no_proxy:'*.example.test,auth.invalid:8443' };
  const pick = (url, settings = env, resolver = system) => proxyFor(new URL(url), settings, resolver);
  for (const url of ['http://localhost:8066', 'https://127.42.0.1', 'https://[::1]', 'https://auth.invalid:8443', 'https://relay.example.test']) {
    assert.equal(await pick(url), null);
  }
  assert.equal(await pick('https://auth.invalid'), 'http://env.invalid:9000/');
  assert.equal(await pick('https://otherexample.test'), 'http://env.invalid:9000/');
  assert.equal(await pick('https://auth.invalid', {NO_PROXY:'*'}), null);
  assert.equal(await pick('https://relay.example.test', {NO_PROXY:'.example.test'}), null);
  assert.equal(await pick('https://relay.invalid', {}), 'http://127.0.0.1:8080/');
  assert.equal(await pick('https://relay.invalid', {}, async () => 'DIRECT'), null);
  assert.equal(await pick('https://relay.invalid', {}, async () => 'HTTPS secure.invalid:8000'), 'https://secure.invalid:8000/');
  for (const bad of ['SOCKS4 host:80; DIRECT', 'PROXY user:pass@host:80', 'PROXY /bad', '', undefined]) {
    await assert.rejects(pick('https://relay.invalid', {}, async () => bad), {code:'PROXY_CONFIG_ERROR'});
  }
});

test('NO_PROXY 根域名也覆盖子域，地址相似的其他域名和端口不受影响', async () => {
  const { proxyFor } = await import('./windows-proxy.mjs');
  const env = { NO_PROXY:'example.test,other.invalid:8080', ALL_PROXY:'http://all.invalid:8999', HTTP_PROXY:'http://http.invalid:8998' };
  for (const name of ['example.test','relay.example.test','AUTH.example.test.','0.0.0.0','[::]','[::ffff:127.0.0.2]']) {
    assert.equal(await proxyFor(new URL('https://' + name),env), null);
  }
  for (const name of ['notexample.test','example.test.invalid','other.invalid:8081']) {
    assert.equal(await proxyFor(new URL('https://' + name),env), 'http://all.invalid:8999/');
  }
});

test('系统代理解析期间会话已清除，不再向代理发起旧会话请求', async t => {
  cleanProxies(t);
  const auth = await serve(t, (_, res) => res.setHeader('set-cookie', 'muzhi_session=initial').end('{}'));
  const proxy = await serve(t);
  let connections = 0;
  proxy.server.on('connect', (_, socket) => { connections++; socket.destroy(); });
  const resolving = Promise.withResolvers(), route = Promise.withResolvers();
  const gateway = await createBlogGateway({
    blogUrl: auth.origin, allowLoopbackHttp: true, relayUrl: 'https://relay.invalid/api/v1',
    resolveProxy: async () => { resolving.resolve(); return route.promise; },
  });
  t.after(() => gateway.close());
  await gateway.login('user@example.test', 'demo');
  const reply = fetch(gateway.url + '/relay/chat/completions', {
    method: 'POST', headers: {authorization: 'Bearer ' + gateway.capability}, body: '{"model":"demo"}',
  });
  await resolving.promise;
  await gateway.clear();
  route.resolve('PROXY ' + new URL(proxy.origin).host);
  const result = await reply;
  assert.equal(connections, 0);
  assert.equal(result.status, 401);
});
