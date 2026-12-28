import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createBlogGateway } from './blog-gateway.mjs';

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
const close = server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });

test('ZMZAI 登录后的模型和流式请求只通过随机凭据注入会话', async t => {
  const seen = [];
  const upstream = createServer(async (req, res) => {
    let body = ''; for await (const part of req) body += part;
    seen.push({ path: req.url, cookie: req.headers.cookie, auth: req.headers.authorization, body });
    if (req.url === '/api/login') {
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
    if (req.url === '/api/me/balance') return res.end('{"availableMicros":12345}');
    res.writeHead(404).end();
  });
  const origin = await listen(upstream);
  t.after(() => close(upstream));
  const gateway = await createBlogGateway({ blogUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true });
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
    const previous = gateway.diagnostics().requestId;
    const suggestion = await fetch(gateway.url+'/relay/chat/completions',{method:'POST',
      headers:{authorization:'Bearer '+gateway.capability,'x-zmzai-purpose':'suggestion'},body:'{"model":"fake-model"}'});
    assert.equal(suggestion.status,200);
    await suggestion.text();
    assert.equal(gateway.diagnostics().requestId,previous);
    assert.equal((await gateway.account()).requests,1);
    await gateway.clear();
    assert.equal((await fetch(`${gateway.url}/relay/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${gateway.capability}` } })).status, 401);
  } finally { /* cleanup is registered before setup can fail */ }
});

test('登录失败与无效上游不产生可用会话', async () => {
  await assert.rejects(createBlogGateway({ blogUrl: 'http://example.com', relayUrl: 'https://example.com/api/v1' }), /HTTPS/);
  const upstream = createServer((_req, res) => res.writeHead(401).end('{"error":"bad"}'));
  const origin = await listen(upstream);
  const gateway = await createBlogGateway({ blogUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true });
  try {
    assert.equal((await gateway.login('bad@example.test', 'bad')).ok, false);
    await assert.rejects(gateway.models(), /未登录/);
  } finally { await gateway.close(); await close(upstream); }
});

test('ZMZAI Go：主进程换票 / 发起配对带账号 cookie；桥接续签路由只认网关能力令牌', async t => {
  const seen = [];
  const upstream = createServer((req, res) => {
    if (req.url === '/api/login') { res.setHeader('set-cookie', 'muzhi_session=go-session; Path=/'); res.end('{}'); return; }
    seen.push({ url: req.url, cookie: req.headers.cookie, auth: req.headers.authorization });
    if (req.headers.cookie !== 'muzhi_session=go-session') { res.writeHead(401).end('{"user":null}'); return; }
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/host/ticket' && req.method === 'POST') { let body = ''; req.on('data', c => { body += c; }); req.on('end', () => res.end(JSON.stringify({ ticket: 'ticket-for-' + JSON.parse(body).deviceId, expiresAt: 1 }))); return; }
    if (req.url === '/v1/pairing' && req.method === 'POST') { res.end(JSON.stringify({ secret: 's'.repeat(43), code: '482913', url: 'https://go.test/pair#v1.s', expiresAt: 1 })); return; }
    if (req.url === '/v1/hosts') { res.end(JSON.stringify({ hosts: [] })); return; }
    res.writeHead(404).end();
  });
  const origin = await listen(upstream);
  t.after(() => close(upstream));
  const previous = process.env.ZMZAI_GO_SERVER;
  process.env.ZMZAI_GO_SERVER = origin;
  t.after(() => { if (previous === undefined) delete process.env.ZMZAI_GO_SERVER; else process.env.ZMZAI_GO_SERVER = previous; });
  const gateway = await createBlogGateway({ blogUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true });
  t.after(() => gateway.close());
  await assert.rejects(gateway.mintGoTicket('dev-1'), /请先登录/);
  await gateway.login('a@example.test', 'password');

  assert.deepEqual(await gateway.mintGoTicket('dev-1'), { ticket: 'ticket-for-dev-1', expiresAt: 1 });
  const pairing = await gateway.startGoPairing('dev-1');
  assert.equal(pairing.code, '482913');
  assert.deepEqual(await gateway.goHosts(), { hosts: [] });
  assert.ok(seen.every(call => call.cookie === 'muzhi_session=go-session' && !call.auth), '对 Go 服务只用 cookie，不带能力令牌');

  // 桥接续签：Bearer 必须是 DSH 子进程持有的能力令牌；deviceId 来自查询参数。
  assert.equal((await fetch(`${gateway.url}/zmzai-go/ticket?deviceId=dev-1`)).status, 401, '无令牌');
  assert.equal((await fetch(`${gateway.url}/zmzai-go/ticket?deviceId=dev-1`, { headers: { authorization: 'Bearer wrong' } })).status, 401, '错误令牌');
  const renewed = await fetch(`${gateway.url}/zmzai-go/ticket?deviceId=dev-1`, { headers: { authorization: `Bearer ${gateway.capability}` } });
  assert.equal(renewed.status, 200);
  assert.deepEqual(await renewed.json(), { ticket: 'ticket-for-dev-1', expiresAt: 1 });
  assert.equal((await fetch(`${gateway.url}/zmzai-go/ticket`)).status, 401, '缺少 deviceId 也先过不了鉴权');
});

