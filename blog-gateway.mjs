import { gatewayNetwork } from './windows-proxy.mjs';
import { relayTools, serveMcp } from './relay-mcp.mjs';
import { bodyStats, createDiagnostics } from './diagnostics.mjs';
import { compactImageHistory, imageRef } from './image-history.mjs';
import { assistedCatalog, assistedModelNames, VisionError, withImageDescriptions } from './vision.mjs';
import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { validateArtifact, validArtifactLink } from './artifact-share.mjs';
import { relayModelChoices } from './relay-model-refresh.mjs';
import { omitVisualGuidance } from './visual-guidance.mjs';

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

function notify(callback, value) {
  try { Promise.resolve(callback?.(value)).catch(() => {}); } catch { /* UI failures must not interrupt chat */ }
}

function parseBody(body) {
  try { return JSON.parse(body); } catch { return null; } // Relay validates malformed requests.
}

function checkMessageSize(payload) {
  if (Array.isArray(payload?.messages) && Buffer.byteLength(JSON.stringify(payload.messages)) > 8 * 1024 * 1024) {
    throw new VisionError(413, '消息超过 8 MiB，请使用轻量续接，或减少附件、压缩图片后重试');
  }
}

export async function createBlogGateway({ blogUrl, relayUrl, resolveProxy, allowLoopbackHttp = false, allowPathCapability = false, sessionStore, onHttp, onActivity = () => {}, onExpired = () => {}, onLargeRequest, onImageHistory } = {}) {
  const blog = endpoint(blogUrl, allowLoopbackHttp);
  const relay = endpoint(relayUrl, allowLoopbackHttp);
  const goServer = endpoint(process.env.ZMZAI_GO_SERVER || 'https://go.zmzai.cloud', allowLoopbackHttp);
  const network = await gatewayNetwork(resolveProxy);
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
  let latest = null, sessionGeneration = 0, knownModels = new Set();
  // A login can change while the old workbench is still draining. Only
  // provisional suggestions are tied to this signal, never main replies.
  let suggestions = new AbortController();
  const diagnostics = () => latest?.snapshot() ?? null;
  function resetSession() {
    sessionGeneration++;
    network.cancelPending(new VisionError(401, '请重新登录'));
    suggestions.abort();
    suggestions = new AbortController();
    latest = null; knownModels.clear(); assistedNames.clear(); customVisionCache.clear();
    cookie = null; visionCache = null; tools = []; mcpCalls = mcpMicros = 0;
    notify(onImageHistory, { compacted: [], restored: [], missing: [] });
  }
  // A delayed 401 belongs to its originating session, never to a subsequent login.
  async function expired(active) {
    if (!active || active !== cookie) return;
    try { await clear(); } finally { onExpired(); }
  }

  async function profile() {
    const active = cookie;
    if (!active) return null;
    const response = await network.fetch(blog+'/api/me', {headers:{cookie:active},redirect:'error',signal:AbortSignal.timeout(6000)});
    if (!response.ok) return null;
    const {user}=await response.json();
    if (active!==cookie || !user || typeof user.email!=='string') return null;
    return {id:user.id,name:String(user.name||user.email.split('@')[0]).slice(0,64),email:user.email.slice(0,254)};
  }

  async function shareArtifact(name, bytes) {
    validateArtifact(name, bytes);
    const active = cookie;
    if (!active) throw Error('请先登录 ZMZAI 账号。');
    const response = await network.fetch(new URL('/api/code/artifacts', blog), {
      method: 'POST',
      headers: {
        cookie: active,
        'content-type': 'application/octet-stream',
        'x-code-artifact-name': encodeURIComponent(name),
      },
      body: bytes,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    }).catch(() => { throw Error('暂时无法上传产物，请检查网络后重试。'); });
    if (response.status === 401) {
      await expired(active);
      throw Error('登录已过期，请重新登录后再分享。');
    }
    if (active !== cookie) throw Error('账号已切换，请重新分享。');
    if (response.status === 413) throw Error('产物超过 8 MiB，无法分享。');
    if (response.status === 429) throw Error('已达到今天的产物分享次数。');
    if (response.status !== 201) throw Error('服务暂时无法创建分享，请稍后重试。');
    const result = await response.json().catch(() => null);
    if (!validArtifactLink(result?.url)) throw Error('服务未返回有效的分享链接。');
    return result.url;
  }
  async function account() {
    const active = cookie;
    if (!active) throw Error('请先登录');
    const response = await network.fetch(new URL('/api/me/balance', relay), {
      headers: { cookie: active }, redirect: 'manual', signal: AbortSignal.timeout(10000),
    });
    if (response.status === 401) await expired(active);
    if (!response.ok || active !== cookie) throw Error('获取余额失败');
    const { availableMicros } = await response.json();
    if (!Number.isSafeInteger(availableMicros) || availableMicros < 0) throw Error('余额格式不正确');
    return { availableMicros, requests, ...(tools.length || mcpCalls ? { mcpCalls, mcpMicros, tools } : {}) };
  }

  // ZMZAI Go：主进程代桌面插件换票 / 发起配对 / 查设备状态。账号 cookie 只在这里使用，
  // 桥接插件只拿到一次性票据，续签走本网关的 /zmzai-go/ticket（用 DSH 子进程持有的能力令牌鉴权）。
  async function goRequest(path, { method = 'GET', body } = {}) {
    const active = cookie;
    if (!active) throw Error('请先登录 ZMZAI 账号');
    const response = await fetch(new URL(path, goServer), {
      method, headers: { cookie: active, 'content-type': 'application/json' }, redirect: 'error',
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10000),
    });
    if (response.status === 401) await expired(active);
    if (!response.ok || active !== cookie) throw Error(`ZMZAI Go 服务返回 ${response.status}`);
    return response.json();
  }
  const mintGoTicket = deviceId => goRequest('/v1/host/ticket', { method: 'POST', body: { deviceId } });
  const startGoPairing = deviceId => goRequest('/v1/pairing', { method: 'POST', body: { deviceId } });
  const goHosts = () => goRequest('/v1/hosts');

  const login = (email,password) => authenticate('/api/login',{email,password});
  const exchange = (code,verifier) => authenticate('/api/desktop',{action:'exchange',code,verifier});
  async function authenticate(path, input) {
    resetSession();
    const response = await network.fetch(`${blog}${path}`, {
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
  async function clear() { resetSession(); await sessionStore?.delete(); }
  async function models({ refresh = false } = {}) {
    if (!cookie) throw new Error('未登录');
    const active = cookie;
    const response = await network.fetch(`${relay}/models`, { headers: { cookie, "x-zmzai-code-tools":"1" }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
    if (response.status === 401 && active === cookie) {
      if (refresh) await expired(active);
      else await clear();
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw Object.assign(new Error(`Relay 模型目录请求失败：HTTP ${response.status}`), { status: response.status });
    }
    const catalog = await response.json();
    if (active !== cookie) throw Error('登录状态已变更');
    const local = assistedCatalog(catalog);
    if (refresh && !relayModelChoices(local).length) return local;
    tools = relayTools(catalog);
    knownModels = new Set(Array.isArray(local?.models) ? local.models.map(m => m?.model)
      .filter(id => typeof id === 'string' && /^[a-z][a-z0-9._-]{0,95}$/i.test(id)) : []);
    assistedNames = assistedModelNames(local);
    visionCache = local === catalog ? null : (visionCache ?? new Map());
    return local;
  }
  async function restore() {
    const saved = await sessionStore?.get();
    if (!saved) return { ok: false };
    if (typeof saved !== 'string' || !/^muzhi_session=[A-Za-z0-9._~-]+$/.test(saved)) { await clear(); return { ok: false }; }
    if (cookie !== saved) resetSession();
    cookie = saved;
    try { return { ok: true, catalog: await models() }; }
    catch (error) { if (cookie === saved) resetSession(); if (error.status === 401) return { ok: false }; throw error; }
  }
  async function logout() {
    const active = cookie || await sessionStore?.get();
    let ok = !active;
    try {
      if (active) {
        const response = await network.fetch(`${blog}/api/logout`, { method: 'POST', headers: { cookie: active, origin: new URL(blog).origin }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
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
      const response = await network.fetch(`${relay}/mcp`, {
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
    let trace;
    try {
      if (req.url === '/relay/models' && req.method === 'GET') {
        if (!cookie || !sameToken(req.headers.authorization, `Bearer ${capability}`)) {
          res.writeHead(401, { 'cache-control': 'no-store' }).end();
          return;
        }
        try {
          const catalog = await models({ refresh: true });
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
            .end(JSON.stringify({ models: catalog?.models }));
        } catch {
          res.writeHead(cookie ? 502 : 401, { 'cache-control': 'no-store' }).end();
        }
        return;
      }
      if (req.url === '/relay/mcp') {
        if (!cookie || !sameToken(req.headers.authorization, 'Bearer '+capability)) return res.writeHead(401).end();
        const active = cookie;
        const controller = new AbortController();
        res.once('close',()=>{ if (!res.writableFinished) controller.abort(); });
        await serveMcp(req,res,tools,async payload=>{
          if (cookie !== active || controller.signal.aborted) throw Error('会话已结束');
          onActivity(++activeStreams);
          try {
            const response = await network.fetch(relay+'/mcp',{method:'POST',headers:{cookie:active,'content-type':'application/json'},
              redirect:'error',body:JSON.stringify(payload),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(55000)])});
            if (response.status === 401) await expired(active);
            if (response.ok && active === cookie) { mcpCalls++; mcpMicros += payload.priceMicros; }
            if (response.ok && active !== cookie) throw Error('会话已变更');
            return response;
          } finally { onActivity(--activeStreams); }
        });
        return;
      }
      if (req.url.startsWith('/zmzai-go/ticket') && req.method === 'GET') {
        // 桥接插件续签票据：用 DSH 子进程持有的网关能力令牌鉴权，真实 cookie 不出主进程。
        if (!sameToken(req.headers.authorization, 'Bearer '+capability)) return res.writeHead(401).end();
        const deviceId = new URL(req.url, 'http://x').searchParams.get('deviceId') ?? '';
        try {
          const issued = await mintGoTicket(deviceId);
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(issued));
        } catch (error) {
          res.writeHead(/登录/.test(error.message) ? 401 : 502, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'ticket-unavailable', message: error.message }));
        }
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
      const suggestion = !pathChat && req.headers['x-zmzai-purpose'] === 'suggestion';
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
        const signal = suggestion ? AbortSignal.any([controller.signal,suggestions.signal]) : controller.signal;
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
          let raw = Buffer.concat(chunks);
          if (req.headers['x-zmzai-internal'] === '1') {
            const payload = JSON.parse(raw.toString());
            if (omitVisualGuidance(payload)) raw = Buffer.from(JSON.stringify(payload));
          }
          if (raw.includes('image_url')) {
            const payload = JSON.parse(raw.toString());
            if (needsVision(payload?.model)) {
              checkMessageSize(payload);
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
        const response = await forward(body, signal);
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
      const generation = sessionGeneration;
      const current = () => active === cookie && generation === sessionGeneration;
      // Pin the latest by arrival, not completion. Late responses only mutate their own trace.
      trace = createDiagnostics();
      if (!suggestion) latest = trace;
      onActivity(++activeStreams);
      res.once('close', () => onActivity(--activeStreams));
      const controller = new AbortController();
      const signal = suggestion ? AbortSignal.any([controller.signal,suggestions.signal]) : controller.signal;
      res.once('close', () => {
        if (!res.writableFinished) { trace.finish('cancelled'); controller.abort(); }
      });
      const headers = { 'content-type': req.headers['content-type'] || 'application/json', cookie };
      const send = async (body, payload, signal) => {
        if (!current()) throw new VisionError(401, '请重新登录');
        signal.throwIfAborted();
        const stats = bodyStats(body, payload);
        trace.prepare(knownModels.has(payload?.model) ? payload.model : null, stats);
        if (stats.bodyBytes >= 4 * 1024 * 1024 || stats.imageCount >= 4) notify(onLargeRequest, { ...stats });
        checkMessageSize(payload);
        const id = trace.send();
        const response = await network.fetch(`${relay}/chat/completions`, { method: 'POST',
          headers: { ...headers, 'x-request-id': id }, body, redirect: 'manual', signal });
        if (res.destroyed) { await response.body?.cancel(); throw new Error('请求已取消'); }
        res.setHeader('x-request-id', trace.headers(response));
        if (response.status === 401 && current()) await expired(active);
        if (response.ok && current() && !suggestion) requests++;
        return response;
      };
      const chunks = []; let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 64 * 1024 * 1024) throw new VisionError(413, '请求过大，请使用轻量续接，或减少附件、压缩图片后重试');
        chunks.push(chunk);
      }
      if (!current()) throw new VisionError(401, '请重新登录');
      let body = Buffer.concat(chunks).toString();
      chunks.length = 0;
      let payload = parseBody(body);
      checkMessageSize(payload);
      if (headerChat && req.headers['x-zmzai-internal'] === '1' && omitVisualGuidance(payload)) {
        body = JSON.stringify(payload);
      }
      const { messages, compacted, restored, missing } = compactImageHistory(payload?.messages ?? [], { descriptions: visionCache });
      if (latest === trace) notify(onImageHistory, { compacted: [...compacted], restored: [...restored], missing: [...missing] });
      if (missing.length) throw new VisionError(400, '未找到要恢复的历史图片，请重新上传原图');
      if (compacted.length) {
        payload.messages = messages;
        body = JSON.stringify(payload);
      }
      if (visionCache && assistedNames.has(payload?.model)) {
        const rewritten = await withImageDescriptions(body, assistedNames, visionCache, async reader => {
          const url = reader.messages[0].content.find(part => part.type === 'image_url')?.image_url?.url;
          if (restored.length && url && restored.includes(imageRef(url))) {
            throw new VisionError(400, '历史图片的识图缓存已失效，请重新上传原图');
          }
          return send(JSON.stringify(reader), reader, AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]));
        });
        if (rewritten !== body) { body = rewritten; payload = parseBody(body); }
      }
      const response = await send(body, payload, signal);
      if (res.destroyed) { await response.body?.cancel(); return; }
      const out = { 'cache-control': 'no-store' };
      for (const name of ['content-type', 'retry-after']) { const value = response.headers.get(name); if (value) out[name] = value; }
      res.writeHead(response.status, out);
      res.once('finish', () => trace.finish(response.ok ? 'done' : 'error'));
      if (response.body) Readable.fromWeb(response.body)
        .on('data', chunk => trace.chunk(chunk))
        .on('error', () => { trace.finish('error'); res.destroy(); }).pipe(res);
      else res.end();
    } catch (error) {
      if (trace) {
        const status = error instanceof VisionError ? error.status : 502;
        if (res.destroyed) trace.finish('cancelled');
        else trace.finish(status === 413 && trace.snapshot().phase === 'preparing' ? 'rejected' : 'error', status);
        if (!res.headersSent && !res.destroyed) res.setHeader('x-request-id', trace.snapshot().requestId);
      }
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
  async function close() {
    resetSession();
    server.closeAllConnections();
    await Promise.all([new Promise(resolve => server.close(resolve)), network.close()]);
  }
  return { url: address, capability, pathCapability, login, models, account, profile, shareArtifact, diagnostics, configureCustomProviders, restore, logout, clear, mintGoTicket, startGoPairing, goHosts, close };
}
