import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBlogGateway } from './blog-gateway.mjs';
import { apply } from './conversation-options.mjs';
import { accountSettings } from './model-settings.mjs';
import {Session} from '@deepseek-ai/dsh-session-store';
import {ArraySessionData} from '@deepseek-ai/dsh-session-data';
import {buildSessionHeader} from '@deepseek-ai/dsh-session';

function sessionData(id, history=[]) {
  const data = new ArraySessionData({header:buildSessionHeader(id), events:[...history], inheritedEventCount:0});
  return Session.fromData(data, {mode:history.length ? 'restore' : 'create'});
}
function appendTurn(session,turn) {
  const source={kind:'model',provider:'zmzai-relay',model:'main'};
  const content = text => [{type:'text',text}];
  const append={surfaceOp:'append'};
  return session.append([
    ['turn/start',{turn}],
    ['user/message',{role:'user',id:'u'+turn,source:{kind:'user'},content:content('怎样检查缓存？')},append],
    ['assistant/message',{turn,step:turn,stream:[],message:{role:'assistant',id:'a'+turn,source,
      content:content('请先检查命中率。')},usage:{inputTokens:10,outputTokens:2}},append],
    ['turn/end',{turn,reason:{kind:'completed'}}],
  ]);
}

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(),'reply-scope-'));
  const calls = [];
  let gate;
  const upstream = createServer(async (req,res)=>{
    let body='';
    for await (const chunk of req) body+=chunk;
    const payload=JSON.parse(body);
    res.setHeader('content-type','application/json');
    if (req.url==='/api/login') {
      res.setHeader('set-cookie','muzhi_session='+payload.email.split('@')[0]+'; HttpOnly');
      return res.end('{}');
    }
    if (req.url!=='/chat/completions') return res.writeHead(404).end();
    const owner=req.headers.cookie?.split('=')[1] ?? 'custom';
    calls.push({owner,model:payload.model,id:req.headers['x-request-id'],purpose:req.headers['x-zmzai-purpose']});
    if (gate) {
      const pending=gate;
      gate=undefined;
      if (pending.kind==='SSE') {
        res.setHeader('content-type','text/event-stream');
        res.write('data: '+JSON.stringify({choices:[{index:0,delta:{content:'旧账号如何验证？'}}]})+'\n\n');
      }
      pending.started.resolve();
      await pending.release.promise;
      if (pending.kind==='SSE') return res.end('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
      if (pending.kind==='offline') return res.destroy();
    }
    res.end(JSON.stringify({choices:[{message:{content:owner+' 如何复验命中率？'},finish_reason:'stop'}],
      usage:{prompt_tokens:13,completion_tokens:5}}));
  });
  upstream.listen(0,'127.0.0.1');
  await once(upstream,'listening');
  const origin='http://127.0.0.1:'+upstream.address().port;
  const env = ['ZMZAI_CUSTOM_PROVIDERS','ZMZAI_GATEWAY_PORT','ZMZAI_RELAY_GATEWAY_URL','ZMZAI_RELAY_API_KEY','ZMZAI_MODEL_HOME'];
  const saved=env.map(key=>process.env[key]);
  for (const key of env) delete process.env[key];
  const gateway=await createBlogGateway({blogUrl:origin,relayUrl:origin,allowLoopbackHttp:true});
  gateway.configureCustomProviders(JSON.stringify([{name:'custom',baseURL:origin,apiKey:'fixture'}]));
  t.after(async()=>{
    await gateway.close();
    upstream.closeAllConnections();
    upstream.close();
    env.forEach((key,i)=>{ if (saved[i]===undefined) delete process.env[key]; else process.env[key]=saved[i]; });
    await rm(home,{recursive:true,force:true});
  });
  process.env.ZMZAI_RELAY_GATEWAY_URL=gateway.url;
  process.env.ZMZAI_RELAY_API_KEY=gateway.capability;
  async function login(owner) {
    assert.ok((await gateway.login(owner+'@example.test','fixture')).ok);
    process.env.ZMZAI_MODEL_HOME=(await accountSettings(home,origin,owner)).dir;
    let handle,observe,stop;
    const providers={
      'zmzai-relay':{api:'openai-completions',baseURL:gateway.url+'/relay',models:[{id:'main'},{id:'glm-5.3-flash'}]},
      custom:{api:'openai-completions',baseURL:gateway.url+'/custom/custom',models:[{id:'fixture'}]},
    };
    await apply({
      sessionProjections:{register(){}},systemPrompt:{getSectionOrder:()=>1,section(){}},
      on(name,fn){if (name==='session/event') observe=fn;}, effect(fn){stop=fn();},
      settings:{describe:()=>[{ns:'llm-pi-ai',value:{providers}}]},
      connection:{fetch:{register(spec){handle=spec.fetch;}}},
    });
    async function send(action,params={}) {
      const result=await handle(new Request(origin+'/api/zmzai.conversation',{method:'POST',
        headers:{host:new URL(origin).host,origin,'content-type':'application/json','x-zmzai-conversation':'1'},
        body:JSON.stringify({action,...params})}));
      assert.equal(result.status,200);
      return result.json();
    }
    function deliver(session,events) {
      for (const event of events) observe(session,event);
      return {sessionId:session.id,turn:events.at(-1).data.turn,endedAt:events.at(-1).time,version:0};
    }
    return {send,deliver,stop};
  }
  function hold(kind='JSON') {
    gate={kind,started:Promise.withResolvers(),release:Promise.withResolvers()};
    return {started:gate.started.promise,release:gate.release.resolve};
  }
  return {login,calls,hold,gateway};
}

