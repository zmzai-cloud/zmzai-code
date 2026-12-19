import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createBlogGateway } from './blog-gateway.mjs';
import { imageRef } from './image-history.mjs';

const image = n => ({ type: 'image_url', image_url: { url: `data:image/png;base64,QUJ${n}` } });
const message = content => ({ role: 'user', content });

async function setup(t, reply, options = {}) {
  const calls = [];
  const server = createServer(async (req, res) => {
    if (req.url === '/models') return res.end(JSON.stringify({ models: [
      { model: 'glm-5.3' }, { model: 'glm-5.3-flash', inputModalities: ['image'] }, { model: 'demo' },
    ] }));
    if (req.url === '/api/login') return res.setHeader('set-cookie', 'muzhi_session=private-session').end('{}');
    if (req.url !== '/chat/completions') return res.writeHead(404).end();
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    calls.push({ id: req.headers['x-request-id'], bytes: body.length, payload: JSON.parse(body) });
    reply(res, calls.length);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const gateway = await createBlogGateway({ blogUrl: origin, relayUrl: origin, allowLoopbackHttp: true,
    sessionStore: { get: async () => 'muzhi_session=private-session', async set() {}, async delete() {} }, ...options });
  t.after(async () => {
    await gateway.close();
    await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
  });
  await gateway.restore();
  const send = (messages = [], model = 'demo', signal) => fetch(gateway.url + '/relay/chat/completions', {
    method: 'POST', signal, headers: { authorization: `Bearer ${gateway.capability}`, 'x-request-id': 'private-inbound' },
    body: JSON.stringify({ model, messages }),
  });
  return { gateway, calls, send };
}

test('统计实际 UTF-8 负载及首个完整 data 事件，忽略心跳；回传 Relay UUID，不缓存内容', async t => {
  const echoed = randomUUID(), warnings = [];
  let relay;
  const { gateway, calls, send } = await setup(t, res => {
    relay = res;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': echoed });
    res.write(': private-heartbeat\r\n\r\nda');
  }, { onLargeRequest: stats => warnings.push(stats) });
  const images = [image(0), image(1), image(2), { type: 'image_url', image_url: { url: 'https://private.example/秘密' } }];
  const response = await send([message([{ type: 'text', text: '绝密正文' }, ...images])]);
  assert.match(calls[0].id, /^[a-f0-9-]{36}$/);
  assert.equal(response.headers.get('x-request-id'), echoed);
  assert.equal(gateway.diagnostics().firstEventMs, null);
  assert.equal(gateway.diagnostics().phase, 'streaming');
  relay.end('ta: private-answer\r\n\r\n');
  assert.equal(await response.text(), ': private-heartbeat\r\n\r\ndata: private-answer\r\n\r\n');
  const stats = { bodyBytes: calls[0].bytes, imageCount: 4,
    imageBytes: images.reduce((n, part) => n + Buffer.byteLength(JSON.stringify(part)), 0) };
  assert.deepEqual(warnings, [stats]);
  const record = gateway.diagnostics();
  const { firstEventMs, headersMs, totalMs } = record;
  assert.ok(Number.isInteger(headersMs) && Number.isInteger(firstEventMs) && headersMs <= firstEventMs && firstEventMs <= totalMs);
  assert.deepEqual(record, { ...stats, model: 'demo', requestId: echoed, status: 200, phase: 'done', errorPhase: null,
    uploadMs: null, headersMs, firstEventMs, totalMs });
  record.model = 'tampered';
  assert.equal(gateway.diagnostics().model, 'demo');
});

test('错误响应不泄漏模型、伪造标识或正文，过期清空', async t => {
  const { gateway, calls, send } = await setup(t, (res, n) => res.writeHead(n === 1 ? 429 : 401,
    { 'x-request-id': 'private-upstream' }).end('private-error'));
  const response = await send([], '/Users/private-address');
  assert.equal(response.headers.get('x-request-id'), calls[0].id);
  assert.equal(await response.text(), 'private-error');
  assert.equal(gateway.diagnostics().status, 429);
  assert.equal(gateway.diagnostics().errorPhase, 'waiting');
  assert.equal(gateway.diagnostics().phase, 'error');
  assert.equal(gateway.diagnostics().model, null);
  assert.doesNotMatch(JSON.stringify(gateway.diagnostics()), /private/);
  assert.equal((await send()).status, 401);
  assert.equal(gateway.diagnostics(), null);
});

test('较慢旧请求不覆盖新诊断，同 cookie 重新登录后旧 401 不污染状态', async t => {
  const slow = Promise.withResolvers(), stale = Promise.withResolvers();
  const { gateway, calls, send } = await setup(t, (res, n) => {
    if (n === 1) slow.resolve(res);
    else if (n === 3) stale.resolve(res);
    else res.end('OK');
  });
  const first = send();
  const old = await slow.promise;
  await (await send()).text();
  old.end('old');
  await (await first).text();
  assert.equal(gateway.diagnostics().requestId, calls[1].id);
  const last = send();
  const late = await stale.promise;
  await gateway.login('demo', 'password');
  assert.equal(gateway.diagnostics(), null);
  late.writeHead(401).end();
  await (await last).text();
  assert.equal(gateway.diagnostics(), null);
  assert.equal((await send()).status, 200);
  await gateway.clear();
  assert.equal(gateway.diagnostics(), null);
});

test('等待时取消会中断上游并记录取消阶段', async t => {
  const started = Promise.withResolvers(), stopped = Promise.withResolvers();
  const { gateway, send } = await setup(t, res => {
    res.once('close', stopped.resolve);
    started.resolve();
  });
  const controller = new AbortController();
  const request = send([], 'demo', controller.signal);
  await started.promise;
  controller.abort();
  await assert.rejects(request, { name: 'AbortError' });
  await stopped.promise;
  assert.equal(gateway.diagnostics().phase, 'cancelled');
  assert.equal(gateway.diagnostics().errorPhase, 'waiting');
});

test('流中断记录 streaming 错误而非客户端取消', async t => {
  let relay;
  const { gateway, send } = await setup(t, res => {
    relay = res;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: first\n\n');
  });
  const response = await send();
  const body = response.text();
  relay.destroy();
  await assert.rejects(body);
  assert.equal(gateway.diagnostics().phase, 'error');
  assert.equal(gateway.diagnostics().status, 200);
  assert.equal(gateway.diagnostics().errorPhase, 'streaming');
  assert.ok(Number.isInteger(gateway.diagnostics().firstEventMs));
});

test('仅统计最终模型实际负载，辅助识图独立编号，压缩优先复用既有识图记录', async t => {
  const history = [];
  const { gateway, calls, send } = await setup(t, res => res.end(JSON.stringify({ choices: [{ message: { content: '私人识图结果' } }] })),
    { onImageHistory: value => history.push(value) });
  await (await send([message([image(0)])], 'glm-5.3')).text();
  assert.notEqual(calls[0].id, calls[1].id);
  assert.equal(gateway.diagnostics().requestId, calls[1].id);
  assert.equal(gateway.diagnostics().bodyBytes, calls[1].bytes);
  assert.equal(gateway.diagnostics().imageCount, 0);
  const messages = [0, 1, 2, 3, 4].flatMap(n => [message([image(n)]), { role: 'assistant', content: 'OK' }]);
  await (await send([...messages, message('继续')])).text();
  assert.equal(gateway.diagnostics().imageCount, 2);
  assert.equal(history.at(-1).compacted.length, 3);
  assert.match(calls.at(-1).payload.messages[0].content[0].text, /私人识图结果/);
  const ref = imageRef(image(0).image_url.url);
  await (await send([...messages, message(`恢复图片 ${ref}`)])).text();
  assert.equal(gateway.diagnostics().imageCount, 3);
  assert.deepEqual(history.at(-1).restored, [ref]);
  assert.doesNotMatch(JSON.stringify(gateway.diagnostics()), /私人|img-/);
  const missing = await send([message(`恢复图片 ${ref}`)]);
  assert.equal(missing.status, 400);
  assert.match(await missing.text(), /重新上传/);
  assert.equal(calls.length, 4);
  assert.deepEqual(history.at(-1).missing, [ref]);
  await gateway.clear();
  assert.deepEqual(history.at(-1), { compacted: [], restored: [], missing: [] });
});

test('最终消息超过 8 MiB 在本地拒绝，诊断与提示不包含正文', async t => {
  const warnings = [];
  const { gateway, calls, send } = await setup(t, res => res.end(), { onLargeRequest: stats => warnings.push(stats) });
  const response = await send([message('a'.repeat(8 * 1024 * 1024))]);
  assert.equal(response.status, 413);
  assert.match(await response.text(), /轻量续接/);
  assert.equal(calls.length, 0);
  const record = gateway.diagnostics();
  assert.equal(record.phase, 'rejected');
  assert.equal(record.status, 413);
  assert.equal(record.errorPhase, 'preparing');
  assert.equal(record.headersMs, null);
  assert.deepEqual(warnings, [{ bodyBytes: record.bodyBytes, imageCount: 0, imageBytes: 0 }]);
});
