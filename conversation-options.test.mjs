import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, replyProjection, visualGuidance } from './conversation-options.mjs';
import { zmReplyController } from './scripts/suggested-reply.cjs';
import { defaultReply } from './reply-model.mjs';

test('视觉引导限定最终答复的开头与事实边界，给格式约束和内部任务让位', () => {
  assert.match(visualGuidance, /第一行.*```mermaid/);
  assert.match(visualGuidance, /不确定.*通用/);
  assert.match(visualGuidance, /用户和项目.*优先/);
  for (const task of ['工具参数','结构化输出','内部子任务','压缩摘要','推荐回复']) {
    assert.ok(visualGuidance.includes(task), task);
  }
});

test('对话偏好仅接受本机工作台请求，视觉引导独立于图表渲染，重启后仍生效', async t => {
  const home = await mkdtemp(join(tmpdir(), 'zm-options-'));
  const original = process.env.ZMZAI_MODEL_HOME;
  process.env.ZMZAI_MODEL_HOME = home;
  t.after(async () => {
    if (original === undefined) delete process.env.ZMZAI_MODEL_HOME;
    else process.env.ZMZAI_MODEL_HOME = original;
    await rm(home,{recursive:true,force:true});
  });
  let handler, section;
  const ctx = {
    sessionProjections:{register(){}}, emit(){}, on(){},effect(){},settings:{describe:()=>[]},
    connection:{fetch:{register(spec){ handler = spec.fetch; }}},
    systemPrompt:{getSectionOrder:()=>100,section(spec){section = spec;}},
    agentPresets:{presetForSession:s=>s.preset,defaultId:'standard'},
  };
  const origin = 'http://127.0.0.1:3333';
  const send = (update,from=origin) => handler(new Request(origin+'/api/zmzai.conversation',{
    method:'POST',headers:{host:'127.0.0.1:3333',origin:from,'content-type':'application/json','x-zmzai-conversation':'1'},
    body:JSON.stringify(update?{action:'save',update}:{action:'read'}),
  }));
  const prompt = (preset,origin) => section.text({agent:{session:{preset,header:{origin}}}});
  await apply(ctx);
  const defaults={guide:true,render:true,style:'default',suggest:true,replyModel:null,models:[],revision:0,unavailable:false};
  assert.deepEqual(await (await send()).json(),defaults);
  assert.equal((await send({replyModel:{provider:'fake',model:'not-live'}})).status,400);
  assert.equal((await send({suggest:false},'https://outside.invalid')).status,403);
  assert.equal((await send({style:'invalid'})).status,400);
  assert.equal((await send({render:false,style:'board'})).status,200);
  for (const preset of ['standard','zmzai-repair']) {
    assert.equal(prompt(preset),visualGuidance);
    for (const origin of ['subagent','side']) assert.equal(prompt(preset,origin),'');
  }
  assert.equal(prompt('internal'),'');
  assert.equal(section.text({}),'');
  assert.equal(section.text({agent:{}}),'');
  assert.equal((await send({guide:false,render:true,suggest:false})).status,200);
  await apply(ctx);
  assert.deepEqual(await (await send()).json(),{...defaults,guide:false,render:true,style:'board',suggest:false});
  const first=process.env.ZMZAI_MODEL_HOME;
  ctx.settings.describe=()=>[{ns:'llm-pi-ai',value:{providers:{
    local:{api:'openai-completions',apiKeyEnv:'EXAMPLE_KEY',baseURL:'https://example.invalid',models:[{id:'second'}]},
  }}}];
  const choice={provider:'local',model:'second'};
  assert.equal((await send({replyModel:choice})).status,200);
  const second=await mkdtemp(join(tmpdir(),'zm-other-account-'));
  t.after(()=>rm(second,{recursive:true,force:true}));
  process.env.ZMZAI_MODEL_HOME=second;
  await apply(ctx);
  assert.deepEqual((await (await send()).json()).replyModel,null);
  process.env.ZMZAI_MODEL_HOME=first;
  await apply(ctx);
  assert.deepEqual((await (await send()).json()).replyModel,choice);
  const approved={...choice,crossProvider:true};
  assert.equal((await send({replyModel:approved})).status,200);
  await apply(ctx);
  assert.deepEqual((await (await send()).json()).replyModel,approved);
  assert.equal((await send({replyModel:choice})).status,200);
  assert.deepEqual((await (await send()).json()).replyModel,choice);
  const before=(await (await send()).json()).revision;
  const auto=await (await send({replyModel:null})).json();
  assert.equal(auto.revision,before+1);
  assert.equal(auto.replyModel,null);
  await apply(ctx);
  assert.equal((await (await send()).json()).replyModel,null);
  const legacy={guide:false,render:true,style:'board',suggest:false};
  for(const [saved,expected] of [[defaultReply,null],[choice,choice]]){
    await writeFile(join(home,'conversation-options.json'),JSON.stringify({...legacy,replyModel:saved}));
    await apply(ctx);
    const restored=await (await send()).json();
    assert.deepEqual(restored.replyModel,expected);
    assert.equal(restored.suggest,false);
  }
  const previousGateway=process.env.ZMZAI_RELAY_GATEWAY_URL;
  process.env.ZMZAI_RELAY_GATEWAY_URL=origin;
  t.after(()=>{
    if (previousGateway===undefined) delete process.env.ZMZAI_RELAY_GATEWAY_URL;
    else process.env.ZMZAI_RELAY_GATEWAY_URL=previousGateway;
  });
  ctx.settings.describe=()=>[{ns:'llm-pi-ai',value:{providers:{
    'zmzai-relay':{api:'openai-completions',baseURL:origin+'/relay',models:[{id:'glm-5.3-flash'}]},
  }}}];
  assert.equal((await send({replyModel:defaultReply})).status,200);
  await apply(ctx);
  assert.deepEqual((await (await send()).json()).replyModel,defaultReply);
  ctx.settings.describe=()=>[];
  for (const preset of ['standard','zmzai-repair']) assert.equal(prompt(preset),'');
  await writeFile(join(home,'conversation-options.json'),JSON.stringify({guide:false,render:true,style:'board',suggest:false}));
  await apply(ctx);
  assert.deepEqual(await (await send()).json(),{...defaults,guide:false,render:true,style:'board',suggest:false});
});

test('推荐只响应正常结束的用户轮次，不保存助手正文，不采纳工具中间消息', () => {
  const event = (state,type,data={}) => replyProjection.apply(state,{type,data:{turn:3,...data}});
  const start = event(null,'turn/start');
  const user = event(start,'user/message',{source:{kind:'user'}});
  const answer = (s,extra={})=>event(s,'assistant/message',{message:{content:[{type:'text',text:'private'}]},...extra});
  const end = (s,kind='completed') => event(s,'turn/end',{reason:{kind}});
  const valid = answer(user);
  assert.equal(end(valid).phase,'answered');
  assert.ok(!JSON.stringify(valid).includes('private'));
  for (const state of [user,answer(start),answer(user,{interrupted:true}),answer(user,{message:{content:[{type:'tool-call'}]}})])
    assert.equal(end(state).phase,'skip');
  for (const reason of ['aborted','error','max-tokens']) assert.equal(end(valid,reason).phase,'skip');
});

test('本轮只请求一次，模拟切换账号、模型、会话、重连及输入后丢弃迟到结果', async () => {
  const done = {scope:'account/session/model',turn:1,phase:'answered',allowed:true,live:true,busy:false};
  const running = {...done,phase:'running',busy:true};
  const tick = () => new Promise(resolve => setImmediate(resolve));
  for (const change of [{scope:'B/session/model'},{scope:'account/new/model'},{scope:'account/session/other'},
    {live:false},{allowed:false},{phase:'skip'},{turn:2,busy:true,phase:'running'}]) {
    const calls = [], shown = [];
    const c = zmReplyController(()=>new Promise((resolve,reject)=>calls.push({resolve,reject})),hint=>shown.push(hint?.text));
    c.update(done);
    assert.equal(calls.length,0);
    c.update(running);
    c.update(done);
    c.update(done);
    assert.equal(calls.length,1);
    c.update({...done,...change});
    c.update({...running,turn:3});
    c.update({...done,turn:3});
    calls[1].resolve('当前建议');
    calls[0].resolve('过期建议');
    await tick();
    assert.deepEqual(shown.filter(Boolean),['当前建议']);
    c.cancel();
    c.update({...done,turn:3});
    assert.equal(calls.length,2);
    c.update({...running,turn:4});
    c.update({...done,turn:4});
    calls[2].reject(Error('模拟失败'));
    await tick();
    assert.equal(shown.at(-1),undefined);
  }
});

test('恢复只读缓存，切换会话取消旧读取，忽略后不会在同一轮复活',async()=>{
  const pending=[],shown=[],dismissed=[];
  let calls=0;
  const control=zmReplyController(async()=>{calls++;return '新建议？'},v=>shown.push(v?.text),
    (turn,endedAt)=>new Promise(resolve=>pending.push({turn,endedAt,resolve})),
    (turn,endedAt)=>dismissed.push([turn,endedAt]));
  const answer={scope:'A',turn:1,endedAt:111,phase:'answered',live:true,busy:false,allowed:true};
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  control.update({...answer,allowed:false});
  assert.equal(pending.length,0);
  control.update(answer);
  control.update(answer);
  assert.equal(pending.length,1);
  control.update({...answer,scope:'B',endedAt:222});
  pending[0].resolve('不属于 B？');
  pending[1].resolve('本轮缓存？');
  await tick();
  assert.deepEqual(shown.filter(Boolean),['本轮缓存？']);
  control.dismiss();
  control.update({...answer,scope:'B',endedAt:222});
  assert.deepEqual(dismissed,[[1,222]]);
  assert.equal(pending.length,2);
  assert.equal(calls,0);
  control.update({...answer,turn:2,phase:'running',busy:true});
  control.update({...answer,turn:2,endedAt:333});
  await tick();
  assert.equal(shown.at(-1),'新建议？');
  control.cancel();
  assert.equal(calls,1);
  assert.deepEqual(dismissed,[[1,222]]);
});