test('对照用路径令牌只允许模型目录和聊天，转发时带同一 ZMZAI 会话', async t => {
  const upstream = createServer((req, res) => {
    if (req.url === '/api/login') { res.setHeader('set-cookie', 'muzhi_session=compare-session; Path=/'); res.end('{}'); return; }
    if (req.headers.cookie !== 'muzhi_session=compare-session') { res.writeHead(401).end(); return; }
    if (req.url === '/api/v1/models') { res.setHeader('content-type', 'application/json'); res.end('{"models":[{"model":"demo"}]}'); return; }
    if (req.url === '/api/v1/chat/completions') { res.end('chat-ok'); return; }
    res.writeHead(404).end();
  });
  const origin = await listen(upstream);
  t.after(() => close(upstream));
  const gateway = await createBlogGateway({ blogUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true, allowPathCapability: true });
  t.after(() => gateway.close());
  await gateway.login('a@example.test', 'password');
  assert.ok(gateway.pathCapability);
  const base = `${gateway.url}/${gateway.pathCapability}/api/v1`;
  assert.equal((await fetch(`${base}/models`)).status, 200);
  assert.equal(await (await fetch(`${base}/chat/completions`, { method: 'POST', body: '{}' })).text(), 'chat-ok');
  assert.equal((await fetch(`${base}/other`)).status, 404);
  assert.equal((await fetch(`${gateway.url}/wrong/api/v1/models`)).status, 404);
});

