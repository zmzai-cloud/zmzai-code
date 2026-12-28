// Evaluation process only. Observe the real outbound fetch rather than the
// loopback proxy. Never retain URLs, headers, body contents or socket details.
import { channel } from 'node:diagnostics_channel';

// Compute each interval per sample. Medians of adjacent stages do not add.
export function replyTimingSummary(rows) {
  const intervals = {
    '主回复结束 → 推荐请求':r=>r.before,
    '推荐请求 → 创建外发请求':r=>r.relay?.created,
    '创建外发请求 → 发完请求体':r=>r.relay?.sent-r.relay?.created,
    '发完请求体 → 收到响应头':r=>r.relay?.headers-r.relay?.sent,
    '收到响应头 → 首个数据块':r=>r.relay?.chunk-r.relay?.headers,
    '首个数据块 → 正文首字':r=>r.first-r.relay?.chunk,
    '正文首字 → 接收完成':r=>r.ms-r.first,
    '接收完成 → 灰字可见':r=>r.visible-r.before-r.ms,
    '主回复结束 → 正文首字':r=>r.before+r.first,
    '主回复结束 → 灰字可见':r=>r.visible,
  };
  return Object.fromEntries(Object.entries(intervals).map(([name,get])=>{
    const values=rows.map(get).filter(Number.isFinite).sort((a,b)=>a-b);
    const rank=q=>values[Math.ceil(q*values.length)-1]??null;
    return [name,{n:values.length,p50:rank(.5),p95:rank(.95)}];
  }));
}

export function observeRelay(endpoint) {
  const {origin,pathname} = new URL(endpoint);
  const seen = new WeakSet();
  const tracked = new WeakMap();
  const listeners = [];
  let pending;
  function listen(name, handler) {
    const topic=channel('undici:'+name);
    topic.subscribe(handler);
    listeners.push(()=>topic.unsubscribe(handler));
  }
  listen('request:create',({request})=>{
    if (!pending || String(request.origin)!==origin || request.path!==pathname) return;
    tracked.set(request,pending);
    pending.times.created=pending.elapsed();
    pending=undefined;
  });
  listen('client:sendHeaders',({request,socket})=>{
    // A preceding catalog request may have established the same connection.
    if (String(request.origin)!==origin || !socket) return;
    const sample=tracked.get(request);
    if (sample) {
      sample.times.reused=seen.has(socket);
      sample.times.send=sample.elapsed();
    }
    seen.add(socket);
  });
  for (const [name,key] of [['bodySent','sent'],['headers','headers'],['bodyChunkReceived','chunk']]) {
    listen('request:'+name,({request,response})=>{
      const sample=tracked.get(request);
      if (!sample || sample.times[key]!==undefined) return;
      sample.times[key]=sample.elapsed();
      if (key==='headers' && Array.isArray(response?.headers)) {
        sample.times.serverTiming=response.headers.some((field,i)=>i%2===0 && String(field).toLowerCase()==='server-timing');
      }
    });
  }
  return {
    begin(start=performance.now()) {
      const times={};
      pending={times,elapsed:()=>Math.round(performance.now()-start)};
      return times;
    },
    close() {
      pending=undefined;
      for (const unsubscribe of listeners) unsubscribe();
    },
  };
}
