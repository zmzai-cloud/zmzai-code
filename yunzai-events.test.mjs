import test from 'node:test';
import assert from 'node:assert/strict';
import { createObserver } from './electron/yunzai/observer.mjs';
import { catalogSnapshot } from './scripts/task-center.cjs';

function fixture() {
  const out = [];
  const observer = createObserver(value=>out.push(value));
  const session = {id:'s1',header:{}};
  const send = (type, time, data={}, target=session, receipt) => observer.event(target,{type,time,data:{turn:1,step:1,...data}},receipt);
  return {out,send,observer};
}
const human = {source:{kind:'user'},content:[{type:'text',text:'private'}]};
const reply = {message:{content:[{type:'text',text:'private'}]}};
const completed = {reason:{kind:'completed'}};

test('云崽只结算启用后实时用户轮，排除重试、授权等待与休眠，跨进程只传数字摘要',()=>{
  const {send,out,observer}=fixture();
  send('turn/start',1);
  send('user/message',2,human);
  send('step/start',3);
  send('llm/retry',10);
  send('llm/retry-started',15);
  send('assistant/message',20,reply);
  send('tool/call',21,{callId:'c',name:'bash',arguments:'private'});
  send('approval/asked',22,{id:'a'});
  send('approval/decided',26,{id:'a'});
  observer.sleep(true,27);
  observer.sleep(false,30);
  send('tool/result',35,{message:{source:{callId:'c'}}});
  send('step/start',36,{step:2});
  send('assistant/message',40,{...reply,step:2});
  send('turn/end',41,completed,undefined,{turn:1,status:'verified',deliverables:1});
  send('turn/end',42,completed);
  assert.equal(out.filter(v=>v.final).length,1);
  const last=out.at(-1);
  assert.equal(last.status,'delivered');
  assert.equal(last.round.valid,true);
  assert.equal(last.round.passed,true);
  assert.equal(last.round.successfulSteps,1);
  assert.equal(last.round.steps,2);
  assert.deepEqual(last.round.intervals,[[15,20],[21,22],[26,27],[30,35],[36,40]]);
  assert.doesNotMatch(JSON.stringify(out),/private|bash|arguments/);
});
test('子代理不能独立结算，合并同批工具，非人工、历史、取消和纯工具轮不发成长',()=>{
  const {send,out}=fixture();
  const child={id:'c',header:{origin:'subagent',parentSession:'s1'}};
  send('turn/end',1,completed);
  send('turn/start',2);
  send('turn/end',3,completed);
  assert.deepEqual(out,[]);
  send('turn/start',10,{turn:2});
  send('user/message',11,{...human,turn:2});
  send('turn/start',12,{},child);
  send('step/start',13,{},child);
  send('assistant/message',18,reply,child);
  send('turn/end',20,completed,child);
  for (const callId of ['a','b']) {
    send('tool/call',21,{turn:2,callId});
    send('tool/result',23,{turn:2,message:{source:{callId}}});
  }
  send('assistant/message',25,{turn:2,message:{content:[{type:'tool-call'}]}});
  send('turn/end',27,{turn:2,...completed});
  assert.equal(out.filter(v=>v.final).length,1);
  assert.equal(out.at(-1).round.valid,false);
  assert.equal(out.at(-1).round.steps,2);
  assert.ok(out.at(-1).round.intervals.some(([a,b])=>a===13&&b===18));
  send('turn/start',30,{turn:3});
  send('user/message',31,{turn:3,...human});
  send('assistant/message',32,{turn:3,...reply});
  send('turn/end',33,{turn:3,reason:'aborted'});
  assert.equal(out.at(-1).status,'stopped');
  assert.equal(out.at(-1).round.valid,false);
});
test('工作台只交给云崽当前可见目录和任务标识，不传路径与正文，区分同名会话',()=>{
  const rows=['s1','s2'].map(sessionId=>({sessionId,workspaceId:'p',workspaceTitle:'X',title:'T',cwd:'/secret',running:true,
    projections:{values:{zmzaiTask:{turn:3,status:'running'}}}}));
  const states=new Map([['s1',{pendingInteraction:{key:'req',kind:'plan-review',text:'private'}}]]);
  const snap=catalogSnapshot(rows,states,{items:[{workspaceId:'p',title:'X'},{workspaceId:'q',title:'X'}]});
  assert.deepEqual(snap.rows.map(t=>t.sessionId),['s1','s2']);
  assert.equal(snap.rows[0].requestId,'req');
  assert.equal(snap.rows[0].kind,'plan-review');
  assert.doesNotMatch(JSON.stringify(snap),/private|secret/);
  assert.equal(snap.projects.filter(p=>p.name==='X').length,2);
});
