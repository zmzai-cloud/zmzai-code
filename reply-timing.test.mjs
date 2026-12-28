import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { observeRelay, replyTimingSummary } from './scripts/reply-timing.mjs';

test('按每题时间差计算分位数，缺失的观测不按零处理',()=>{
  const summary=replyTimingSummary([
    {relay:{sent:4,headers:120},before:60,first:180,visible:365},
    {relay:{sent:100,headers:124},before:50,first:135,visible:207},
    {relay:{sent:10,headers:130},before:70},
  ]);
  assert.deepEqual(summary['发完请求体 → 收到响应头'],{n:3,p50:116,p95:120});
  assert.deepEqual(summary['主回复结束 → 灰字可见'],{n:2,p50:207,p95:365});
  assert.deepEqual(summary['收到响应头 → 首个数据块'],{n:0,p50:null,p95:null});
});

test('推荐计时只跟踪指定路径，区分连接复用且不保存内容，停止后移除监听',async t=>{
  const server=createServer(async(req,res)=>{
    for await (const chunk of req) void chunk;
    res.writeHead(200,{'server-timing':'private;dur=5','content-type':'text/event-stream'});
    res.write('data: private\n\n');
    res.end('data: [DONE]\n\n');
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const base='http://127.0.0.1:'+server.address().port;
  const probe=observeRelay(base+'/chat/completions');
  const post=async path=>{
    const res=await fetch(base+path,{method:'POST',headers:{authorization:'private'},body:'private'});
    await res.text();
    await new Promise(resolve=>setImmediate(resolve));
  };
  try {
    const first=probe.begin();
    await post('/chat/completions');
    assert.equal(first.reused,false);
    const times=probe.begin();
    await post('/other');
    assert.deepEqual(times,{});
    await post('/chat/completions');
    assert.equal(times.reused,true);
    assert.equal(times.serverTiming,true);
    const marks=['created','send','sent','headers','chunk'].map(k=>times[k]);
    assert.ok(marks.every(Number.isFinite));
    assert.deepEqual(marks,marks.slice().sort((a,b)=>a-b));
    assert.doesNotMatch(JSON.stringify(times),/private|127\.0\.0\.1|chat/);
  } finally { probe.close(); }
  const ignored=probe.begin();
  await post('/chat/completions');
  assert.deepEqual(ignored,{});
});
