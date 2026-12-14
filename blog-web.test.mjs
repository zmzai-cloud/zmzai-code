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
