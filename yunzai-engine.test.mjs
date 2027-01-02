import test from 'node:test';
import assert from 'node:assert/strict';
import { createProfile, createEngine, visibleBounds } from './electron/yunzai/engine.mjs';

const minute=60000;
const now=Date.UTC(2026,11,29,4);
const row=(id='s',turn=1, extra={})=>({sessionId:id,title:'私密项目',turn,at:now,project:'p',status:'running',running:true,...extra});
const catalog=(...rows)=>({rows,projects:[{id:'p',name:'同名'},{id:'q',name:'同名'}]});
const event=(id='s',n=1,status='working',at=now)=>({at,startedAt:now,elapsed:0,since:now,status,final:status!=='working',round:{
  sessionId:id,roundId:String(n),valid:status!=='working',completedAt:at,steps:1,intervals:[],delivered:status==='delivered'}});
function setup(){
  let data=createProfile(),time=now;
  const store={read:()=>data,update(fn){const draft=structuredClone(data);const r=fn(draft);data=draft;return r;}};
  const start=()=>createEngine(store,{clock:()=>time});
  const engine=start();
  return {engine,start,store,advance:ms=>{time+=ms;engine.tick();}};
}

test('领养前和关闭期间零计分，旧会话不补算，重复事件、重开和恢复只发一笔',()=>{
  const {engine:e,start,store}=setup();
  e.catalog(catalog(row()));e.event(event());
  assert.equal(e.snapshot().growth.xp,0);
  assert.equal(e.snapshot().invited,false);
  e.act({type:'skip'});
  assert.equal(start().snapshot().invited,true);
  e.act({type:'adopt',name:'棉花'});
  e.catalog(catalog(row()));
  assert.equal(e.snapshot().tasks.length,0);
  e.event(event());e.event(event('s',1,'done'));e.event(event('s',1,'done'));
  assert.equal(e.snapshot().growth.xp,8);
  const again=start();
  again.catalog(catalog(row('s',1,{status:'done',running:false})));
  again.event(event('s',1,'done'));
  assert.equal(again.snapshot().growth.stars,1);
  assert.equal(again.snapshot().settings.name,'棉花');
  assert.doesNotMatch(JSON.stringify(store.read()),/私密项目/);
  again.act({type:'enable',enabled:false});
  again.event(event('s',2,'delivered'));
  assert.equal(again.snapshot().growth.xp,8);
  assert.equal(again.snapshot().tasks.length,0);
  assert.throws(()=>again.act({type:'growth',action:{type:'feed',expectedFed:0,count:1}}));
  again.act({type:'enable',enabled:true});
  again.catalog(catalog(row('s',2,{running:false,status:'delivered'})));
  assert.equal(again.snapshot().growth.xp,8);
});
test('不同待确认请求分别定位，已处理请求撤回，重试不复用旧入口，失权时清空数据',()=>{
  const {engine:e,advance}=setup();e.act({type:'adopt'});
  const a=row('s',1,{kind:'approval',requestId:'a'}),b=row('z',1,{kind:'question',requestId:'b'});
  e.catalog(catalog(row(),row('z')));
  e.event(event());e.event(event('z'));e.catalog(catalog(a,b));
  const snap=e.snapshot();
  assert.equal(snap.status,'waiting');assert.equal(snap.tasks.length,2);
  const one=snap.tasks.find(t=>t.sessionId==='s').id;
  assert.equal(e.locate(one).requestId,'a');
  assert.doesNotMatch(JSON.stringify(e.snapshot('pet')),/私密项目|同名|requestId/);
  advance(6500);
  e.catalog(catalog(a,b)); assert.equal(e.snapshot().bubble,'');
  e.catalog(catalog(row(),b));
  assert.throws(()=>e.locate(one));
  assert.equal(e.snapshot().status,'waiting');
  e.catalog(catalog(row())); e.event(event('s',1,'failed'));
  assert.equal(e.snapshot().status,'failed');
  e.event(event('s',2)); assert.equal(e.snapshot().status,'working');
  e.catalog(catalog());assert.equal(e.snapshot().tasks.length,0);
});
test('并行、有效时钟、交付合并、静音和休眠不影响成长',()=>{
  const {engine:e,advance}=setup();
  e.act({type:'adopt'});e.catalog(catalog(row(),row('b')));
  e.event(event());e.event(event('b'));advance(16*minute);
  assert.equal(e.snapshot().running,2);assert.equal(e.snapshot().minutes,16);
  e.event(event('s',1,'delivered',now+16*minute));
  e.event(event('b',1,'delivered',now+16*minute));
  advance(5100);assert.match(e.snapshot().bubble,/2/);
  e.act({type:'settings',patch:{focus:true}});assert.equal(e.snapshot().bubble,'');
  e.act({type:'settings',patch:{focus:false}});assert.equal(e.snapshot().bubble,'');
  advance(11*minute);assert.equal(e.snapshot().status,'sleep');
  assert.equal(e.snapshot().growth.xp,22);
  e.act({type:'growth',action:{type:'feed',count:1,expectedFed:0}});
  assert.equal(e.snapshot().growth.fed,1);
  assert.throws(()=>e.act({type:'growth',action:{type:'feed',count:1,expectedFed:0}}));
});
test('缩放、负坐标及拔屏后留在工作区，复位右下角',()=>{
  const area={x:-1440,y:24,width:1440,height:800};
  const p=visibleBounds(area,190);
  assert.equal(p.x,-210);assert.equal(p.y+p.height,804);
  assert.deepEqual(visibleBounds(area,190,{x:999,y:-200}),{...p,x:-190,y:24});
});