test('GLM-5.3 历史图片由 Flash 单独读取，后续文字流和工具保持原模型，缓存随登录清除', async t => {
  const seen = [];
  let failure = false;
  const upstream = createServer(async (req, res) => {
    if (req.url.endsWith('/models')) return res.end(JSON.stringify({ models: [
      { model: 'glm-5.3', inputModalities: ['text'] },
      { model: 'glm-5.3-flash', inputModalities: ['text', 'image'] },
    ] }));
    let body = '';
    for await (const chunk of req) body += chunk;
    const data = JSON.parse(body);
    seen.push(data);
    if (data.model === 'glm-5.3-flash') {
      if (failure) return res.writeHead(503).end();
      return res.end(JSON.stringify({ choices: [{ message: { content: '蓝色圆形 73926' } }] }));
    }
    res.setHeader('content-type', 'text/event-stream');
    res.end('data: 73943\n\n');
  });
  const origin = await listen(upstream);
  const gateway = await createBlogGateway({ blogUrl: origin, relayUrl: origin, allowLoopbackHttp: true,
    sessionStore: { get: async () => 'muzhi_session=fixture', delete: async () => {} } });
  t.after(async () => { await gateway.close(); await close(upstream); });
  assert.equal((await gateway.restore()).catalog.models[0].imageReader, 'glm-5.3-flash');
  const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,YWJj' } };
  const payload = { model: 'glm-5.3', stream: true, tools: [{ type: 'function' }], messages: [
    { role: 'user', content: [image] }, { role: 'assistant', content: '73926' }, { role: 'user', content: '前面的数字加17' },
  ] };
  const send = data => fetch(gateway.url + '/relay/chat/completions', { method: 'POST',
    headers: { authorization: 'Bearer ' + gateway.capability, 'content-type': 'application/json' }, body: JSON.stringify(data) });
  for (let i = 0; i < 2; i++) assert.equal(await (await send(payload)).text(), 'data: 73943\n\n');
  assert.deepEqual(seen.map(r => r.model), ['glm-5.3-flash', 'glm-5.3', 'glm-5.3']);
  assert.equal(seen[0].messages.length, 1);
  assert.deepEqual(seen[0].messages[0].content[1], image);
  assert.equal(seen[0].tools, undefined);
  assert.doesNotMatch(JSON.stringify(seen[0]), /前面的数字/);
  assert.deepEqual(seen[1].tools, payload.tools);
  assert.equal(seen[1].stream, true);
  assert.match(seen[1].messages[0].content[0].text, /蓝色圆形/);
  assert.doesNotMatch(JSON.stringify(seen[1]), /base64/);
  await send({ ...payload, model: 'glm-5.4' });
  assert.deepEqual(seen[3].messages, payload.messages);
  await send({ ...payload, messages: payload.messages.slice(1) });
  assert.equal(seen[4].model, 'glm-5.3');
  await gateway.clear();
  await gateway.restore();
  failure = true;
  const response = await send(payload);
  assert.equal(response.status, 503);
  assert.match(await response.text(), /辅助识图（glm-5.3-flash）失败/);
  assert.deepEqual(seen.slice(5).map(r => r.model), ['glm-5.3-flash']);
});

test('原生支持图片或没有可用辅助模型时不覆盖目录', async () => {
  const { assistedCatalog } = await import('./vision.mjs');
  for (const models of [
    [{ model: 'glm-5.3', inputModalities: ['text'] }],
    ['glm-5.3', 'glm-5.3-flash'].map(model => ({ model, inputModalities: ['text', 'image'] })),
  ]) {
    const catalog = { models };
    assert.equal(assistedCatalog(catalog), catalog);
  }
});

test('历史五图比较原样转发，超限消息在任何识图付费调用前拒绝', async t => {
  const seen = [];
  const upstream = createServer(async (req, res) => {
    if (req.url.endsWith('/models')) return res.end(JSON.stringify({ models: [
      { model: 'glm-5.3', inputModalities: ['text'] },
      { model: 'glm-5.3-flash', inputModalities: ['text', 'image'] },
    ] }));
    let body = ''; for await (const chunk of req) body += chunk;
    seen.push(body);
    res.end('{}');
  });
  const origin = await listen(upstream);
  const gateway = await createBlogGateway({ blogUrl: origin, relayUrl: origin, allowLoopbackHttp: true,
    sessionStore: { get: async () => 'muzhi_session=fixture', delete: async () => {} } });
  t.after(async () => { await gateway.close(); await close(upstream); });
  await gateway.restore();
  const images = Array.from({ length: 5 }, (_, i) => ({ type: 'image_url', image_url: { url: `https://example.test/${i}` } }));
  const messages = [...images.flatMap(image => [{ role: 'user', content: [image] }, { role: 'assistant', content: '已收到' }]),
    { role: 'user', content: '比较第一张和第五张' }];
  const send = body => fetch(gateway.url + '/relay/chat/completions', { method: 'POST',
    headers: { authorization: 'Bearer ' + gateway.capability, 'content-type': 'application/json' }, body });
  const original = JSON.stringify({ model: 'native-vision', messages }, null, 2);
  assert.equal((await send(original)).status, 200);
  assert.deepEqual(seen, [original]);
  const largeMessages = [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,YWJj' } },
    { type: 'text', text: 'x'.repeat(8 * 1024 * 1024) }] }];
  const response = await send(JSON.stringify({ model: 'glm-5.3', messages: largeMessages }));
  assert.equal(response.status, 413);
  assert.match(await response.text(), /轻量续接/);
  assert.deepEqual(seen, [original]);
});

