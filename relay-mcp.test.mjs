import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp,rm,readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { createBlogGateway } from './blog-gateway.mjs';
import { startDsh,terminateChild } from './muzhi-start.mjs';

async function fixture(t){
  const paid=[],tools=[],messages=[];
  const server=createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json');
    if(req.headers.cookie!=='muzhi_session=fixture')return res.writeHead(401).end();
    if(req.url==='/models')return res.end(JSON.stringify({models:[{model:'glm-5.3'}],mcpTools:[{name:'web_search',priceMicros:1250}]}));
    let text='';
    for await(const part of req)text+=part;
    const body=JSON.parse(text);
    if(req.url==='/mcp'){
      paid.push(body);
      return res.end(JSON.stringify({text:'fixture-answer-762'}));
    }
    const names=body.tools?.map(t=>t.function.name)??[];
    const name=names.find(n=>n.endsWith('web_search')&&n!=='web_search');
    if(names.length)tools.push(...names);
    const final=body.messages.some(m=>m.role==='tool');
    if(final)messages.push(...body.messages.filter(m=>m.role==='tool'));
    const call=name&&!final;
    const delta=call?{role:'assistant',tool_calls:[{index:0,id:'call_01',type:'function',function:{name,arguments:'{"search_query":"test"}'}}]}:
      {role:'assistant',content:'TESTFINISHED'};
    if(!body.stream)return res.end(JSON.stringify({choices:[{index:0,message:delta,finish_reason:'stop'}]}));
    res.writeHead(200,{'content-type':'text/event-stream'});
    for(const [d,f] of [[delta,null],[{},call?'tool_calls':'stop']]){
      res.write('data: '+JSON.stringify({id:'req',object:'chat.completion.chunk',created:123,model:body.model,
        choices:[{index:0,delta:d,finish_reason:f}]})+'\n\n');
    }
    res.end('data: [DONE]\n\n');
  });
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const blogUrl='http://127.0.0.1:'+server.address().port;
  const gateway=await createBlogGateway({blogUrl,relayUrl:blogUrl,allowLoopbackHttp:true,sessionStore:{get:async()=>'muzhi_session=fixture'}});
  t.after(async()=>{await gateway.close();server.closeAllConnections();server.close();});
  const {catalog}=await gateway.restore();
  return {gateway,catalog,paid,tools,messages};
}

test('Relay MCP 只开放允许的工具，拒绝无凭据请求和未授权工具',async t=>{
  const {gateway,paid}=await fixture(t);
  const call=(method,params,token=gateway.capability)=>fetch(gateway.url+'/relay/mcp',{method:'POST',
    headers:{authorization:'Bearer '+token},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  assert.equal((await call('tools/list',{},'wrong')).status,401);
  const list=await (await call('tools/list',{})).json();
  assert.deepEqual(list.result.tools.map(t=>t.name),['web_search']);
  assert.equal((await (await call('tools/call',{name:'other'})).json()).result.isError,true);
  assert.equal(paid.length,0);
  await call('tools/call',{name:'web_search',priceMicros:1,arguments:{search_query:'test'}});
  assert.equal(paid[0].priceMicros,1250);
  assert.match(paid[0].requestId,/^[a-f0-9-]{36}$/);
});

test('工作台真实发现并调用 MCP 搜索，工具结果回到模型',{skip:!process.env.WEB_SMOKE,timeout:60000},async t=>{
  const {gateway,catalog,paid,tools,messages}=await fixture(t);
  const homeDir=await mkdtemp(join(tmpdir(),'code-mcp-'));
  const browser=await chromium.launch({channel:'chrome'});
  let child;
  t.after(async()=>{await browser.close();await terminateChild(child);await rm(homeDir,{recursive:true,force:true});});
  const app=await startDsh(catalog,gateway,{homeDir,workspace:homeDir,onChild:c=>child=c});
  assert.ok(!(await readFile(join(homeDir,'cordis.patch.yml'),'utf8')).includes(gateway.capability));
  const p=await browser.newPage();
  await p.goto(app.url);
  const ed=p.locator('[data-composer-input=true]').last();
  await p.getByRole('button',{name:'继续',exact:true}).first().click({timeout:15000});
  await ed.waitFor();await p.waitForTimeout(1200);await ed.click();await ed.fill('请测试搜索');await ed.press('End');await ed.press('Space');
  await p.getByRole('button',{name:'发送消息'}).first().click();
  for(let i=0;i<70&&!messages.length;i++){
    await p.waitForTimeout(200);
    const once=p.getByRole('button',{name:'允许一次',exact:true});
    if(await once.isVisible())await once.click();
  }
  console.log('web tools', [...new Set(tools.filter(n=>n.includes('web')))]);
  assert.equal(tools.includes('web_search'),false);
  assert.ok(tools.includes('web_fetch'));
  assert.equal(paid.length,1);
  assert.match(JSON.stringify(messages),/fixture-answer-762/);
});