test('同会话短轮先完成后入目录，补回执只进原日不打断当前轮',()=>{
  const {engine:e}=setup();e.act({type:'adopt'});
  e.event(event());e.event(event('s',1,'done'));
  e.event(event('s',2));e.event(event('s',2,'done'));
  e.catalog(catalog(row('s',2)));
  assert.equal(e.snapshot().growth.today.rounds,2);
  assert.equal(e.snapshot().growth.xp,10);
  e.event(event('s',3));
  e.event(event('s',1,'delivered'));
  assert.equal(e.snapshot().growth.xp,16);
  assert.equal(e.snapshot().status,'working');
  assert.equal(e.snapshot().running,1);
  e.event(event('s',1,'delivered'));
  assert.equal(e.snapshot().growth.xp,16);
});

test('停用前未结束的任务不回填，切回工作台时旧等待不冒泡，持有气泡不跨事件',()=>{
  const {engine:e,advance}=setup();e.act({type:'adopt'});
  e.catalog(catalog(row()));
  e.event(event());
  e.catalog(catalog(row('s',1,{kind:'approval',requestId:'r'})));
  e.hold(true);
  advance(8000);assert.match(e.snapshot().bubble,/点头/);
  e.hold(false); assert.equal(e.snapshot().bubble,'');
  e.act({type:'enable',enabled:false}); e.act({type:'enable',enabled:true});
  e.catalog(catalog(row('s',1,{kind:'approval',requestId:'r'})));
  assert.equal(e.snapshot().bubble,'');
  assert.equal(e.snapshot().tasks.length,0);
});

test('气泡绑定自身请求，B 完成不会打开 A 的审批，繁忙时也准点唤醒',()=>{
  const {engine:e,advance}=setup();
  e.act({type:'adopt'});
  e.catalog(catalog(row(),row('b')));
  e.event(event());e.event(event('b'));
  e.catalog(catalog(row('s',1,{kind:'approval',requestId:'a'}),row('b')));
  assert.equal(e.locate(e.snapshot('pet').bubbleTarget).requestId,'a');
  advance(7500);
  e.event(event('b',1,'done',now+7500));
  const s=e.snapshot('pet');
  assert.equal(e.locate(s.leadId).sessionId,'s');
  assert.equal(e.locate(s.bubbleTarget).sessionId,'b');
  advance(7500);
  assert.equal(e.snapshot('pet').bubbleTarget,'');
  assert.equal(e.wakeIn(),15000);
});

test('合并交付气泡打开待办，不能指向无关审批',()=>{
  const {engine:e,advance}=setup();e.act({type:'adopt'});
  e.catalog(catalog(row(),row('b'),row('c')));
  e.event(event());e.catalog(catalog(row('s',1,{kind:'approval',requestId:'a'}),row('b'),row('c')));
  advance(7000);
  for(const id of ['b','c'])e.event(event(id,1,'delivered',now+7000));
  advance(5050);
  assert.equal(e.snapshot('pet').bubbleTarget,'');
  assert.equal(e.snapshot('pet').bubbleTab,'tasks');
});
