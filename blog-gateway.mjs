import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';

function endpoint(value, allowLoopbackHttp) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash) throw new Error('上游地址不能包含凭据或查询参数');
  if (url.protocol !== 'https:' && !(allowLoopbackHttp && url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) throw new Error('上游地址必须使用 HTTPS');
  return url.toString().replace(/\/$/, '');
}
function sameToken(actual, expected) {
  const a = Buffer.from(actual || ''), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function createBlogGateway({ blogUrl, relayUrl, allowLoopbackHttp = false, allowPathCapability = false, sessionStore, onHttp, onActivity = () => {}, onExpired = () => {} } = {}) {
  const blog = endpoint(blogUrl, allowLoopbackHttp);
  const relay = endpoint(relayUrl, allowLoopbackHttp);
  const capability = randomBytes(32).toString('hex');
  const pathCapability = allowPathCapability ? randomBytes(32).toString('hex') : undefined;
  let cookie = null;
  let address, requests = 0, activeStreams = 0;
  // A delayed 401 belongs to its originating session, never to a subsequent login.
  async function expired(active) {
    if (!active || active !== cookie) return;
    try { await clear(); } finally { onExpired(); }
  }

  async function account() {
    const active = cookie;
    if (!active) throw Error('请先登录');
    const response = await fetch(new URL('/api/me/balance', relay), {
      headers: { cookie: active }, redirect: 'manual', signal: AbortSignal.timeout(10000),
    });
    if (response.status === 401) await expired(active);
    if (!response.ok || active !== cookie) throw Error('获取余额失败');
    const { availableMicros } = await response.json();
    if (!Number.isSafeInteger(availableMicros) || availableMicros < 0) throw Error('余额格式不正确');
    return { availableMicros, requests };
  }

  async function login(email, password) {
    cookie = null;
    const response = await fetch(`${blog}/api/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(blog).origin },
      body: JSON.stringify({ email, password }), redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
    const cookies = response.headers.getSetCookie();
    const session = cookies.map(x => x.split(';', 1)[0]).find(x => x.startsWith('muzhi_session='));
    if (!response.ok || !session || session === 'muzhi_session=') return { ok: false, status: response.status };
    cookie = session; requests = 0;
    try { await sessionStore?.set(session); } catch (error) { cookie = null; throw error; }
    return { ok: true };
  }
  async function clear() { cookie = null; await sessionStore?.delete(); }
  async function models() {
    if (!cookie) throw new Error('未登录');
    const active = cookie;
    const response = await fetch(`${relay}/models`, { headers: { cookie }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
    if (response.status === 401 && active === cookie) await clear();
    if (!response.ok) throw new Error(`Relay 模型目录请求失败：HTTP ${response.status}`);
    return response.json();
  }
  async function restore() {
    const saved = await sessionStore?.get();
    if (!saved) return { ok: false };
    if (typeof saved !== 'string' || !/^muzhi_session=[A-Za-z0-9._~-]+$/.test(saved)) { await clear(); return { ok: false }; }
    cookie = saved;
    try { return { ok: true, catalog: await models() }; }
    catch (error) { cookie = null; if (/HTTP 401$/.test(error.message)) return { ok: false }; throw error; }
  }
  async function logout() {
    const active = cookie || await sessionStore?.get();
    let ok = !active;
    try {
      if (active) {
        const response = await fetch(`${blog}/api/auth/logout`, { method: 'POST', headers: { cookie: active, origin: new URL(blog).origin }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
        ok = response.ok;
      }
    } catch { ok = false; }
    finally { await clear(); }
    return { ok };
  }
  const server = createServer(async (req, res) => {
    try {
      const pathBase = pathCapability ? `/${pathCapability}/api/v1` : '';
      if (pathCapability && req.url === `${pathBase}/models` && req.method === 'GET') {
        if (!cookie) { res.writeHead(401).end(); return; }
        const catalog = await models();
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(catalog)); return;
      }
      const pathChat = pathCapability && req.url === `${pathBase}/chat/completions` && req.method === 'POST';
      const headerChat = req.url === '/relay/chat/completions' && req.method === 'POST';
      if (!pathChat && !headerChat) {
        if (onHttp && await onHttp(req, res, { login, models, url: address })) return;
        res.writeHead(404).end(); return;
      }
      if (!cookie || (headerChat && !sameToken(req.headers.authorization, `Bearer ${capability}`))) { res.writeHead(401).end(); return; }
      const active = cookie;
      onActivity(++activeStreams);
      res.once('close', () => onActivity(--activeStreams));
      const controller = new AbortController();
      res.once('close', () => { if (!res.writableFinished) controller.abort(); });
      const headers = { 'content-type': req.headers['content-type'] || 'application/json', cookie };
      const response = await fetch(`${relay}/chat/completions`, { method: 'POST', headers, body: req, duplex: 'half', redirect: 'manual', signal: controller.signal });
      if (response.status === 401) await expired(active);
      if (response.ok && active === cookie) requests++;
      if (res.destroyed) { await response.body?.cancel(); return; }
      const out = { 'cache-control': 'no-store' };
      for (const name of ['content-type', 'retry-after', 'x-request-id']) { const value = response.headers.get(name); if (value) out[name] = value; }
      res.writeHead(response.status, out);
      if (response.body) Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res); else res.end();
    } catch {
      if (res.destroyed) return;
      if (res.headersSent) { res.destroy(); return; }
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end('{"error":"上游连接失败"}');
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  address = `http://127.0.0.1:${server.address().port}`;
  return { url: address, capability, pathCapability, login, models, account, restore, logout, clear, close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }) };
}
