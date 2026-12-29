import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createBlogGateway } from './blog-gateway.mjs';
import { visualGuidance } from './conversation-options.mjs';
import { markInternalRequest, omitVisualGuidance, rc11Guidance } from './visual-guidance.mjs';

test('内部调用仅移除产品视觉段，保留项目、用户、工具与原图，内部标记不出网关', async t => {
  const marker='x-zmzai-internal';
  const upstream=[];
  const server=createServer(async (req,res)=>{
    if(req.url==='/models') return res.end('{"models":[{"model":"local"}]}');
    let data='';
    for await (const chunk of req) data+=chunk;
    upstream.push({marker:req.headers[marker],payload:JSON.parse(data)});
    res.end('{}');
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(()=>server.close());
  const root='http://127.0.0.1:'+server.address().port;
  const before=process.env.ZMZAI_CUSTOM_PROVIDERS;
  t.after(()=>{
    if (before===undefined) delete process.env.ZMZAI_CUSTOM_PROVIDERS;
    else process.env.ZMZAI_CUSTOM_PROVIDERS=before;
  });
  process.env.ZMZAI_CUSTOM_PROVIDERS=JSON.stringify([{name:'local',baseURL:root,apiKey:'fixture'}]);
  const gateway=await createBlogGateway({
    blogUrl:root,relayUrl:root,allowLoopbackHttp:true,sessionStore:{get:async()=>'muzhi_session=sample'},
  });
  t.after(()=>gateway.close());
  await gateway.restore();
  const reminder='<system-reminder>\n'+visualGuidance+'\n</system-reminder>';
  const history=[
    {role:'user',content:visualGuidance},
    {role:'user',content:[{type:'text',text:reminder}]},
    {role:'assistant',content:'```mermaid\nflowchart LR\nA-->B\n```'},
    {role:'tool',content:visualGuidance},
  ];
  const main={model:'local',messages:[
    {role:'system',content:'persona\n\n'+visualGuidance+'\n\nproject'},
    {role:'user',content:reminder},
    ...history,
  ]};
  const internal={...main,messages:[{role:'system',content:'persona\n\nproject'},...history]};
  for (const route of ['/relay','/custom/local']) {
    for (const isInternal of [true,false]) {
      const headers={authorization:'Bearer '+gateway.capability,'content-type':'application/json'};
      if(isInternal) headers[marker]='1';
      const response=await fetch(gateway.url+route+'/chat/completions',{method:'POST',headers,body:JSON.stringify(main)});
      assert.equal(response.status,200);
      await response.text();
      assert.deepEqual(upstream.at(-1),{marker:undefined,payload:isInternal?internal:main});
    }
  }
  assert.equal(upstream.length,4);
});

test('升级后重压缩旧版历史，仅移除已知完整偏好，保留用户引述和自定义系统文字', () => {
  assert.notEqual(rc11Guidance,visualGuidance);
  const literal='<system-reminder>\n'+rc11Guidance+'\n</system-reminder>';
  const history=[
    {role:'system',content:'项目约束：'+rc11Guidance},
    {role:'user',content:[{type:'text',text:literal}]},
    {role:'tool',content:rc11Guidance},
    {role:'assistant',content:visualGuidance},
  ];
  const body={messages:[
    {role:'system',content:'persona\n\n'+rc11Guidance},
    {role:'developer',content:visualGuidance},
    {role:'user',content:literal},
    ...structuredClone(history),
  ]};
  assert.equal(omitVisualGuidance(body),true);
  assert.deepEqual(body.messages,[{role:'system',content:'persona'},...history]);
  assert.equal(omitVisualGuidance(body),false,'清理应幂等');
});

test('仅为工作台自己的两类网关路由标识内部调用', () => {
  const local='http://127.0.0.1:51918';
  const external='https://models.example.test';
  const mark = (baseURL,sessionId,purpose,gateway=local) => {
    const sessions={get:id=>({header:{origin:id}})};
    const headers=new Headers();
    markInternalRequest({baseURL,sessionId,purpose},headers,sessions,gateway);
    return headers.get('x-zmzai-internal');
  };
  for (const base of [local+'/relay',local+'/custom/profile-1']) {
    assert.equal(mark(base,'main','compaction'),'1');
    assert.equal(mark(base,'main','session-title'),'1');
    assert.equal(mark(base,'subagent'),'1');
    assert.equal(mark(base,'side'),'1');
    assert.equal(mark(base,'main'),null);
  }
  for (const base of [external+'/relay',local+'0/relay',local+'/custom/a/extra',local+'/relay-x']) {
    assert.equal(mark(base,'subagent','compaction'),null);
  }
  assert.equal(mark(external+'/relay','subagent','compaction',external),null);
});
