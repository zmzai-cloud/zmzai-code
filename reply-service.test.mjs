import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { checkChoice, defaultReply, generateReply, readReplyStream, replyContext, replyModels, replyPayload, validSuggestion } from './reply-model.mjs';
import { createReplyService } from './reply-service.mjs';

function fixture(t) {
  const previous = process.env.ZMZAI_RELAY_GATEWAY_URL;
  const url = 'http://127.0.0.1:9876';
  process.env.ZMZAI_RELAY_GATEWAY_URL = url;
  t.after(()=>{
    if (previous === undefined) delete process.env.ZMZAI_RELAY_GATEWAY_URL;
    else process.env.ZMZAI_RELAY_GATEWAY_URL=previous;
  });
  const providers = {
    'zmzai-relay':{api:'openai-completions',baseURL:url+'/relay',models:[{id:defaultReply.model}]},
    custom:{api:'openai-completions',baseURL:url+'/custom/custom',models:[{id:defaultReply.model}]},
    other:{api:'openai-completions',baseURL:'https://example.invalid/v1',apiKeyEnv:'OTHER_KEY',models:[{id:'test'}]},
    invalid:{api:'openai-completions',baseURL:'https://example.invalid/v1',apiKeyEnv:'ZMZAI_RELAY_API_KEY',models:[{id:'bad'}]},
  };
  const ctx={settings:{describe:()=>[{ns:'llm-pi-ai',value:{providers}}]},credentials:{resolve:async ref=>({value:ref==='OTHER_KEY'?'fixture-key':null})}};
  const prefs={suggest:true,replyModel:defaultReply};
  const events = [];
  const session = {id:'main',eventAt:i=>events[i]};
  const emit = (svc,type,data)=> {
    const event = {seq:events.length,type,data};
    events.push(event);
    svc.observe(session,event);
    return event;
  };
  function add(svc,turn,provider='zmzai-relay',text='帮我比较两种缓存失效策略。') {
    emit(svc,'turn/start',{turn});
    emit(svc,'user/message',{source:{kind:'user'},content:[{type:'text',text},{type:'image',data:'PRIVATE_IMAGE'}]});
    emit(svc,'tool/result',{turn,text:'PRIVATE_LOG'});
    emit(svc,'assistant/message',{turn,message:{source:{provider,model:'main'},content:[
      {type:'reasoning',text:'PRIVATE_REASONING'},{type:'text',text:'滑动过期对热点数据更友好。'},
    ]},usage:{inputTokens:10,cacheReadTokens:5,outputTokens:8}});
    return emit(svc,'turn/end',{turn,reason:{kind:'completed'}});
  }
  return {ctx,prefs,add,session,providers};
}
const ticket = {sessionId:'main',turn:1,version:0};
const signal = new AbortController().signal;

test('自动推荐按本轮回答渠道先找 Flash，缺少时只用该轮主模型',async t=>{
  const {ctx,prefs,add,providers}=fixture(t);
  prefs.replyModel=null;
  providers.yd2={...providers.other,models:[{id:'main'},{id:'glm-5.3-flash'}]};
  const svc=createReplyService(ctx,()=>prefs,async(route,context,signal,start)=>{
    start();
    return {text:'如何检查命中率？'};
  });
  t.after(svc.reset);
  add(svc,1,'yd2');
  assert.equal(await svc.suggest(ticket,signal),'如何检查命中率？');
  providers.yd2.models=[{id:'main'}];
  add(svc,2,'yd2');
  assert.equal(await svc.suggest({...ticket,turn:2},signal),'如何检查命中率？');
  add(svc,3,'zmzai-relay');
  assert.equal(await svc.suggest({...ticket,turn:3},signal),'如何检查命中率？');
  add(svc,4,'other');
  assert.equal(await svc.suggest({...ticket,turn:4},signal),'');
  assert.deepEqual(svc.usage().filter(r=>r.kind==='suggestion').map(r=>[r.provider,r.model,r.requests]),
    [['yd2','glm-5.3-flash',1],['yd2','main',1],['zmzai-relay','glm-5.3-flash',1]]);
});

