import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createMuzhiGateway } from './muzhi-gateway.mjs';

function memoryStore() { let value = null; return { async get() { return value }, async set(v) { value = v }, async delete() { value = null } }; }
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));

test('登录存储会话，重启验证后恢复，退出撤销并删除', async t => {
  let logoutCookie;
  const upstream = createServer((req, res) => {
    if (req.url === '/api/auth/login') { res.setHeader('set-cookie', 'muzhi_session=valid; HttpOnly'); res.end('{}'); return; }
    if (req.url === '/api/v1/models' && req.headers.cookie === 'muzhi_session=valid') { res.setHeader('content-type', 'application/json'); res.end('{"models":[{"model":"demo"}]}'); return; }
    if (req.url === '/api/auth/logout') { logoutCookie = req.headers.cookie; res.end('{}'); return; }
    res.writeHead(401).end();
  });
  const origin = await listen(upstream);
  t.after(() => new Promise(r => { upstream.closeAllConnections(); upstream.close(r); }));
  const store = memoryStore();
  const options = { muzhiUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true, sessionStore: store };
  const first = await createMuzhiGateway(options);
  await first.login('x@example.test', 'password');
  assert.equal(await store.get(), 'muzhi_session=valid');
  await first.close();
  const second = await createMuzhiGateway(options); t.after(() => second.close());
  assert.equal((await second.restore()).ok, true);
  assert.equal((await second.models()).models[0].model, 'demo');
  assert.equal((await second.logout()).ok, true);
  assert.equal(logoutCookie, 'muzhi_session=valid');
  assert.equal(await store.get(), null);
  await assert.rejects(second.models(), /未登录/);
});

test('恢复时仅认证失败删除会话；网络故障保留以便重试', async t => {
  let status = 401;
  const upstream = createServer((_req, res) => res.writeHead(status).end());
  const origin = await listen(upstream);
  t.after(() => new Promise(r => { upstream.closeAllConnections(); upstream.close(r); }));
  const store = memoryStore(); await store.set('muzhi_session=expired');
  const gateway = await createMuzhiGateway({ muzhiUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true, sessionStore: store });
  t.after(() => gateway.close());
  assert.equal((await gateway.restore()).ok, false);
  assert.equal(await store.get(), null);
  await store.set('muzhi_session=temporary'); status = 503;
  await assert.rejects(gateway.restore(), /503/);
  assert.equal(await store.get(), 'muzhi_session=temporary');
});

test('远端登出失败仍清除本地并返回未确认', async t => {
  const upstream = createServer((_req, res) => res.writeHead(503).end());
  const origin = await listen(upstream);
  t.after(() => new Promise(r => { upstream.closeAllConnections(); upstream.close(r); }));
  const store = memoryStore(); await store.set('muzhi_session=valid');
  const gateway = await createMuzhiGateway({ muzhiUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true, sessionStore: store });
  t.after(() => gateway.close());
  assert.equal((await gateway.logout()).ok, false);
  assert.equal(await store.get(), null);
});
