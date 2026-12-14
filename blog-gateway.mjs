import { relayTools, serveMcp } from './relay-mcp.mjs';
import { assistedCatalog, VisionError, withImageDescriptions } from './vision.mjs';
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
  let cookie = null, visionCache = null;
  let tools = [], mcpCalls = 0, mcpMicros = 0;
  let address, requests = 0, activeStreams = 0;
  // A delayed 401 belongs to its originating session, never to a subsequent login.
  async function expired(active) {
    if (!active || active !== cookie) return;
    try { await clear(); } finally { onExpired(); }
  }

  async function profile() {
    const active = cookie;
    if (!active) return null;
    const response = await fetch(blog+'/api/me', {headers:{cookie:active},redirect:'error',signal:AbortSignal.timeout(6000)});
    if (!response.ok) return null;
    const {user}=await response.json();
    if (active!==cookie || !user || typeof user.email!=='string') return null;
    return {name:String(user.name||user.email.split('@')[0]).slice(0,64),email:user.email.slice(0,254)};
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
    return { availableMicros, requests, ...(tools.length || mcpCalls ? { mcpCalls, mcpMicros, tools } : {}) };
  }

  const login = (email,password) => authenticate('/api/login',{email,password});
  const exchange = (code,verifier) => authenticate('/api/desktop',{action:'exchange',code,verifier});
  async function authenticate(path, input) {
    cookie = null; visionCache = null; tools = []; mcpCalls = mcpMicros = 0;
    const response = await fetch(`${blog}${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(blog).origin },
      body: JSON.stringify(input), redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
    const cookies = response.headers.getSetCookie();
    const session = cookies.map(x => x.split(';', 1)[0]).find(x => x.startsWith('muzhi_session='));
    if (!response.ok || !session || session === 'muzhi_session=') {
      const {code}=await response.json().catch(()=>({}));
      const error=response.status===429?'登录过于频繁，请稍后重试':code==='OAUTH_ONLY'?'请通过浏览器使用 GitHub 登录':code==='EMAIL_NOT_VERIFIED'?'请先完成邮箱验证':undefined;
      return { ok:false,status:response.status,...(error?{error}:{}) };
    }
    cookie = session; requests = 0;
    try { await sessionStore?.set(session); } catch (error) { cookie = null; throw error; }
    return { ok: true };
  }
  async function clear() { cookie = null; visionCache = null; tools = []; mcpCalls = mcpMicros = 0; await sessionStore?.delete(); }
  async function models() {
    if (!cookie) throw new Error('未登录');
    const active = cookie;
    const response = await fetch(`${relay}/models`, { headers: { cookie, "x-zmzai-code-tools":"1" }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
    if (response.status === 401 && active === cookie) await clear();
    if (!response.ok) throw new Error(`Relay 模型目录请求失败：HTTP ${response.status}`);
    const catalog = await response.json();
    if (active !== cookie) throw Error('登录状态已变更');
    tools = relayTools(catalog);
    const local = assistedCatalog(catalog);
    visionCache = local === catalog ? null : (visionCache ?? new Map());
    return local;
  }
  async function restore() {
    const saved = await sessionStore?.get();
    if (!saved) return { ok: false };
    if (typeof saved !== 'string' || !/^muzhi_session=[A-Za-z0-9._~-]+$/.test(saved)) { await clear(); return { ok: false }; }
    if (cookie !== saved) visionCache = null;
    cookie = saved;
    try { return { ok: true, catalog: await models() }; }
    catch (error) { cookie = null; if (/HTTP 401$/.test(error.message)) return { ok: false }; throw error; }
  }
  async function logout() {
    const active = cookie || await sessionStore?.get();
    let ok = !active;
    try {
      if (active) {
        const response = await fetch(`${blog}/api/logout`, { method: 'POST', headers: { cookie: active, origin: new URL(blog).origin }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
        ok = response.ok;
      }
    } catch { ok = false; }
    finally { await clear(); }
    return { ok };
  }
  const server = createServer(async (req, res) => {
    try {
      if (req.url === '/relay/mcp') {
        if (!cookie || !sameToken(req.headers.authorization, 'Bearer '+capability)) return res.writeHead(401).end();
        const active = cookie;
        const controller = new AbortController();
        res.once('close',()=>{ if (!res.writableFinished) controller.abort(); });
        await serveMcp(req,res,tools,async payload=>{
          if (cookie !== active || controller.signal.aborted) throw Error('会话已结束');
          onActivity(++activeStreams);
          try {
            const response = await fetch(relay+'/mcp',{method:'POST',headers:{cookie:active,'content-type':'application/json'},
              redirect:'error',body:JSON.stringify(payload),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(55000)])});
            if (response.status === 401) await expired(active);
            if (response.ok && active === cookie) { mcpCalls++; mcpMicros += payload.priceMicros; }
            if (response.ok && active !== cookie) throw Error('会话已变更');
            return response;
          } finally { onActivity(--activeStreams); }
        });
        return;
      }
      const pathBase = pathCapability ? `/${pathCapability}/api/v1` : '';
      if (pathCapability && req.url === `${pathBase}/models` && req.method === 'GET') {
        if (!cookie) { res.writeHead(401).end(); return; }
        const catalog = await models();
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(catalog)); return;
      }
      const pathChat = pathCapability && req.url === `${pathBase}/chat/completions` && req.method === 'POST';
      const headerChat = req.url === '/relay/chat/completions' && req.method === 'POST';
      if (!pathChat && !headerChat) {
        if (onHttp && await onHttp(req, res, { login, exchange, models, url: address })) return;
        res.writeHead(404).end(); return;
      }
      if (!cookie || (headerChat && !sameToken(req.headers.authorization, `Bearer ${capability}`))) { res.writeHead(401).end(); return; }
      const active = cookie;
      onActivity(++activeStreams);
      res.once('close', () => onActivity(--activeStreams));
      const controller = new AbortController();
      res.once('close', () => { if (!res.writableFinished) controller.abort(); });
      const headers = { 'content-type': req.headers['content-type'] || 'application/json', cookie };
      const send = (body, signal) => {
        if (active !== cookie) throw new VisionError(401, '请重新登录');
        return fetch(`${relay}/chat/completions`, { method: 'POST', headers, body, duplex: 'half', redirect: 'manual', signal });
      };
      const body = visionCache ? await withImageDescriptions(req, visionCache, async payload => {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]);
        const result = await send(JSON.stringify(payload), signal);
        if (result.status === 401) await expired(active);
        if (result.ok && active === cookie) requests++;
        return result;
      }) : req;
      const response = await send(body, controller.signal);
      if (response.status === 401) await expired(active);
      if (response.ok && active === cookie) requests++;
      if (res.destroyed) { await response.body?.cancel(); return; }
      const out = { 'cache-control': 'no-store' };
      for (const name of ['content-type', 'retry-after', 'x-request-id']) { const value = response.headers.get(name); if (value) out[name] = value; }
      res.writeHead(response.status, out);
      if (response.body) Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res); else res.end();
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) { res.destroy(); return; }
      if (error instanceof VisionError) {
        res.writeHead(error.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: error.message })); return;
      }
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end('{"error":"上游连接失败"}');
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  address = `http://127.0.0.1:${server.address().port}`;
  return { url: address, capability, pathCapability, login, models, account, profile, restore, logout, clear, close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }) };
}