test('自定义渠道代理：纯文本模型带图先经辅助识图，凭据校验与多模态透传', async t => {
  const seen = [];
  const upstream = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const data = body ? JSON.parse(body) : {};
    seen.push({ path: req.url, auth: req.headers.authorization, model: data.model, messages: data.messages });
    if (req.url === '/api/login') { res.setHeader('set-cookie', 'muzhi_session=custom-session; Path=/'); res.end('{}'); return; }
    if (req.url.endsWith('/models')) return res.end(JSON.stringify({ models: [
      { model: 'glm-5.3', inputModalities: ['text'] },
      { model: 'glm-5.3-flash', inputModalities: ['text', 'image'] },
    ] }));
    if (data.model === 'glm-5.3-flash') return res.end(JSON.stringify({ choices: [{ message: { content: '条纹图：蓝红黄' } }] }));
    res.setHeader('content-type', 'text/event-stream');
    res.end('data: custom-ok\n\n');
  });
  const origin = await listen(upstream);
  // 自定义 provider 指向同一个测试上游（https 限制仅约束注册时的 baseURL 格式，
  // 测试用 http 上游需要 allowLoopbackHttp；注册仍校验 https——这里放行 http 便于联调，
  // 生产配置用 https）
  process.env.ZMZAI_CUSTOM_PROVIDERS = JSON.stringify([
    { name: 'yingdao', baseURL: origin, apiKey: 'custom-key', textOnlyModels: ['glm-5.3'] },
  ]);
  t.after(() => { delete process.env.ZMZAI_CUSTOM_PROVIDERS; });
  process.env.ZMZAI_VISION_TARGETS = JSON.stringify([{ target: 'glm-5.3', reader: 'glm-5.3-flash' }]);
  t.after(() => { delete process.env.ZMZAI_VISION_TARGETS; });
  const gateway = await createBlogGateway({ blogUrl: origin, relayUrl: origin, allowLoopbackHttp: true,
    sessionStore: { get: async () => 'muzhi_session=custom-session', delete: async () => {} } });
  t.after(async () => { await gateway.close(); await close(upstream); });
  await gateway.restore();
  const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,YWJj' } };
  const send = (data, path = '/custom/yingdao/chat/completions') => fetch(gateway.url + path, { method: 'POST',
    headers: { authorization: 'Bearer ' + gateway.capability, 'content-type': 'application/json' }, body: JSON.stringify(data) });
  // 凭据错误与未注册渠道
  assert.equal((await fetch(gateway.url + '/custom/yingdao/chat/completions', { method: 'POST', headers: { authorization: 'Bearer wrong' } })).status, 401);
  assert.equal((await send({ model: 'glm-5.3' }, '/custom/other/chat/completions')).status, 404);
  // 纯文本模型带图：先 flash 识图（返回 JSON 描述），再原模型收文字（SSE）
  assert.equal(await (await send({ model: 'glm-5.3', messages: [{ role: 'user', content: [image, { type: 'text', text: '看图' }] }] })).text(), 'data: custom-ok\n\n');
  // 多模态模型（textOnly 集合外）：图片原样透传（flash 请求也返回识图 JSON，断言状态即可）
  assert.equal((await send({ model: 'glm-5.3-flash', messages: [{ role: 'user', content: [image] }] })).status, 200);
  const calls = seen.filter(s => s.path === '/chat/completions');
  assert.deepEqual(calls.map(c => c.model), ['glm-5.3-flash', 'glm-5.3', 'glm-5.3-flash']);
  // 识图请求：描述指令在前、图片在后
  assert.deepEqual(calls[0].messages[0].content[1], image);
  assert.match(calls[1].messages[0].content[0].text, /条纹图/);
  assert.doesNotMatch(JSON.stringify(calls[1]), /base64/);
  assert.equal(calls[0].auth, 'Bearer custom-key');
  assert.deepEqual(calls[2].messages[0].content[0], image);
  assert.equal(calls[2].auth, 'Bearer custom-key');
  const tooLarge = await send({ model: 'glm-5.3', messages: [{ role: 'user', content: [image,
    { type: 'text', text: 'x'.repeat(8 * 1024 * 1024) }] }] });
  assert.equal(tooLarge.status, 413);
  assert.match(await tooLarge.text(), /轻量续接/);
  assert.equal(seen.filter(s => s.path === '/chat/completions').length, 3);
});

