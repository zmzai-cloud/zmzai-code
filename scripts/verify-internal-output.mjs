// AI-05. Real workbench, session store, tools, compact, subagents and gateway.
// Only the provider is simulated. No external model, account or desktop profile.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { startDsh, terminateChild } from '../muzhi-start.mjs';
import { createBlogGateway } from '../blog-gateway.mjs';
import { visualGuidance } from '../conversation-options.mjs';

const requests = [];
const hint = '能具体说说回归用例的检查步骤吗？';
const structured = '{"result":"STRUCTURED_OK"}';
const summary = 'COMPACT_OK 已读取样例，下一步复查。';
const readArgs = { file_path: 'fixture.txt' };
const graph = '```mermaid\nflowchart LR\nA-->B\n```\n\nTOOL_OK 一份回归样例已读取。';
const has = (messages, text) => JSON.stringify(messages).includes(JSON.stringify(text).slice(1,-1));

function requestKind({model, messages}) {
  if (model === 'glm-5.3-flash') return 'suggestion';
  // DSH appends clock and skill reminders to ordinary user input.
  const last = messages.findLast(m => m.role === 'user' && !has(m.content, '<system-reminder>'));
  const text = JSON.stringify(last?.content ?? '');
  if (text.includes('Generate the session title')) return 'title';
  if (text.includes('CONTEXT CHECKPOINT COMPACTION')) return 'compact';
  if (text.includes('CHILD_subagent_fork')) return 'fork';
  if (text.includes('CHILD_subagent')) return 'spawn';
  if (text.includes('TOOL_TEST')) return messages.some(m => m.role === 'tool') ? 'result' : 'read';
  if (text.includes('JSON_TEST')) return 'json';
  if (text.includes('AFTER_TEST')) return 'resume';
  if (text.includes('TASK_TEST') && !messages.some(m => m.tool_calls?.some(t => t.function.name === 'subagent'))) return 'delegate';
  return 'finish';
}

function respond(kind, messages) {
  const tool = (name, args, index=0) => ({
    index, id:'call_'+name, type:'function', function:{name,arguments:JSON.stringify(args)},
  });
  if (kind === 'read') return {tool_calls:[tool('read', readArgs)]};
  if (kind === 'delegate') return {tool_calls:['subagent','subagent_fork'].map((name,index) =>
    tool(name, {description:'独立检查样例',prompt:'CHILD_'+name+' 只回复检查通过。'}, index))};
  const content = {
    suggestion:hint, title:'TITLE_OK', compact:summary, json:structured,
    result:has(messages, visualGuidance) ? graph : 'TOOL_OK 一份回归样例已读取。',
    spawn:'SPAWN_OK', fork:'FORK_OK', resume:'AFTER_OK',
    finish:has(messages,'SPAWN_OK') && has(messages,'FORK_OK') ? 'BOTH_OK' : 'WAITING',
  }[kind];
  return {content};
}

const server = createServer(async (req,res) => {
  if (req.headers.cookie !== 'muzhi_session=fixture') return res.writeHead(401).end();
  if (req.url === '/models') return res.end(JSON.stringify({models:[
    {model:'fixture',maxInputTokens:100000},{model:'glm-5.3-flash'},
  ]}));
  if (req.url !== '/chat/completions') return res.writeHead(404).end();
  let source='';
  for await (const b of req) source+=b;
  const body=JSON.parse(source);
  const kind=requestKind(body);
  requests.push({kind,body,marker:req.headers['x-zmzai-internal']});
  const delta={role:'assistant',...respond(kind,body.messages)};
  if (!body.stream) return res.end(JSON.stringify({choices:[{message:delta,finish_reason:'stop'}]}));
  res.writeHead(200,{'content-type':'text/event-stream'});
  for (const [d,f] of [[delta,null],[{},delta.tool_calls?'tool_calls':'stop']]) {
    res.write('data: '+JSON.stringify({id:'req',object:'chat.completion.chunk',created:123,model:body.model,
      choices:[{index:0,delta:d,finish_reason:f}]})+'\n\n');
  }
  res.end('data: [DONE]\n\n');
});