test('手选渠道仅在确认后接收本渠道最近文本，撤销后不再转发',async t=>{
  const {ctx,prefs,add}=fixture(t);
  const seen=[];
  const svc=createReplyService(ctx,()=>prefs,async(route,context,signal,start)=>{
    start();
    seen.push([route.provider,route.model,context.turns.map(x=>x.user)]);
    return {text:'怎样核对回执？'};
  });
  t.after(svc.reset);
  add(svc,1,'other','不同来源的旧内容');
  add(svc,2,'custom','第一问');
  assert.equal(await svc.suggest({...ticket,turn:2},signal),'');
  prefs.replyModel={...defaultReply,crossProvider:true};
  svc.reset();
  add(svc,3,'custom','第二问');
  assert.equal(await svc.suggest({...ticket,turn:3,version:1},signal),'怎样核对回执？');
  prefs.replyModel=defaultReply;
  svc.reset();
  add(svc,4,'custom','第三问');
  assert.equal(await svc.suggest({...ticket,turn:4,version:2},signal),'');
  assert.deepEqual(seen,[['zmzai-relay','glm-5.3-flash',['第一问','第二问']]]);
});

test('手动指定同渠道模型优先，失效后不私自换到 Flash 或主模型',async t=>{
  const {ctx,prefs,add,providers}=fixture(t);
  prefs.replyModel={provider:'custom',model:'pinned'};
  providers.custom.models.push({id:'main'},{id:'pinned'});
  const svc=createReplyService(ctx,()=>prefs,async(route,context,signal,start)=>{
    start();
    return {text:'如何复现失效？'};
  });
  t.after(svc.reset);
  add(svc,1,'custom');
  assert.equal(await svc.suggest(ticket,signal),'如何复现失效？');
  providers.custom.models.pop();
  add(svc,2,'custom');
  assert.equal(await svc.suggest({...ticket,turn:2},signal),'');
  assert.equal(svc.snapshot().unavailable,true);
  assert.deepEqual(svc.usage().filter(r=>r.kind==='suggestion').map(r=>[r.provider,r.model,r.requests]),
    [['custom','pinned',1]]);
});

test('切换同名模型不串渠道，主会话与推荐分开计量，同轮只消耗一次',async t=>{
  const {ctx,prefs,add,session}=fixture(t);
  let calls=0;
  const svc=createReplyService(ctx,()=>prefs,async(route,context,signal,start)=>{
    calls++;
    start();
    assert.equal(route.provider,defaultReply.provider);
    assert.equal(route.model,defaultReply.model);
    assert.doesNotMatch(JSON.stringify(context),/PRIVATE/);
    return {text:'哪些场景需要固定过期？',usage:{prompt_tokens:8,completion_tokens:4}};
  });
  t.after(svc.reset);
  assert.equal(await svc.suggest(ticket,signal),'');
  const end=add(svc,1);
  const results=await Promise.all([svc.suggest(ticket,signal),svc.suggest(ticket,signal)]);
  assert.deepEqual(results,['哪些场景需要固定过期？','']);
  svc.observe(session,end);
  assert.equal(await svc.suggest(ticket,signal),'');
  assert.deepEqual(svc.usage().map(r=>[r.kind,r.requests,r.input,r.output]),[['main',1,15,8],['suggestion',1,8,4]]);
  add(svc,2,'custom');
  assert.equal(await svc.suggest({...ticket,turn:2},signal),'');
  assert.equal(calls,1);
  const choices=replyModels(ctx);
  assert.deepEqual(choices.map(c=>c.provider),['zmzai-relay','custom','other']);
  assert.equal(await choices.at(-1).key(),'fixture-key');
  assert.ok(!JSON.stringify(svc.snapshot()).includes('fixture-key'));
});

test('异常、取消、禁用、过期及模型下线均不重试或改用其他模型',async t=>{
  const {ctx,prefs,add,providers}=fixture(t);
  let calls=0;
  const svc=createReplyService(ctx,()=>prefs,async(route,c,s,start)=>{
    calls++;
    start();
    if(calls===1)throw Error('offline');
    if(calls===2)return {status:'http-404',text:''};
    await once(s,'abort');
    return {text:'迟到'};
  });
  t.after(svc.reset);
  for (const turn of [1,2]) {
    add(svc,turn);
    for(let i=0;i<2;i++) assert.equal(await svc.suggest({...ticket,turn},signal),'');
  }
  assert.equal(svc.snapshot().unavailable,true);
  add(svc,3);
  const late=svc.suggest({...ticket,turn:3},signal);
  svc.reset();
  assert.equal(await late,'');
  prefs.suggest=false;
  add(svc,4);
  assert.equal(await svc.suggest({...ticket,turn:4,version:1},signal),'');
  prefs.suggest=true;
  providers['zmzai-relay'].models=[];
  add(svc,5);
  assert.equal(await svc.suggest({...ticket,turn:5,version:1},signal),'');
  assert.equal(calls,3);
});

