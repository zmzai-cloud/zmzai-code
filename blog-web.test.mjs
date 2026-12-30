import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createBlogGateway } from './blog-gateway.mjs';
import { createLoginHandler } from './blog-web.mjs';

test('浏览器登录只接受本地来源和一次性令牌，返回启动入口而不暴露会话', async t => {
  const upstream = createServer((req, res) => {
    if (req.url === '/api/login') { res.setHeader('set-cookie', 'muzhi_session=private-cookie; Path=/; HttpOnly'); res.end('{}'); return; }
    if (req.url === '/api/v1/models') { res.setHeader('content-type', 'application/json'); res.end('{"models":[{"model":"demo"}]}'); return; }
    res.writeHead(404).end();
  });
  await new Promise(r => upstream.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { upstream.closeAllConnections(); upstream.close(r); }));
  const origin = `http://127.0.0.1:${upstream.address().port}`;
  let started = 0;
  const handler = createLoginHandler({ token: 'test-token', start: async catalog => { started++; assert.equal(catalog.models[0].model, 'demo'); return 'http://127.0.0.1:9999/?token=example'; } });
  const gateway = await createBlogGateway({ blogUrl: origin, relayUrl: `${origin}/api/v1`, allowLoopbackHttp: true, onHttp: handler });
  t.after(() => gateway.close());
  const loginPage = await (await fetch(gateway.url)).text();
  assert.match(loginPage, /ZMZAI Code/);
  assert.match(loginPage, /用户登录/);
  const options = { method: 'POST', headers: { 'content-type': 'application/json', origin: gateway.url, 'x-login-token': 'test-token' }, body: JSON.stringify({ email: 'a@example.test', password: 'secret' }) };
  assert.equal((await fetch(`${gateway.url}/login`, { ...options, headers: { ...options.headers, origin: 'http://evil.test' } })).status, 403);
  assert.equal((await fetch(`${gateway.url}/login`, { ...options, headers: { ...options.headers, 'x-login-token': 'wrong' } })).status, 403);
  const response = await fetch(`${gateway.url}/login`, options);
  assert.equal(response.status, 200);
  const result = await response.text();
  assert.equal(JSON.parse(result).nextUrl, 'http://127.0.0.1:9999/?token=example');
  assert.equal(result.includes('private-cookie'), false);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(started, 1);
});

test('会话过期重新签发一次性票据，旧票据不可重用',async t=>{
  const handler=createLoginHandler({token:'first',start:async()=>'ok'});
  const g=await createBlogGateway({blogUrl:'https://example.test',relayUrl:'https://example.test/api/v1',onHttp:handler});
  t.after(()=>g.close());
  const ticket=handler.renew();
  assert.notEqual(ticket,'first');assert.ok(ticket.length>=40);
  const send=key=>fetch(g.url+'/login',{method:'POST',headers:{origin:g.url,'x-login-token':key,'content-type':'application/json'},body:'{}'});
  assert.equal((await send('first')).status,403);
  assert.equal((await send(ticket)).status,502);
});