test('ZMZAI_CUSTOM_PROVIDERS 配置校验', async () => {
  const bad = [
    'not-json', 'null', JSON.stringify({ name: 'x' }),
    JSON.stringify([{ name: 'bad name', baseURL: 'https://a.example', apiKey: 'k' }]),
    JSON.stringify([{ name: 'ok', baseURL: 'http://a.example', apiKey: 'k' }]),
    JSON.stringify([{ name: 'ok', baseURL: 'https://a.example' }]),
  ];
  for (const raw of bad) {
    process.env.ZMZAI_CUSTOM_PROVIDERS = raw;
    try { await assert.rejects(createBlogGateway({ blogUrl: 'https://b.example', relayUrl: 'https://b.example/api/v1' }), Error); }
    finally { delete process.env.ZMZAI_CUSTOM_PROVIDERS; }
  }
});

test('自定义渠道纯文本模型识别 HTTPS 图片时优先用 Relay MCP analyze_image 兜底', async t => {
  const seen = [];
  let mcpCalls = 0;
  const upstream = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.url === '/api/v1/models') return res.end(JSON.stringify({
      models: [{ model: 'glm-5.3', inputModalities: ['text'] }, { model: 'glm-5.3-flash', inputModalities: ['text', 'image'] }],
      mcpTools: [{ name: 'analyze_image', priceMicros: 1250 }],
    }));
    if (req.url === '/api/v1/mcp') {
      mcpCalls++;
      const data = JSON.parse(body);
      assert.equal(data.name, 'analyze_image');
      assert.equal(data.priceMicros, 1250);
      assert.equal(data.arguments.image_source, 'https://images.example.com/a.png');
      assert.ok(typeof data.arguments.prompt === 'string' && data.arguments.prompt.length > 0);
      return res.end(JSON.stringify({ requestId: data.requestId, chargedMicros: 1250, text: 'MCP 识图：条纹图蓝红黄' }));
    }
    if (req.url === '/chat/completions') {
      const data = JSON.parse(body);
      seen.push(data);
      return res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }] }));
    }
    res.writeHead(404).end();
  });
  const origin = await listen(upstream);
  process.env.ZMZAI_CUSTOM_PROVIDERS = JSON.stringify([
    { name: 'yingdao', baseURL: origin, apiKey: 'custom-key', textOnlyModels: ['glm-5.3'] },
  ]);
  t.after(() => { delete process.env.ZMZAI_CUSTOM_PROVIDERS; });
  const gateway = await createBlogGateway({ blogUrl: origin, relayUrl: origin + '/api/v1', allowLoopbackHttp: true,
    sessionStore: { get: async () => 'muzhi_session=mcp-session', delete: async () => {} } });
  t.after(async () => { await gateway.close(); await close(upstream); });
  await gateway.restore();
  const image = { type: 'image_url', image_url: { url: 'https://images.example.com/a.png' } };
  const response = await fetch(gateway.url + '/custom/yingdao/chat/completions', { method: 'POST',
    headers: { authorization: 'Bearer ' + gateway.capability, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'glm-5.3', messages: [{ role: 'user', content: [image, { type: 'text', text: '分析' }] }] }) });
  assert.equal(response.status, 200);
  assert.equal(mcpCalls, 1);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].model, 'glm-5.3');
  assert.match(seen[0].messages[0].content[0].text, /MCP 识图：条纹图蓝红黄/);
  assert.doesNotMatch(JSON.stringify(seen[0]), /image_url/);
});
