import { isIP } from 'node:net';

// Only the desktop main process can ask Chromium to resolve Windows proxy/PAC rules.
// The backend sends origins, never headers, credentials, query strings or chat bodies.
function proxyError() {
  return Object.assign(new Error('无法使用代理设置'), { code: 'PROXY_CONFIG_ERROR' });
}

export function serveProxyResolution(child, resolveProxy) {
  child.on('message', async message => {
    if (message?.type !== 'resolve-proxy' || !Number.isSafeInteger(message.id)) return;
    let proxy = null;
    try {
      const url = new URL(message.origin);
      if (url.protocol === 'https:' && url.origin === message.origin) proxy = await resolveProxy(url.origin);
    } catch { /* Only send the failure indication over IPC. */ }
    // Capture this child, even if a logout has already started a new backend.
    if (child.connected) child.send({ type: 'proxy-result', id: message.id, proxy }, () => {});
  });
}

export function createProxyResolver(channel) {
  let sequence = 0;
  const pending = new Map();
  channel.on('message', message => {
    if (message?.type === 'proxy-result') pending.get(message.id)?.(message.proxy);
  });
  channel.once('disconnect', () => {
    for (const finish of pending.values()) finish(null);
  });
  return (origin, signal) => new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    if (!channel.connected) return reject(proxyError());
    const id = ++sequence;
    const cancel = () => finish(null);
    const timeout = setTimeout(cancel, 5000);
    function finish(proxy) {
      if (!pending.delete(id)) return;
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
      if (proxy) resolve(proxy);
      else reject(signal?.reason ?? proxyError());
    }
    pending.set(id, finish);
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      channel.send({ type: 'resolve-proxy', id, origin }, error => { if (error) cancel(); });
    } catch { cancel(); }
  });
}

function bypass(url, noProxy) {
  const host = url.hostname.replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || host === '[::]' || host === '0.0.0.0' ||
      /^127(?:\.\d+){3}$/.test(host) || /^\[::ffff:7f[\da-f]{2}:/.test(host)) return true;
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  return noProxy.toLowerCase().split(/[,;\s]+/).some(entry => {
    const match = /^(\[[^\]]+\]|[^:]+?)(?::(\d+))?$/.exec(entry);
    if (!match || (match[2] && match[2] !== port)) return false;
    const rule = match[1].replace(/\.$/, '');
    if (rule === '*' || rule === host) return true;
    if (rule.startsWith('*.')) return host.endsWith(rule.slice(1));
    const suffix = rule.replace(/^\./, '');
    return !!suffix && !isIP(host) && (host === suffix || host.endsWith('.' + suffix));
  });
}

export async function proxyFor(url, env, resolveProxy, signal) {
  const read = name => env[name.toLowerCase()]?.trim() || env[name]?.trim();
  if (bypass(url, read('NO_PROXY') || '')) return null;
  let address = (url.protocol === 'https:' && read('HTTPS_PROXY')) || read('ALL_PROXY') || read('HTTP_PROXY');
  try {
    if (!address) {
      if (!resolveProxy) return null;
      // Use only the first route. Replaying a POST on the next proxy or on
      // DIRECT can bill twice, or silently bypass a required proxy.
      const result = await resolveProxy(url.origin, signal);
      const first = result.split(';', 1)[0].trim();
      if (/^DIRECT$/i.test(first)) return null;
      const match = /^(PROXY|HTTPS|SOCKS5)\s+(\[[\da-f:]+\]|[\w.-]+):(\d{1,5})$/i.exec(first);
      if (!match || !Number(match[3])) throw proxyError();
      const scheme = match[1].toUpperCase() === 'PROXY' ? 'http' : match[1].toLowerCase();
      address = scheme + '://' + match[2] + ':' + match[3];
    }
    const proxy = new URL(address);
    if (!['http:', 'https:', 'socks5:', 'socks:'].includes(proxy.protocol) ||
        !proxy.hostname || proxy.port === '0' || proxy.search || proxy.hash ||
        (proxy.pathname && proxy.pathname !== '/')) throw proxyError();
    return proxy.href;
  } catch {
    signal?.throwIfAborted();
    throw proxyError();
  }
}

export async function gatewayNetwork(resolveProxy) {
  if (process.platform !== 'win32' && !resolveProxy) return { fetch: globalThis.fetch, cancelPending() {}, close() {} };
  // Node's bundled fetch and the npm dispatcher can have different interfaces.
  // Keep them paired, with a private pool per Auth/Relay origin, even on DIRECT.
  const { Agent, ProxyAgent, Pool, fetch } = await import('undici');
  const routes = new Map();
  const shutdown = new AbortController();
  let pending = new AbortController();
  return {
    // A session change cancels proxy lookups without aborting replies already streaming.
    cancelPending(reason) {
      pending.abort(reason);
      pending = new AbortController();
    },
    async fetch(input, init) {
      const url = new URL(input);
      const signal = AbortSignal.any([shutdown.signal, init.signal]);
      const lookup = AbortSignal.any([signal, pending.signal]);
      lookup.throwIfAborted();
      const uri = await proxyFor(url, process.env, resolveProxy, lookup);
      lookup.throwIfAborted();
      let route = routes.get(url.origin);
      if (!route || route.uri !== uri) {
        let dispatcher;
        try {
          dispatcher = uri ? new ProxyAgent({
            uri, connectTimeout: 10_000,
            // Limit waiting for the proxy's CONNECT response only. Model
            // inference may take much longer to send its first response.
            clientFactory: (origin, opts) => new Pool(origin, { ...opts, headersTimeout: 10_000 }),
          }) : new Agent();
        } catch { throw proxyError(); }
        void route?.dispatcher.close().catch(() => {});
        route = { uri, dispatcher };
        routes.set(url.origin, route);
      }
      return fetch(url, { ...init, signal, dispatcher: route.dispatcher });
    },
    async close() {
      shutdown.abort();
      await Promise.all([...routes.values()].map(({ dispatcher }) => dispatcher.destroy()));
      routes.clear();
    },
  };
}
