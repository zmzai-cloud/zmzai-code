import { defaultReply, generateReply, replyContext, replyModels } from './reply-model.mjs';

const same = (a,b) => a.provider===b?.provider && a.model===b?.model;
const count = n => Number.isSafeInteger(n) && n>=0;

export function createReplyService(ctx, read, generate=generateReply) {
  const current = new Map(), usage = new Map();
  let revision = 0, unavailable = false;
  function measure(kind,route) {
    const {provider,model} = route;
    const key = JSON.stringify([kind,provider,model]);
    if (!usage.has(key)) usage.set(key,{kind,provider,model,requests:0,metered:0,input:0,output:0});
    return usage.get(key);
  }
  function meter(row,input,output) {
    if (count(input) && count(output)) {
      row.metered++;
      row.input += input;
      row.output += output;
    }
  }
  function forget(id) {
    const item = current.get(id);
    if (!item) return;
    current.delete(id);
    clearTimeout(item.timer);
    item.abort.abort();
  }
  function reset() {
    for (const [id,item] of current) {
      if (item.end) forget(id);
      else item.enabled=false;
    }
    revision++;
    unavailable = false;
  }
  function observe(session,event) {
    if (!session || ['subagent','side'].includes(session.header?.origin)) return;
    const {type,data} = event;
    const id = session.id;
    if (type==='turn/start') {
      forget(id);
      if (current.size>=128) forget(current.keys().next().value);
      current.set(id,{turn:data.turn,enabled:read().suggest,abort:new AbortController()});
      return;
    }
    const item = current.get(id);
    if (type==='assistant/message' && data.message?.source?.model) {
      if (!item || item.end) return;
      // The completed answer owns the route, even if the model picker has moved on.
      const {provider,model} = data.message.source;
      item.source = {provider,model};
      const row = measure('main',data.message.source);
      row.requests++;
      const u = data.usage;
      if (count(u?.inputTokens)) meter(row,u.inputTokens+(u.cacheReadTokens??0)+(u.cacheWriteTokens??0),u.outputTokens);
    }
    if (!item || item.end || type!=='turn/end' || item.turn!==data.turn) return;
    if (!item.enabled || (data.reason?.kind??data.reason)!=='completed') return forget(id);
    // Only an observed live turn may issue a ticket. History reads never grant one.
    item.end = event;
    item.session = session;
    item.deadline = performance.now()+3000;
    item.timer = setTimeout(()=>forget(id),3000);
    item.timer.unref();
  }
  function snapshot() {
    const models = replyModels(ctx).map(({provider,model,label})=>({provider,model,label}));
    const selected = read().replyModel;
    return { ...read(), models, revision, unavailable: unavailable || !!selected && !models.some(m=>same(m,selected)) };
  }
  async function suggest({sessionId,turn,version},signal) {
    const item = current.get(sessionId);
    if (!item?.end || item.turn!==turn || item.used || version!==revision || !read().suggest ||
        performance.now()>=item.deadline) return '';
    item.used = true;
    const routes = replyModels(ctx);
    const selected = read().replyModel;
    const route = selected ? routes.find(m=>same(m,selected))
      : routes.find(m=>m.provider===item.source?.provider && m.model===defaultReply.model)
        ?? routes.find(m=>same(m,item.source));
    const source = item.source?.provider;
    if (!source || !route || (source!==route.provider && !selected?.crossProvider)) {
      forget(sessionId);
      return '';
    }
    // Even with consent, never pull earlier turns from a different source channel.
    const context = replyContext(item.session,item.end,source);
    if (!context) { forget(sessionId); return ''; }
    let row, requestNumber;
    try {
      const result = await generate(route,context,AbortSignal.any([signal,item.abort.signal]),()=>{
        row = measure('suggestion',route);
        requestNumber = ++row.requests;
        row.last = Date.now();
        delete row.requestId;
      });
      if (row) {
        meter(row,result.usage?.prompt_tokens,result.usage?.completion_tokens);
        if (requestNumber===row.requests && /^[a-f0-9-]{36}$/i.test(result.requestId)) row.requestId = result.requestId;
      }
      if (signal.aborted || current.get(sessionId)!==item || performance.now()>=item.deadline) return '';
      unavailable = ['http-401','http-403','http-404','http-400'].includes(result.status);
      return result.text;
    } catch {
      return '';
    } finally {
      if (current.get(sessionId)===item) forget(sessionId);
    }
  }
  function cancel({sessionId,turn}) {
    if (current.get(sessionId)?.turn===turn) forget(sessionId);
  }
  return { observe, reset, snapshot, suggest, cancel, usage:()=>Array.from(usage.values()) };
}
