(() => {
  let prefs = { guide: true, render: true, style: 'default', suggest: true, ready: false };
  const listeners = new Set();
  function publish(next) {
    prefs = { ...next, dark: document.body.hasAttribute('data-ds-dark-theme') };
    for (const notify of listeners) notify();
  }
  new MutationObserver(() => publish(prefs)).observe(document.body, { attributeFilter: ['data-ds-dark-theme'] });
  async function call(body, signal = AbortSignal.timeout(5000)) {
    const res = await fetch('/api/zmzai.conversation', {
      method: 'POST', mode: 'same-origin', redirect: 'error', cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-zmzai-conversation': '1' },
      body: JSON.stringify(body), signal, keepalive:body.action==='dismiss',
    });
    if (!res.ok) throw Error('对话偏好不可用');
    return res.json();
  }
  let sequence = 0;
  async function request(update) {
    const id = ++sequence;
    const next = await call(update ? { action: 'save', update } : { action: 'read' });
    if (id === sequence) publish({ ...next, ready:true });
  }
  async function suggest(sessionId, turn, signal) {
    const ticket = {sessionId,turn,version:prefs.revision};
    const cancel = () => call({action:'cancel',...ticket}).catch(()=>{});
    signal.addEventListener('abort',cancel,{once:true});
    try {
      const result = await call({action:'suggest',...ticket},AbortSignal.any([signal,AbortSignal.timeout(3000)]));
      return !signal.aborted && ticket.version===prefs.revision ? result.text : '';
    } finally {
      signal.removeEventListener('abort',cancel);
    }
  }

  // Serialize Mermaid configuration changes. Cache only bounded, inert SVG strings.
  let frame, loading, pending = Promise.resolve();
  const cache = new Map();
  function prepare() {
    if (!frame) {
      frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.style.cssText = 'position:absolute;left:-10000px;top:0;width:1200px;height:800px;visibility:hidden;border:0';
      frame.src = './zm-render.html';
      loading = new Promise((resolve, reject) => {
        const timer = setTimeout(reject, 8000);
        frame.onload = () => { clearTimeout(timer); resolve(); };
        document.body.append(frame);
      });
    }
    return loading;
  }
  async function render(job) {
    await prepare();
    return new Promise((resolve, reject) => {
      const { port1, port2 } = new MessageChannel();
      const timeout = setTimeout(() => { port1.close(); reject(Error('timeout')); }, 6000);
      port1.onmessage = ({ data }) => {
        clearTimeout(timeout);
        port1.close();
        resolve(data);
      };
      frame.contentWindow.postMessage(job, '*', [port2]);
    });
  }
  let cachedChars = 0;
  const jobs = new Map();
  function diagram(code, options, signal) {
    if (code.length > 24000) return Promise.resolve({ error: true });
    const job = { code, board: options.style === 'board', dark: options.dark };
    const key = JSON.stringify(job);
    if (cache.has(key)) {
      const value = cache.get(key);
      cache.delete(key);
      cache.set(key,value);
      return Promise.resolve(value);
    }
    const existing = jobs.get(key);
    if (existing) {
      existing.clients.add(signal);
      return existing.result;
    }
    const clients = new Set([signal]);
    const result = pending.then(() => {
      if ([...clients].every(client => client?.aborted)) return null;
      return render(job);
    }).catch(() => {
      frame?.remove();
      frame = null;
      return { error: true };
    });
    pending = result.then(value => {
      jobs.delete(key);
      if (!value || value.error || value.svg.length > 500000) return;
      cache.set(key,value);
      cachedChars += key.length + value.svg.length;
      while (cache.size>64 || cachedChars>4000000) {
        const oldest=cache.keys().next().value;
        cachedChars -= oldest.length + cache.get(oldest).svg.length;
        cache.delete(oldest);
      }
    });
    jobs.set(key,{clients,result});
    return result;
  }
  window.zmConversation = {
    warm() { if (prefs.ready && prefs.render) prepare().catch(() => {}); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    read: () => prefs, request, diagram, suggest, usage:()=>call({action:'usage'}),
    diagnostic:()=>call({action:'diagnostic'}),
    async restore(sessionId,turn,endedAt,signal) {
      const version=prefs.revision;
      const result=await call({action:'restore',sessionId,turn,endedAt,version},signal);
      return !signal.aborted && version===prefs.revision ? result.text : '';
    },
    dismiss:(sessionId,turn,endedAt)=>call({action:'dismiss',sessionId,turn,endedAt}).catch(()=>{}),
  };
  request().catch(() => publish({ ...prefs, failed: true }));
})();