test('桌面浏览器登录绑定本地端口和 PKCE，拒绝错误凭据和重复回调', async t => {
  const { createHash } = await import('node:crypto');
  let target, started = 0;
  const code = 'a'.repeat(43);
  const upstream = createServer(async (req, res) => {
    if (req.url === '/api/desktop') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const input = JSON.parse(body);
      const challenge = createHash('sha256').update(input.verifier).digest('base64url');
      if (input.action !== 'exchange' || input.code !== code || challenge !== target.searchParams.get('challenge')) {
        res.writeHead(401).end('{}');
        return;
      }
      res.setHeader('set-cookie', 'muzhi_session=desktop-secret; Path=/; HttpOnly');
      res.end('{"ok":true}');
      return;
    }
    if (req.url === '/api/v1/models' && req.headers.cookie === 'muzhi_session=desktop-secret') {
      res.setHeader('content-type', 'application/json');
      res.end('{"models":[{"model":"demo"}]}');
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise(r => upstream.listen(0, '127.0.0.1', r));
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  const origin = 'http://127.0.0.1:' + upstream.address().port;
  const handler = createLoginHandler({
    token: 'ticket',
    openBrowser: url => { target = new URL(url, origin); },
    start: async () => { started++; },
  });
  const gateway = await createBlogGateway({ blogUrl: origin, relayUrl: origin + "/api/v1", allowLoopbackHttp: true, onHttp: handler });
  t.after(() => gateway.close());
  const begin = await fetch(gateway.url + '/browser', {
    method: 'POST', headers: { origin: gateway.url, 'x-login-token': 'ticket', 'content-type': 'application/json' }, body: '{}',
  });
  assert.equal(begin.status, 200);
  assert.equal(target.pathname, '/desktop');
  assert.equal(target.searchParams.get('port'), new URL(gateway.url).port);
  assert.equal(target.searchParams.has('verifier'), false);
  const callback = value => fetch(gateway.url + '/desktop/callback?code=' + value);
  assert.equal((await callback('b'.repeat(43))).status, 401);
  assert.equal(started, 0);
  const success = await callback(code);
  assert.equal(success.status, 200);
  assert.equal(success.headers.get('set-cookie'), null);
  assert.doesNotMatch(await success.text(), /desktop-secret/);
  assert.equal((await callback(code)).status, 400);
  assert.equal(started, 1);
});

for (const browser of [false, true]) {
  test(`${browser ? '浏览器回调' : '邮箱登录'}区分认证、模型列表、账号信息和启动故障，允许重试且不回显私密信息`, async t => {
    let fault;
    const upstream = createServer((req, res) => {
      req.resume();
      if (req.url === '/api/login' || req.url === '/api/desktop') {
        if (fault === 'auth-reset') return res.destroy();
        if (fault === 'auth-reject') return res.writeHead(401).end('{"error":"PRIVATE"}');
        if (fault === 'auth-down') return res.writeHead(503).end('PRIVATE');
        if (fault === 'auth-no-session') return res.end('{"ok":true}');
        if (fault === 'auth-redirect') return res.writeHead(302, { location: 'https://PRIVATE.invalid/' }).end();
        res.setHeader('set-cookie', 'muzhi_session=PRIVATE; HttpOnly');
        return res.end('{}');
      }
      if (req.url !== '/api/v1/models' || req.headers.cookie !== 'muzhi_session=PRIVATE') return res.writeHead(404).end();
      if (fault === 'relay-reset') return res.destroy();
      if (fault === 'relay-down') return res.writeHead(503).end('PRIVATE');
      if (fault === 'relay-expired') return res.writeHead(401).end('PRIVATE');
      if (fault === 'empty-catalog') return res.end('{"models":[]}');
      if (fault === 'missing-catalog') return res.end('{"error":"PRIVATE"}');
      if (fault === 'bad-catalog') return res.end('<script>PRIVATE</script>');
      res.end('{"models":[{"model":"demo"}]}');
    });
    await new Promise(r => upstream.listen(0, '127.0.0.1', r));
    t.after(() => { upstream.closeAllConnections(); upstream.close(); });
    const origin = 'http://127.0.0.1:' + upstream.address().port;
    const handler = createLoginHandler({
      token: 'ticket', openBrowser() {},
      start() {
        if (fault === 'profile-timeout') throw Object.assign(new Error('PRIVATE'), {
          code: 'ACCOUNT_PROFILE_FAILED', cause: new DOMException('PRIVATE', 'TimeoutError'),
        });
        if (fault === 'profile') throw Object.assign(new Error('PRIVATE'), { code: 'ACCOUNT_PROFILE_FAILED' });
        if (fault === 'startup') throw new Error('PRIVATE');
        return 'http://127.0.0.1:9999/';
      },
    });
    const gateway = await createBlogGateway({
      blogUrl: origin, relayUrl: origin + '/api/v1', allowLoopbackHttp: true,
      onHttp(req, res, services) {
        // 模拟连接超时和代理错误，避免真实超时等待或更改系统代理。
        if (fault === 'auth-timeout') services.login = services.exchange = () => { throw new DOMException('PRIVATE', 'TimeoutError'); };
        if (fault === 'auth-proxy') services.login = services.exchange = () => { throw Object.assign(new Error('PRIVATE'), { code: 'PROXY_CONFIG_ERROR' }); };
        if (fault === 'relay-timeout' || fault === 'proxy') services.models = () => {
          const code = fault === 'proxy' ? 'PROXY_CONFIG_ERROR' : 'UND_ERR_CONNECT_TIMEOUT';
          throw new TypeError('PRIVATE', { cause: Object.assign(new Error('PRIVATE'), { code }) });
        };
        return handler(req, res, services);
      },
    });
    t.after(() => gateway.close());
    const submit = async () => {
      const response = await fetch(gateway.url + (browser ? '/browser' : '/login'), {
        method: 'POST', headers: { origin: gateway.url, 'x-login-token': 'ticket', 'content-type': 'application/json' },
        body: browser ? '{}' : '{"email":"user@example.test","password":"PRIVATE"}',
      });
      if (!browser) return response;
      assert.equal(response.status, 200);
      return fetch(gateway.url + '/desktop/callback?code=' + 'a'.repeat(43));
    };
    for (const [name, expected, status = 502] of [
      ['auth-reset', /登录服务.*网络.*代理/],
      ['auth-timeout', /登录服务.*超时/],
      ['auth-proxy', /登录服务.*代理配置/],
      ['auth-reject', browser ? /授权已失效/ : /账号和密码/, 401],
      ['auth-down', /登录服务.*503/],
      ['auth-no-session', /登录服务.*会话/],
      ['auth-redirect', /登录服务.*302.*网络.*代理/],
      ['relay-reset', /账号已验证.*Relay.*模型列表.*网络.*代理/],
      ['relay-timeout', /账号已验证.*Relay.*模型列表.*超时/],
      ['proxy', /账号已验证.*Relay.*代理配置/],
      ['relay-down', /账号已验证.*Relay.*503/],
      ['relay-expired', /Relay.*401.*重新登录/],
      ['missing-catalog', /Relay.*模型列表.*格式/],
      ['empty-catalog', /Relay.*可用模型/],
      ['bad-catalog', /Relay.*模型列表.*格式/],
      ['profile-timeout', /账号信息.*超时/],
      ['profile', /账号信息.*重新登录/],
      ['startup', /工作台.*启动/],
    ]) await t.test(name, async () => {
      fault = name;
      const response = await submit();
      const message = browser ? await response.text() : (await response.json()).error;
      assert.equal(response.status, status, name);
      assert.doesNotMatch(message, /PRIVATE|user@example|<script>|UND_ERR|PROXY_CONFIG/);
      assert.match(message, expected, name);
    });
    fault = null;
    assert.equal((await submit()).status, 200);
  });
}