test('两个调用方同时请求、整轮重放和历史恢复只出站一次，续写仍然有效',async t=>{
  const {login,calls}=await fixture(t);
  const a=await login('first');
  const session=sessionData('same');
  const events=appendTurn(session,1);
  const ticket=a.deliver(session,events);
  const pair=await Promise.all([a.send('suggest',ticket),a.send('suggest',ticket)]);
  assert.equal(pair.filter(r=>r.text).length,1);
  await a.send('save',{update:{style:'board'}});
  a.deliver(session,structuredClone(events));
  const replay=await a.send('suggest',ticket);
  assert.equal(calls.length,1);
  assert.equal(calls[0].purpose,undefined);
  assert.equal(replay.text,'');
  const usage=await a.send('usage');
  assert.equal(usage.find(r=>r.kind==='suggestion').requestId,calls[0].id);
  assert.deepEqual(usage.map(r=>[r.kind,r.requests,r.input,r.output]),
    [['main',1,10,2],['suggestion',1,13,5]]);
  await a.stop();
  const b=await login('first');
  const restored=sessionData(session.id,events);
  b.deliver(restored,events);
  assert.equal((await b.send('suggest',ticket)).text,'');
  assert.equal((await b.send('restore',ticket)).text,'first 如何复验命中率？');
  const second=b.deliver(restored,appendTurn(restored,2));
  b.deliver(restored,events);
  assert.equal((await b.send('suggest',second)).text,'first 如何复验命中率？');
  assert.equal(calls.length,2);
  assert.ok(calls.every(c=>c.id && c.model==='glm-5.3-flash'));
  assert.notEqual(calls[0].id,calls[1].id);
  await b.stop();
});

for (const action of ['cancel','next','model','disable','offline']) test('推荐中断后，重复事件不能补发或留下缓存 · '+action,{timeout:6000},async t=>{
  const {login,calls,hold}=await fixture(t);
  const a=await login('first');
  const session=sessionData('first');
  const events=appendTurn(session,1);
  const ticket=a.deliver(session,events);
  const pause=hold(action);
  const pending=a.send('suggest',ticket);
  await pause.started;
  if (action==='offline') a.deliver(session,events);
  assert.equal((await a.send('suggest',ticket)).text,'');
  if (action==='cancel') await a.send('cancel',ticket);
  if (action==='next') a.deliver(session,appendTurn(session,2));
  if (action==='model') await a.send('save',{update:{replyModel:{provider:'zmzai-relay',model:'main'}}});
  if (action==='disable') await a.send('save',{update:{suggest:false}});
  pause.release();
  assert.equal((await pending).text,'');
  if (action==='disable') {
    const next=a.deliver(session,appendTurn(session,2));
    assert.equal((await a.send('suggest',{...next,version:1})).text,'');
    await a.send('save',{update:{suggest:true}});
  }
  const version=(await a.send('read')).revision;
  a.deliver(session,events);
  assert.equal((await a.send('suggest',{...ticket,version})).text,'');
  assert.equal((await a.send('restore',{...ticket,version})).text,'');
  assert.equal(calls.length,1);
  await a.stop();
});

test('取消旧推荐不影响已发出的普通主请求',{timeout:6000},async t=>{
  const {login,calls,hold,gateway}=await fixture(t);
  const a=await login('first');
  const pause=hold();
  const pending=fetch(gateway.url+'/relay/chat/completions',{
    method:'POST',headers:{authorization:'Bearer '+gateway.capability,'content-type':'application/json'},
    body:JSON.stringify({model:'main',messages:[{role:'user',content:'检查命中率'}]}),
  });
  await pause.started;
  const b=await login('second');
  pause.release();
  const result=await pending;
  assert.equal(result.status,200);
  assert.equal((await result.json()).choices[0].message.content,'first 如何复验命中率？');
  assert.equal(calls.length,1);
  assert.equal(gateway.diagnostics(),null);
  await a.stop();
  await b.stop();
});

for (const mode of ['JSON','SSE','custom']) test('切换登录时暂缓旧工作台销毁，迟到推荐不得返回或写入账号缓存 · '+mode,{timeout:6000},async t=>{
  const {login,calls,hold}=await fixture(t);
  const a=await login('first');
  let version=0;
  if (mode==='custom') {
    const replyModel={provider:'custom',model:'fixture',crossProvider:true};
    version=(await a.send('save',{update:{replyModel}})).revision;
  }
  const session=sessionData('same');
  const ticket={...a.deliver(session,appendTurn(session,1)),version};
  const pause=hold(mode);
  const pending=a.send('suggest',ticket);
  await pause.started;
  const b=await login('second');
  pause.release();
  assert.equal((await pending).text,'');
  assert.equal((await a.send('restore',ticket)).text,'');
  await a.stop();
  assert.equal((await b.send('restore',{...ticket,version:0})).text,'');
  assert.equal((await b.send('read')).replyModel,null);
  const fresh=sessionData(session.id);
  const next=b.deliver(fresh,appendTurn(fresh,1));
  assert.equal((await b.send('suggest',next)).text,'second 如何复验命中率？');
  assert.deepEqual(calls.map(c=>c.owner),[mode==='custom'?'custom':'first','second']);
  assert.ok(calls.every(c=>c.purpose===undefined));
  await b.stop();
});