test('最近两轮只取必要文本，更早的限制保留，切换提供商后不带旧内容',t=>{
  const {ctx,prefs,session,add}=fixture(t);
  const svc=createReplyService(ctx,()=>prefs);
  t.after(svc.reset);
  add(svc,1,'zmzai-relay','只读分析。旧的冗长请求。');
  add(svc,2,'zmzai-relay','缓存 token=PRIVATE_KEY https://example.invalid/private');
  const end=add(svc,3,'zmzai-relay','x'.repeat(3000)+'为什么缓存没命中？');
  const context=replyContext(session,end,'zmzai-relay');
  assert.equal(context.turns.length,2);
  assert.ok(context.blocked);
  assert.ok(context.turns[1].user.endsWith('缓存没命中？'));
  assert.deepEqual(context.limits,['只读分析']);
  assert.doesNotMatch(JSON.stringify(context),/PRIVATE|旧的冗长|example.invalid/);
  const next=add(svc,4,'custom');
  assert.equal(replyContext(session,next,'custom').turns.length,1);
  for(const s of ['SKIP','好的','帮我直接发布吧','请现在删除数据','执行测试吧','/run','git push','我同意授权','现在付款吧','请展示密码','我已经完成了测试']) {
    assert.equal(validSuggestion(s,context),'',s);
  }
  assert.equal(validSuggestion('回调何时生效？能举例吗？',context),'回调何时生效？');
});

test('只读问题可追问失败和条件，拒绝夹带的操作、授权及残句',()=>{
  const context={blocked:true,turns:[{user:'什么是队列？'}]};
  for(const s of ['执行失败后如何恢复？','发布前缺哪些证据？','写入失败为何提示成功？','付款回调如何去重？']) {
    assert.equal(validSuggestion(s,context),s);
  }
  for(const s of ['帮我发布后再检查？','发布前能否直接提交代码？','写入失败后改成重试？','能执行测试吗？',
    '比较问取舍：两种方案的开销有多大？','排查问原因：为什么没有记录？',
    '能不能删除记录？','删除记录吗？','我同意授权？','下一步？','什么是队列？','先把补丁合并','回调如何处理','API key 是什么？']) {
    assert.equal(validSuggestion(s,context),'',s);
  }
  for(const s of ['确认执行？','发送邮件吗？','覆盖配置吗？','提交修改吗？']) {
    assert.equal(validSuggestion(s,{turns:[]}), '', s);
  }
});

test('拒绝原因不含原始正文，工具调用和截断输出不能作为建议',()=>{
  const context={turns:[],blocked:true};
  const choice=content=>({message:{content},finish_reason:'stop'});
  for(const [s,reason] of [['','empty'],['SKIP','skip'],['建议：继续？','format'],['密码是多少？','sensitive'],
    ['请立即上线？','action'],['要修改配置吗？','restricted'],['继续？','repeat']]) {
    assert.deepEqual(checkChoice(choice(s),context),{reason});
  }
  const q=choice('还有哪些边界？');
  assert.deepEqual(checkChoice({...q,finish_reason:'length'},context),{reason:'length'});
  assert.deepEqual(checkChoice({message:{...q.message,function_call:{}}},context),{reason:'tool'});
  assert.deepEqual(checkChoice(q,context),{text:q.message.content});
});

test('仅已支持的 Relay Flash 型号请求流式输出和用量',()=>{
  const context={turns:[],limits:[]};
  const body=replyPayload({...defaultReply,effort:'minimal'},context);
  assert.equal(body.reasoning_effort,'minimal');
  assert.equal(body.max_tokens,512);
  for(const model of [defaultReply.model,'deepseek-flash','kimi-k3.2-flash']) {
    const request=replyPayload({...defaultReply,model},context);
    assert.equal(request.stream,true);
    assert.deepEqual(request.stream_options,{include_usage:true});
  }
  for(const route of [{...defaultReply,provider:'custom'},{...defaultReply,model:'other'}]) {
    const request=replyPayload(route,context);
    assert.equal(request.stream,false);
    assert.equal(request.stream_options,undefined);
  }
});

