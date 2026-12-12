import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createMuzhiGateway } from './muzhi-gateway.mjs';

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
const close = server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });

test('Muzhi 登录后的模型和流式请求只通过随机凭据注入会话', async t => {
  const seen = [];
  const upstream = createServer(async (req, res) => {
    let body = ''; for await (const part of req) body += part;
    seen.push({ path: req.url, cookie: req.headers.cookie, auth: req.headers.authorization, body });
    if (req.url === '/api/auth/login') {
      assert.equal(req.headers.origin, origin);
      res.setHeader('set-cookie', ['other=discard; HttpOnly', 'muzhi_session=session-value; HttpOnly; Path=/']);
      res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); return;
    }
    if (req.url === '/api/v1/models') {
      res.setHeader('content-type', 'application/json'); res.end('{"models":[{"model":"fake-model"}]}'); return;
    }
    if (req.url === '/api/v1/chat/completions') {
      res.setHeader('content-type', 'text/event-stream'); res.end('data: ok\n\n'); return;
    }
    res.writeHead(404).end();
  });
  const origin = await listen(upstream);
  t.after(() => close(upstream));
  const gateway = await createMuzhiGateway({ muzhiUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true });
  t.after(() => gateway.close());
  try {
    const wrong = await fetch(`${gateway.url}/relay/chat/completions`, { method: 'POST', headers: { authorization: 'Bearer wrong' } });
    assert.equal(wrong.status, 401);
    const login = await gateway.login('example@example.test', 'example-password');
    assert.equal(login.ok, true);
    assert.deepEqual((await gateway.models()).models, [{ model: 'fake-model' }]);
    const response = await fetch(`${gateway.url}/relay/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${gateway.capability}`, 'content-type': 'application/json' }, body: '{"model":"fake-model"}' });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'data: ok\n\n');
    assert.equal(seen.length, 3);
    assert.equal(seen[1].cookie, 'muzhi_session=session-value');
    assert.equal(seen[2].cookie, 'muzhi_session=session-value');
    assert.equal(seen[2].auth, undefined);
    await gateway.clear();
    assert.equal((await fetch(`${gateway.url}/relay/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${gateway.capability}` } })).status, 401);
  } finally { /* cleanup is registered before setup can fail */ }
});

test('登录失败与无效上游不产生可用会话', async () => {
  await assert.rejects(createMuzhiGateway({ muzhiUrl: 'http://example.com', relayUrl: 'https://example.com/api/v1' }), /HTTPS/);
  const upstream = createServer((_req, res) => res.writeHead(401).end('{"error":"bad"}'));
  const origin = await listen(upstream);
  const gateway = await createMuzhiGateway({ muzhiUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true });
  try {
    assert.equal((await gateway.login('bad@example.test', 'bad')).ok, false);
    await assert.rejects(gateway.models(), /未登录/);
  } finally { await gateway.close(); await close(upstream); }
});

test('对照用路径令牌只允许模型目录和聊天，转发时带同一 Muzhi 会话', async t => {
  const upstream = createServer((req, res) => {
    if (req.url === '/api/auth/login') { res.setHeader('set-cookie', 'muzhi_session=compare-session; Path=/'); res.end('{}'); return; }
    if (req.headers.cookie !== 'muzhi_session=compare-session') { res.writeHead(401).end(); return; }
    if (req.url === '/api/v1/models') { res.setHeader('content-type', 'application/json'); res.end('{"models":[{"model":"demo"}]}'); return; }
    if (req.url === '/api/v1/chat/completions') { res.end('chat-ok'); return; }
    res.writeHead(404).end();
  });
  const origin = await listen(upstream);
  t.after(() => close(upstream));
  const gateway = await createMuzhiGateway({ muzhiUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true, allowPathCapability: true });
  t.after(() => gateway.close());
  await gateway.login('a@example.test', 'password');
  assert.ok(gateway.pathCapability);
  const base = `${gateway.url}/${gateway.pathCapability}/api/v1`;
  assert.equal((await fetch(`${base}/models`)).status, 200);
  assert.equal(await (await fetch(`${base}/chat/completions`, { method: 'POST', body: '{}' })).text(), 'chat-ok');
  assert.equal((await fetch(`${base}/other`)).status, 404);
  assert.equal((await fetch(`${gateway.url}/wrong/api/v1/models`)).status, 404);
});
