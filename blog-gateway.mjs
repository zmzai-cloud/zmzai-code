import { relayTools, serveMcp } from './relay-mcp.mjs';
import { assistedCatalog, assistedModelNames, VisionError, withImageDescriptions } from './vision.mjs';
import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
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

// 自定义 provider 代理注册（ZMZAI_CUSTOM_PROVIDERS，JSON）：
//   [{"name":"yingdao","baseURL":"https://newapi.example/v1","apiKey":"sk-...","textOnlyModels":["glm-5.3"]}]
// 注册后网关暴露 /custom/<name>/chat/completions：转发到上游并执行与 Relay 同源的辅助识图。
// textOnlyModels 声明该 provider 上游确为纯文本的模型——请求带图时先经 reader 识图再转发，
// 避免上游 400（content.type 只收 text）。密钥仅驻留本进程内存。
function parseCustomProviders(raw, allowLoopbackHttp) {
  if (!raw) return new Map();
  let list;
  try { list = JSON.parse(raw); } catch { throw new Error('ZMZAI_CUSTOM_PROVIDERS 不是有效 JSON'); }
  if (!Array.isArray(list)) throw new Error('ZMZAI_CUSTOM_PROVIDERS 必须是数组');
  const registry = new Map();
  for (const item of list) {
    const name = typeof item?.name === 'string' ? item.name.trim() : '';
    const baseURL = typeof item?.baseURL === 'string' ? item.baseURL.trim().replace(/\/$/, '') : '';
    const apiKey = typeof item?.apiKey === 'string' ? item.apiKey : '';
    if (!/^[a-z0-9_-]{1,32}$/i.test(name)) throw new Error(`自定义 provider 名称非法: ${name}`);
    const httpsOk = /^https:\/\//.test(baseURL);
    const loopbackOk = allowLoopbackHttp && /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(baseURL);
    if (!httpsOk && !loopbackOk) throw new Error(`自定义 provider ${name} 的 baseURL 必须是 HTTPS`);
    if (!apiKey) throw new Error(`自定义 provider ${name} 缺少 apiKey`);
    const textOnly = new Set(Array.isArray(item.textOnlyModels) ? item.textOnlyModels.filter(m => typeof m === 'string') : []);
    registry.set(name, { baseURL, apiKey, textOnly });
  }
  return registry;
}