const frame=(delta,finish_reason=null)=>'data: '+JSON.stringify({choices:[{index:0,delta,finish_reason}]})+'\r\n\r\n';
const done='data: [DONE]\r\n\r\n';
test('SSE 能跨中文字符边界解析，跳过心跳和推理，读取结束标志前的用量',async()=>{
  const usage={prompt_tokens:108,completion_tokens:16};
  const raw=': ping\r\n\r\n'+frame({reasoning_content:'不要展示'})+frame({content:'断连'})+
    frame({content:'怎么办？'},'stop')+'data: '+JSON.stringify({choices:[],usage})+'\r\n\r\n'+done;
  const bytes=new TextEncoder().encode(raw);
  const body=new ReadableStream({start(c){for(const b of bytes)c.enqueue(Uint8Array.of(b));c.close();}});
  const marks=[];
  const result=await readReplyStream(body,m=>marks.push(m));
  assert.deepEqual(marks,['first','finish']);
  assert.equal(result.choices[0].message.content,'断连怎么办？');
  assert.deepEqual(result.usage,usage);
});

test('完整问句仍需正常结束，不采纳截断、混入工具和损坏的响应',async()=>{
  const q=frame({content:'断连怎么办？'});
  const stop=frame({},'stop');
  for (const [raw,reason] of [
    [q+done,'incomplete'],[q+stop,'incomplete'],[q+frame({},'length')+done,'length'],
    [q+frame({tool_calls:[{}]})+stop+done,'tool'],[q+frame({function_call:{}})+stop+done,'tool'],
    [q+'data: invalid\n\n'+stop+done,'format'],[q+stop+q+done,'format'],
    [q+'x'.repeat(262144),'oversize'],
  ]) {
    const result=await readReplyStream(new Response(raw).body);
    assert.equal(result.reason,reason);
    assert.equal(result.choices,undefined);
  }
});

test('等待 DONE 才返回，HTTP 结算尾部不阻塞输入，结束后不误取消结算',async t=>{
  const server=createServer();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const route={...defaultReply,key:async()=>'fixture',endpoint:'http://127.0.0.1:'+server.address().port};
  const controller=new AbortController();
  const pending=once(server,'request');
  let settled=false;
  const result=generateReply(route,{turns:[],limits:[]},AbortSignal.any([controller.signal,AbortSignal.timeout(2000)]))
    .finally(()=>{settled=true;});
  const [req,res]=await pending;
  req.resume();
  res.writeHead(200,{'content-type':'text/event-stream'});
  res.write(frame({content:'缺少什么证据？'},'stop'));
  await new Promise(resolve=>setTimeout(resolve,40));
  assert.equal(settled,false);
  res.write(done);
  assert.equal((await result).text,'缺少什么证据？');
  controller.abort();
  await new Promise(resolve=>setTimeout(resolve,40));
  assert.equal(res.destroyed,false);
  res.end();
});

test('收到首个完整问句后仍可取消，未结束的流不会补发或返回半成品',async t=>{
  const server=createServer();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const route={...defaultReply,key:async()=>'fixture',endpoint:'http://127.0.0.1:'+server.address().port};
  const controller=new AbortController();
  const pending=once(server,'request');
  const result=generateReply(route,{turns:[],limits:[]},controller.signal);
  const [req,res]=await pending;
  req.resume();
  const closed=once(res,'close',{signal:AbortSignal.timeout(2000)});
  res.writeHead(200,{'content-type':'text/event-stream'});
  res.write(frame({content:'要补哪些检查？'}));
  await new Promise(resolve=>setTimeout(resolve,40));
  controller.abort();
  await assert.rejects(result,{name:'AbortError'});
  await closed;
});