const base = await mkdtemp(join(tmpdir(),'code-internal-'));
let browser, gateway;
try {
  delete process.env.ZMZAI_CUSTOM_PROVIDERS;
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const root='http://127.0.0.1:'+server.address().port;
  gateway=await createBlogGateway({
    blogUrl:root,relayUrl:root,allowLoopbackHttp:true,sessionStore:{get:async()=>'muzhi_session=fixture'},
  });
  const {catalog}=await gateway.restore();
  browser=await chromium.launch({channel:'chrome',args:[
    '--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ]});
  for (const repair of [false,true]) {
    for (const guide of [true,false]) await check(repair,guide,catalog);
  }
} finally {
  await browser?.close();
  await gateway?.close();
  server.closeAllConnections();
  server.close();
  await rm(base,{recursive:true,force:true,maxRetries:3});
}

async function check(repair,guide,catalog) {
  const label=(repair?'专注修复':'标准模式')+(guide?' · 开启':' · 关闭');
  const root=join(base,String(repair)+'-'+guide);
  const workspace=join(root,'sample'),homeDir=join(root,'dsh');
  await mkdir(workspace,{recursive:true});
  await writeFile(join(workspace,'fixture.txt'),'READ_OK');
  await writeFile(join(workspace,'AGENTS.md'),'PROJECT_OK Always use the requested format.');
  const page=await browser.newPage();
  page.setDefaultTimeout(15000);
  let child;
  requests.length=0;
  try {
    const app=await startDsh(catalog,gateway,{
      workspace,homeDir,tempDir:root,goBridgeDir:join(root,'none'),onChild:c=>{child=c;},
    });
    await page.goto(app.url);
    await page.getByRole('button',{name:'继续',exact:true}).first().click();
    const editor=page.locator('[data-composer-input]').last();
    await page.waitForFunction(()=>document.querySelector('[data-composer-input]')?.isContentEditable && window.zmConversation?.read().ready);
    if (repair) {
      await page.getByRole('button',{name:/标准模式/}).first().click();
      await page.getByText('专注修复',{exact:true}).first().click();
      await page.getByRole('button',{name:/专注修复/}).first().waitFor();
    }
    await page.evaluate(v=>window.zmConversation.request({guide:v}),guide);
    await page.waitForFunction(v=>window.zmConversation.read().guide===v,guide);
    async function send(text,expected) {
      await editor.click();
      await page.keyboard.insertText(text);
      await editor.press('Enter');
      await page.getByText(expected,{exact:false}).last().waitFor();
    }
    await send('TOOL_TEST 读取样例。','TOOL_OK');
    await page.getByText('TITLE_OK',{exact:true}).first().waitFor();
    await page.locator('.zm-next-reply').filter({hasText:hint}).first().waitFor();
    await send('JSON_TEST 只输出 JSON。',structured);
    assert.equal(await page.evaluate(()=>window.zmConversation.read().guide),guide);
    await send('/compact','已压缩');
    await send('AFTER_TEST 检查摘要。','AFTER_OK');
    if (!repair) await send('TASK_TEST 委派两个子任务。','BOTH_OK');

    const byKind = k => requests.filter(r=>r.kind===k).map(r=>r.body);
    const one = k => {
      const hits=byKind(k);
      assert.equal(hits.length,1,k);
      return hits[0];
    };
    for (const {kind,body:{messages},marker} of requests) {
      assert.equal(marker,undefined,'internal marker escaped');
      const internal=['title','compact','spawn','fork','suggestion'].includes(kind);
      assert.equal(has(messages,visualGuidance),guide && !internal,kind);
      if (internal || !guide) assert.ok(!has(messages,'视觉表达偏好仅用于'),kind);
      if (!['title','suggestion'].includes(kind)) assert.ok(has(messages,'PROJECT_OK'),kind);
    }
    assert.ok(has(one('title').messages,'TOOL_TEST'));
    const tools=one('read').tools.map(t=>t.function.name);
    assert.ok(tools.includes('read'));
    assert.equal(tools.includes('subagent'),!repair);
    const result=one('result').messages;
    const read=result.find(m=>m.tool_calls)?.tool_calls[0].function;
    assert.equal(read.name,'read');
    assert.deepEqual(JSON.parse(read.arguments),readArgs);
    assert.ok(has(result.filter(m=>m.role==='tool'),'READ_OK'));
    assert.equal(has(one('json').messages,graph),guide);
    const compact=one('compact').messages;
    assert.ok(compact.some(m=>m.role==='assistant' && m.content===structured));
    assert.equal(has(compact,graph),guide,'main history lost');
    const checkpoint=one('resume').messages.find(m=>has(m.content,'<compacted-summary>'));
    assert.ok(has(checkpoint,summary),'summary lost');
    if (!repair) {
      one('delegate');
      assert.ok(!has(one('spawn').messages,structured));
      assert.ok(has(one('fork').messages,summary));
    }
    assert.ok(byKind('suggestion').length);
    for (const request of byKind('suggestion')) {
      assert.equal(request.tools,undefined);
      assert.ok(!has(request.messages,'```mermaid'));
      assert.ok(JSON.parse(request.messages.at(-1).content).turns.length);
    }
    console.log(label,'通过，标题、工具、JSON、压缩还原、推荐'+(repair?'':'、新建及继承子任务'));
  } catch (error) {
    console.error(label,requests.map(r=>r.kind).join(' '));
    throw error;
  } finally {
    await page.close();
    if (child) await terminateChild(child);
  }
}
