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

export async function createMuzhiGateway({ muzhiUrl, relayUrl, allowLoopbackHttp = false, allowPathCapability = false, sessionStore, onHttp } = {}) {
  const muzhi = endpoint(muzhiUrl, allowLoopbackHttp);
  const relay = endpoint(relayUrl, allowLoopbackHttp);
  const capability = randomBytes(32).toString('hex');
  const pathCapability = allowPathCapability ? randomBytes(32).toString('hex') : undefined;
  let cookie = null;
  let address;

  async function login(email, password) {
    cookie = null;
    const response = await fetch(`${muzhi}/api/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(muzhi).origin },
      body: JSON.stringify({ email, password }), redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
    const cookies = response.headers.getSetCookie();
    const session = cookies.map(x => x.split(';', 1)[0]).find(x => x.startsWith('muzhi_session='));
    if (!response.ok || !session || session === 'muzhi_session=') return { ok: false, status: response.status };
    cookie = session;
    try { await sessionStore?.set(session); } catch (error) { cookie = null; throw error; }
    return { ok: true };
  }
  async function clear() { cookie = null; await sessionStore?.delete(); }
  async function models() {
    if (!cookie) throw new Error('未登录');
    const response = await fetch(`${relay}/models`, { headers: { cookie }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
    if (response.status === 401) await clear();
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
        const response = await fetch(`${muzhi}/api/auth/logout`, { method: 'POST', headers: { cookie: active, origin: new URL(muzhi).origin }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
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
      const headers = { 'content-type': req.headers['content-type'] || 'application/json', cookie };
      const response = await fetch(`${relay}/chat/completions`, { method: 'POST', headers, body: req, duplex: 'half', redirect: 'manual' });
      if (response.status === 401) await clear();
      const out = { 'cache-control': 'no-store' };
      for (const name of ['content-type', 'retry-after', 'x-request-id']) { const value = response.headers.get(name); if (value) out[name] = value; }
      res.writeHead(response.status, out);
      if (response.body) Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res); else res.end();
    } catch {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
      res.end('{"error":"上游连接失败"}');
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  address = `http://127.0.0.1:${server.address().port}`;
  return { url: address, capability, pathCapability, login, models, restore, logout, clear, close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }) };
}