export async function createBlogGateway({ blogUrl, relayUrl, allowLoopbackHttp = false, allowPathCapability = false, sessionStore, onHttp, onActivity = () => {}, onExpired = () => {} } = {}) {
  const blog = endpoint(blogUrl, allowLoopbackHttp);
  const relay = endpoint(relayUrl, allowLoopbackHttp);
  const capability = randomBytes(32).toString('hex');
  const pathCapability = allowPathCapability ? randomBytes(32).toString('hex') : undefined;
  let customProviders = parseCustomProviders(process.env.ZMZAI_CUSTOM_PROVIDERS, allowLoopbackHttp);
  function configureCustomProviders(raw) {
    customProviders = parseCustomProviders(raw, allowLoopbackHttp);
    customVisionCache.clear();
  }
  const customVisionCache = new Map();
  let cookie = null, visionCache = null;
  let tools = [], mcpCalls = 0, mcpMicros = 0;
  let address, requests = 0, activeStreams = 0, assistedNames = new Set();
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
    return {id:user.id,name:String(user.name||user.email.split('@')[0]).slice(0,64),email:user.email.slice(0,254)};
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
    assistedNames = assistedModelNames(local);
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
  // 自定义渠道的辅助识图优先走 Relay 的付费 MCP analyze_image（按次扣用户钱包，
  // 需要已登录且该工具在目录里开放）；仅支持公开 HTTPS 图片链接。不可用或失败
  // 时由调用方回退该渠道自己的多模态 reader 模型。
  async function relayAnalyzeImage(imageSource, prompt, active, signal) {
    const tool = tools.find(t => t.name === 'analyze_image');
    if (!tool || !/^https:\/\//i.test(imageSource) || !active) return null;
    try {
      const response = await fetch(`${relay}/mcp`, {
        method: 'POST', headers: { cookie: active, 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'analyze_image', requestId: randomUUID(), priceMicros: tool.priceMicros,
          arguments: { image_source: imageSource, prompt },
        }),
        redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(55000)]),
      });
      if (response.status === 401) await expired(active);
      if (!response.ok || active !== cookie) return null;
      mcpCalls++; mcpMicros += tool.priceMicros;
      const data = await response.json().catch(() => null);
      return typeof data?.text === 'string' && data.text.trim() ? data.text.trim() : null;
    } catch { return null; }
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
      // 自定义 provider 代理：/custom/<name>/chat/completions（仅注册过的 provider）。
      // 与 Relay 路径同构：textOnly 模型的带图请求先经辅助识图（reader 为该 provider
      // 目录中多模态的模型，由 vision.mjs 的 targets 声明），再转发上游。
      const customMatch = req.method === 'POST' ? /^\/custom\/([a-z0-9_-]{1,32})\/chat\/completions$/i.exec(req.url ?? '') : null;
      if (customMatch && !pathChat && !headerChat) {
        const provider = customProviders.get(customMatch[1]);
        if (!provider) { res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"未注册的自定义渠道"}'); return; }
        if (!cookie || !sameToken(req.headers.authorization, `Bearer ${capability}`)) { res.writeHead(401).end(); return; }
        onActivity(++activeStreams);
        res.once('close', () => onActivity(--activeStreams));
        const controller = new AbortController();
        res.once('close', () => { if (!res.writableFinished) controller.abort(); });
        const forward = (body, signal) => fetch(`${provider.baseURL}/chat/completions`, {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` },
          body, duplex: 'half', redirect: 'error', signal,
        });
        // provider 声明为纯文本的模型走识图链（目录 assisted 集合与 textOnlyModels 的并集）
        const needsVision = model => provider.textOnly.has(model) || assistedNames.has(model);
        let body = req;
        try {
          const chunks = []; let size = 0;
          for await (const chunk of req) { size += chunk.length; if (size > 64 * 1024 * 1024) throw new VisionError(413, '请求过大，请减少图片数量或压缩图片'); chunks.push(chunk); }
          const raw = Buffer.concat(chunks);
          if (raw.includes('image_url')) {
            const payload = JSON.parse(raw.toString());
            if (needsVision(payload?.model)) {
              body = await withImageDescriptions(raw.toString(), new Set([payload.model]), customVisionCache, async visionPayload => {
                const content = visionPayload?.messages?.[0]?.content;
                const part = Array.isArray(content) ? content.find(b => b?.type === 'image_url') : undefined;
                const prompt = Array.isArray(content) ? (content.find(b => b?.type === 'text')?.text ?? '') : '';
                const imageUrl = part?.image_url?.url;
                if (typeof imageUrl === 'string') {
                  const described = await relayAnalyzeImage(imageUrl, prompt, cookie, controller.signal);
                  if (described) return new Response(JSON.stringify({
                    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: described } }],
                  }), { status: 200, headers: { 'content-type': 'application/json' } });
                }
                // MCP 不可用（未登录、非 HTTPS 链接或调用失败）：回退该 provider 的 reader 模型
                return forward(JSON.stringify(visionPayload), AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]));
              });
            } else body = raw;
          } else body = raw;
        } catch (error) {
          if (res.destroyed) return;
          if (error instanceof VisionError) { res.writeHead(error.status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: error.message })); return; }
          res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":"请求体不是有效的 JSON"}'); return;
        }
        const response = await forward(body, controller.signal);
        if (res.destroyed) { await response.body?.cancel(); return; }
        const out = { 'cache-control': 'no-store' };
        for (const name of ['content-type', 'retry-after', 'x-request-id']) { const value = response.headers.get(name); if (value) out[name] = value; }
        res.writeHead(response.status, out);
        if (response.body) Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res); else res.end();
        return;
      }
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
      let body = req;
      if (visionCache) {
        const chunks = []; let size = 0;
        for await (const chunk of req) { size += chunk.length; if (size > 64 * 1024 * 1024) throw new VisionError(413, '请求过大，请减少图片数量或压缩图片'); chunks.push(chunk); }
        body = await withImageDescriptions(Buffer.concat(chunks).toString(), assistedNames, visionCache, async payload => {
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]);
          const result = await send(JSON.stringify(payload), signal);
          if (result.status === 401) await expired(active);
          if (result.ok && active === cookie) requests++;
          return result;
        });
      }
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
  // 自定义 provider 代理需要稳定端口（用户在 DSH 设置里把 provider baseURL 指向
  // http://127.0.0.1:<port>/custom/<name>）——ZMZAI_GATEWAY_PORT 指定固定端口；
  // 未指定（或被占用）时回退随机端口，Relay 路径不受影响。
  const fixedPort = Number(process.env.ZMZAI_GATEWAY_PORT);
  const listenPort = Number.isInteger(fixedPort) && fixedPort > 0 && fixedPort < 65536 ? fixedPort : 0;
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(listenPort, '127.0.0.1', resolve); });
  } catch (error) {
    if (!listenPort) throw error;
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  }
  address = `http://127.0.0.1:${server.address().port}`;
  return { url: address, capability, pathCapability, login, models, account, profile, configureCustomProviders, restore, logout, clear, close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }) };
}