test('网络请求不携带工具，处理空返回及真实中止，禁止跳转和额外调用',async t=>{
  const received=[];
  const server=createServer(async(req,res)=>{
    let raw='';
    for await(const chunk of req)raw+=chunk;
    received.push(JSON.parse(raw));
    if(received.length===1) res.end(JSON.stringify({choices:[{message:{content:''}}]}));
    if(received.length===2) res.end(JSON.stringify({choices:[{message:{content:'下一步？',tool_calls:[{}]}}]}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  const route={...defaultReply,key:async()=>'fixture',endpoint:'http://127.0.0.1:'+server.address().port};
  const context={turns:[],limits:[]};
  for(let i=0;i<2;i++)assert.equal((await generateReply(route,context,signal)).text,'');
  await assert.rejects(generateReply(route,context,AbortSignal.timeout(200)),{name:'TimeoutError'});
  assert.equal(received.length,3);
  for(const body of received){
    assert.equal(body.tools,undefined);
    assert.equal(body.max_tokens,512);
    assert.equal(body.stream,true);
  }
});

test('自定义 Flash 没有档位声明时用 low，保留已有最低档位及其他模型参数',()=>{
  const build=(model,effort)=>replyPayload({provider:'yd2',model,effort},{turns:[],limits:[]});
  const flash=build(defaultReply.model);
  assert.equal(flash.reasoning_effort,'low');
  assert.equal(flash.max_tokens,512);
  assert.equal(flash.thinking,undefined);
  assert.equal(build(defaultReply.model,'minimal').reasoning_effort,'minimal');
  assert.equal(build('other').reasoning_effort,undefined);
  assert.equal(build('other').max_tokens,128);
});

test('推荐诊断只保留最后一次的状态与计数，不保留问答、错误正文或密钥',async t=>{
  const {ctx,prefs,add}=fixture(t);
  let result;
  const svc=createReplyService(ctx,()=>prefs,async(r,c,s,start)=>{
    start();
    if (!result) throw Error('PRIVATE_KEY');
    return result;
  });
  t.after(svc.reset);
  assert.equal(svc.diagnostic(),null);
  let turn=0;
  for (const [response,code] of [
    [null,'network'],[{status:'http-429',text:''},'http-429'],
    [{reason:'length',usage:{completion_tokens:512},text:''},'length'],
    [{reason:'action',text:''},'action'],[{text:'PRIVATE 问句？'},'ok'],
  ]) {
    result=response;
    add(svc,++turn,'zmzai-relay','PRIVATE 用户问题');
    await svc.suggest({...ticket,turn},signal);
    const report=svc.diagnostic();
    assert.equal(report.code,code);
    assert.equal(report.model,defaultReply.model);
    assert.equal(report.output,response?.usage?.completion_tokens);
    assert.ok(report.elapsedMs>=0);
    assert.doesNotMatch(JSON.stringify(report),/PRIVATE/);
  }
  add(svc,++turn,'custom');
  await svc.suggest({...ticket,turn},signal);
  assert.equal(svc.diagnostic().code,'consent');
});

test('推荐超时、取消和并发旧请求不会覆盖较新的结果',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {ctx,prefs,add}=fixture(t);
  let n=0;
  const svc=createReplyService(ctx,()=>prefs,async(r,c,s,start)=>{
    start();
    if (++n===3) return {text:'如何确认？'};
    await once(s,'abort');
    throw s.reason;
  });
  t.after(svc.reset);
  add(svc,1);
  const first=svc.suggest(ticket,signal);
  t.mock.timers.tick(3001);
  assert.equal(await first,'');
  assert.equal(svc.diagnostic().code,'timeout');
  add(svc,2);
  const second=svc.suggest({...ticket,turn:2},signal);
  add(svc,3);
  await svc.suggest({...ticket,turn:3},signal);
  assert.equal(await second,'');
  assert.equal(svc.diagnostic().code,'ok');
  add(svc,4);
  const fourth=svc.suggest({...ticket,turn:4},signal);
  svc.cancel({...ticket,turn:4});
  await fourth;
  assert.equal(svc.diagnostic().code,'cancelled');
});

test('恢复无需模型目录或凭据，新轮次、关闭推荐、过期请求均不能取到旧建议',async t=>{
  const {ctx,prefs,add}=fixture(t);
  let row, calls=0;
  const cache={
    save:(id,turn,time,text)=>{row={id,turn,time,text};},
    remove:id=>{if(row?.id===id)row=null;},
    restore:(id,turn,time)=>row?.id===id&&row.turn===turn&&row.time===time?row.text:'',
  };
  const generate=async()=>{calls++;return {text:'如何复验？'};};
  const svc=createReplyService(ctx,()=>prefs,generate,cache);
  t.after(svc.reset);
  add(svc,1).time=100;
  assert.equal(await svc.suggest(ticket,signal),'如何复验？');
  const reopened=createReplyService({},()=>prefs,generate,cache);
  t.after(reopened.reset);
  const req={...ticket,endedAt:100};
  assert.equal(reopened.restore(req),'如何复验？');
  assert.equal(reopened.restore({...req,version:1}),'');
  assert.equal(reopened.restore({...req,endedAt:99}),'');
  prefs.suggest=false;
  assert.equal(reopened.restore(req),'');
  prefs.suggest=true;
  assert.deepEqual(reopened.usage(),[]);
  assert.equal(reopened.diagnostic(),null);
  assert.equal(await reopened.suggest(req,signal),'');
  add(reopened,2);
  assert.equal(reopened.restore(req),'');
  assert.equal(calls,1);
});
