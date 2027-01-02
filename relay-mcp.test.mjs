import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp,rm,readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { createBlogGateway } from './blog-gateway.mjs';
import { startDsh,terminateChild } from './muzhi-start.mjs';

// 工作台冒烟走的是真实启动路径，桥接插件会跟着启用。把它指向一个没人监听的回环地址：
// 测试既不去解析、连接生产域名，子进程也不会因为连不上而变慢。
process.env.ZMZAI_GO_SERVER='http://127.0.0.1:9';

async function fixture(t, toolCall, reply = 'TESTFINISHED'){
  const paid=[],tools=[],messages=[];
  const held = Promise.withResolvers();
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
    const name=toolCall===null ? undefined : toolCall?.name ?? names.find(n=>n.endsWith('web_search')&&n!=='web_search');
    if(names.length)tools.push(...names);
    const final=body.messages.some(m=>m.role==='tool');
    if(final)messages.push(...body.messages.filter(m=>m.role==='tool'));
    const call=names.includes(name)&&!final;
    const args=JSON.stringify(toolCall?.args ?? {search_query:'test'});
    const delta=call?{role:'assistant',tool_calls:[{index:0,id:'call_01',type:'function',function:{name,arguments:args}}]}:
      {role:'assistant',content:reply};
    if(!body.stream)return res.end(JSON.stringify({choices:[{index:0,message:delta,finish_reason:'stop'}]}));
    res.writeHead(200,{'content-type':'text/event-stream'});
    // Hold the post-tool stream open until the user stops this turn.
    if (final && reply === null) {
      res.flushHeaders();
      held.resolve();
      return;
    }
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
  return {gateway,catalog,paid,tools,messages,held:held.promise};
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

async function openWorkbench(t, {gateway,catalog}){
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
  await ed.waitFor();
  // 元素出现不等于能输入：慢机器上编辑器要晚一点才设上 contenteditable
  await p.waitForFunction(()=>{const all=document.querySelectorAll('[data-composer-input=true]');return all[all.length-1]?.isContentEditable===true;},null,{timeout:20000});
  await p.waitForTimeout(1200);
  return {page:p, homeDir, async send(text){
    await ed.click();await ed.fill(text);await ed.press('End');await ed.press('Space');
    await p.getByRole('button',{name:'发送消息'}).first().click();
  }};
}

test('命令筛选保留草稿，代码块可切换行号和换行，复制不带行号', {skip:!process.env.WEB_SMOKE, timeout:60000}, async t => {
  const source = [
    'export function title() {',
    "  const text = '" + 'a'.repeat(100) + "'",
    '  return text',
    '}',
  ].join('\n');
  const reply = ['## 示例', '', '```ts', source, '```', '', '```', 'plain output', '```'].join('\n');
  const {page,send} = await openWorkbench(t, await fixture(t, null, reply));
  page.setDefaultTimeout(10000);
  const draft = page.locator('[data-composer-input=true]').last();
  await draft.click();
  await page.keyboard.type('/mo');
  const commands = page.locator('[data-trigger-menu]');
  await commands.getByRole('option',{selected:true}).filter({hasText:'模型'}).waitFor();
  await page.keyboard.press('Escape');
  await commands.waitFor({state:'hidden'});
  assert.equal(await draft.innerText(), '/mo');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {value: {writeText: async text => { window.copyResult = text; }}});
  });
  await send('展示示例');
  const code = page.getByRole('group',{name:'TypeScript',exact:true});
  const content = code.locator('pre');
  await page.locator('[data-turn-tail]').last().waitFor();
  await content.waitFor();
  assert.equal(await content.textContent(), source);
  assert.equal(await content.locator('code > .line').count(), 4);
  const lines = code.getByRole('button',{name:'显示行号'});
  assert.equal(await lines.getAttribute('aria-pressed'), 'true');
  await code.getByRole('button',{name:'复制',exact:true}).click();
  assert.equal(await page.evaluate(() => window.copyResult), source);
  await lines.press('Enter');
  assert.equal(await lines.getAttribute('aria-pressed'), 'false');
  assert.equal(await code.locator('[data-line-numbers]').count(), 0);
  await page.setViewportSize({width:375,height:760});
  const wrap = code.getByRole('button',{name:'自动换行'});
  await wrap.press('Space');
  assert.equal(await wrap.getAttribute('aria-pressed'), 'false');
  assert.ok(await content.evaluate(el => el.scrollWidth > el.clientWidth));
  await wrap.press('Space');
  assert.ok(await content.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  assert.equal(await content.textContent(), source);
  const plain = page.locator('.zm-chat-code').filter({hasText:'plain output'});
  assert.equal(await plain.locator('[data-zm-code-action="lines"]').count(), 0);
  assert.equal(await plain.locator('pre').textContent(), 'plain output');
});

test('文件变更卡可从键盘打开，切换 Diff 视图保留增删内容', {skip:!process.env.WEB_SMOKE, timeout:60000}, async t => {
  const input = ['*** Begin Patch', '*** Update File: example.ts', '@@', '-export const limit = 10',
    '+export const limit = 20', '*** End Patch'].join('\n');
  const mock = await fixture(t, {name:'apply_patch',args:{input}});
  const {page,homeDir,send} = await openWorkbench(t,mock);
  page.setDefaultTimeout(10000);
  await writeFile(join(homeDir,'example.ts'), 'export const limit = 10\n');
  await send('修改分页大小');
  const header = page.locator('[data-changed-files] button').first();
  await header.press('Enter');
  const pane = page.locator('[data-changes-review]');
  const view = pane.locator('[data-review-view]');
  for (const mode of ['unified', 'split']) {
    await view.waitFor();
    if (await view.getAttribute('data-review-view') !== mode) await pane.locator('[data-review-tool="split"]').click();
    await pane.locator('[data-review-view="' + mode + '"]').waitFor();
    assert.match(await view.innerText(), /limit = 10/);
    assert.match(await view.innerText(), /limit = 20/);
    const colors = await view.evaluate(el => ['add','del'].map(kind =>
      getComputedStyle(el.querySelector('[class$="_' + kind + '"]')).backgroundColor));
    assert.notEqual(colors[0], colors[1]);
  }
});

test('写入文件后停止，重开时保留修改和需核对的回执', { skip: !process.env.WEB_SMOKE, timeout: 60000 }, async t => {
  const input = ['*** Begin Patch', '*** Update File: example.ts', '@@', '-const limit = 1',
    '+const limit = 2', '*** End Patch'].join('\n');
  const mock = await fixture(t, { name: 'apply_patch', args: { input } }, null);
  const { page, homeDir, send } = await openWorkbench(t, mock);
  page.setDefaultTimeout(12000);
  const file = join(homeDir, 'example.ts');
  await writeFile(file, 'const limit = 1\n');
  await send('修改分页大小，然后等待');
  await mock.held;
  assert.equal(await readFile(file, 'utf8'), 'const limit = 2\n');
  await page.getByRole('button', { name: '停止生成' }).first().click();
  const receipt = page.locator('[data-zmzai-receipt="review"]');
  await receipt.getByText('本轮已停止，需核对').waitFor();
  await page.reload();
  await receipt.getByText('本轮已停止，需核对').click();
  await receipt.getByText(/已写入的改动可能仍在/).waitFor();
  assert.equal(await readFile(file, 'utf8'), 'const limit = 2\n');
  assert.equal(await page.locator('[data-zmzai-receipt="verified"]').count(), 0);
});

test('失败测试只生成当前会话的复跑草稿，保留已有输入和原测试', { skip: !process.env.WEB_SMOKE, timeout: 60000 }, async t => {
  // A nested Node test runner otherwise skips the fixture as recursive.
  const runner = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  t.after(() => { if (runner !== undefined) process.env.NODE_TEST_CONTEXT = runner; });
  const mock = await fixture(t, { name: 'bash', args: {
    description: '复现一次失败', command: 'node --test example.test.mjs',
  } });
  const { page, send, homeDir } = await openWorkbench(t, mock);
  page.setDefaultTimeout(12000);
  await page.getByRole('button', { name: /标准模式/ }).first().click();
  await page.getByText('专注修复', { exact: true }).first().click();
  await page.getByRole('button', { name: /专注修复/ }).first().waitFor();
  const file = join(homeDir, 'example.test.mjs');
  const source = "import test from 'node:test';\ntest('ok', () => {});\ntest('broken', () => { throw Error('expected'); });";
  await writeFile(file, source);
  await send('只验证测试');
  const receipt = page.locator('[data-zmzai-receipt="failed"]');
  const retry = receipt.getByRole('button', { name: '填入复跑指令' });
  await retry.waitFor();
  for (const name of ['read', 'edit', 'apply_patch', 'bash']) assert.ok(mock.tools.includes(name), name);
  for (const name of ['web_fetch', 'subagent', 'workflow']) assert.ok(!mock.tools.includes(name), name);
  await receipt.locator('summary').click();
  assert.match(await receipt.innerText(), /通过 1\/2 · 失败 1/);
  const editor = page.locator('[data-composer-input]').last();
  await editor.click();
  await page.keyboard.insertText('已有草稿');
  await retry.click();
  await receipt.getByText(/已有草稿/).waitFor();
  assert.equal(await editor.innerText(), '已有草稿');
  await editor.press('ControlOrMeta+a');
  await editor.press('Backspace');
  await retry.click();
  await editor.filter({ hasText: 'node --test example.test.mjs' }).waitFor();
  assert.match(await editor.innerText(), /只复跑/);
  assert.match(await editor.innerText(), /broken/);
  assert.equal(await page.locator('[data-chat-flow-kind="user"]').count(), 1);
  assert.equal(await readFile(file, 'utf8'), source);
});

test('会话菜单支持列表和搜索中的右键、更多按钮及归档恢复',{skip:!process.env.WEB_SMOKE,timeout:60000},async t=>{
  const {page,send} = await openWorkbench(t, await fixture(t, null));
  page.setDefaultTimeout(10000);
  const button = name => page.getByRole('button',{name,exact:true});
  const menu = page.getByRole('menu');
  const archive = menu.getByText('归档会话',{exact:true});
  const row = page.locator('[data-row-key^="session:"]').first();
  await send('检查项目说明');
  await row.getByText('TESTFINISHED',{exact:true}).waitFor();
  const key = await row.getAttribute('data-row-key');
  const original = page.locator('[data-row-key="'+key+'"]');
  await original.click({button:'right'});
  await archive.waitFor();
  await page.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});

  // Simulate a desktop client that only delivers the secondary press and release.
  await original.hover();
  await original.evaluate(el=>{
    for (const type of ['mousedown','mouseup']) {
      el.dispatchEvent(new MouseEvent(type,{button:2,bubbles:true,cancelable:true}));
    }
  });
  await archive.waitFor();
  await page.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});

  await button('搜索会话').click();
  await page.getByPlaceholder('搜索会话', { exact: true }).fill('TESTFINISHED');
  const result = page.getByRole('tree',{name:'搜索结果'}).getByRole('treeitem');
  await result.hover();
  await result.locator('[data-context-menu-trigger]').click();
  await archive.waitFor();
  await page.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});
  await result.click({button:'right'});
  await archive.click();
  await result.waitFor({state:'hidden'});
  await button('清除搜索').click();
  await button('视图选项').click();
  await page.getByText('仅显示已归档',{exact:true}).click();
  await original.hover();
  await original.locator('[data-context-menu-trigger]').click();
  await menu.getByText('取消归档',{exact:true}).click();
  await page.getByText('查看其他会话',{exact:true}).click();
  await original.click();
  await page.getByText('检查项目说明',{exact:true}).waitFor();
});

// 同时检查工作台请求、模型用量和界面，让“推荐功能未启用”或“发出后丢弃”也能被发现。
async function watchSuggestions(page) {
  await page.waitForFunction(() => window.zmConversation?.read().ready);
  assert.equal(await page.evaluate(() => window.zmConversation.read().suggest), true);
  let requests = 0;
  page.on('request', req => {
    if (req.url().endsWith('/api/zmzai.conversation') && req.postDataJSON()?.action === 'suggest') requests++;
  });
  return async () => {
    assert.equal(await page.locator('.zm-next-reply').count(), 0);
    const usage = await page.evaluate(() => window.zmConversation.usage());
    assert.deepEqual(usage.filter(row => row.kind === 'suggestion'), []);
    assert.equal(requests, 0);
  };
}

for (const scenario of [
  {
    name: 'ask_user_question', prompt: '请我选择归档方式',
    args: {questions:[{id:'pick',question:'请选择归档方式',options:[
      {label:'本地',description:'仅本机'}, {label:'跳过',description:'不保存'},
    ]}]},
    waiting: page => page.locator('[data-question-key]'),
  },
  {
    name: 'exit_plan_mode', prompt: '/plan 提交一个只读方案供审阅',
    args: {plan:'# 核对订单金额\n\n只读取本地用例，不修改文件。'},
    waiting: page => page.locator('[data-plan-review-key]'),
  },
]) test('等待用户确认期间不请求或展示推荐回复 · '+scenario.name, {skip:!process.env.WEB_SMOKE, timeout:60000}, async t=>{
  const mock = await fixture(t, scenario);
  const {page,send} = await openWorkbench(t, mock);
  const check = await watchSuggestions(page);
  await send(scenario.prompt);
  const pending = scenario.waiting(page);
  await pending.waitFor({timeout:15000});
  assert.ok(mock.tools.includes(scenario.name));
  await check();
  assert.ok(await pending.isVisible());
  assert.equal(mock.messages.length,0);
});

test('不在项目中工作可直接发送，归档后仍能输入', {skip:!process.env.WEB_SMOKE, timeout:60000}, async t=>{
  const mock = await fixture(t, null);
  const {page,send} = await openWorkbench(t, mock);
  const chip = page.locator('[data-content-phase="hero"]').getByRole('button',{name:'选择工作区', exact:true});
  await chip.getByText('不在项目中工作',{exact:true}).waitFor({timeout:4000});
  await chip.click();
  const item = page.getByRole('menu').getByText('不在项目中工作',{exact:true});
  await item.waitFor({timeout:3000});
  await page.keyboard.press('Escape');
  await send('测试项目外对话');
  await page.getByText('TESTFINISHED',{exact:true}).first().waitFor({timeout:10000});
  await page.locator('[data-row-key^="session:"]').first().waitFor();
  await page.locator('[data-row-key^="session:"]').first().click({button:'right'});
  await page.getByText('归档会话',{exact:true}).last().click({timeout:4000});
  await chip.getByText('不在项目中工作',{exact:true}).waitFor({timeout:5000});
  assert.ok(await page.locator('[data-composer-input=true]').last().isEditable());
});

test('审批卡独立于项目标题排版，窄窗口中的长说明和多行命令不溢出',{skip:!process.env.WEB_SMOKE,timeout:60000},async t=>{
  const justification = '目标目录 D:\\项目\\示例 位于工作区之外，需要临时访问以核对三个项目文件的校验值。';
  const command = "echo '仅测试排版'\necho '" + 'abcd'.repeat(80) + "'";
  const mock = await fixture(t, {name:'bash', args:{
    description:'测试审批卡换行', command, justification, sandbox_permissions:'danger-full-access',
  }});
  const {page,send} = await openWorkbench(t, mock);
  const check = await watchSuggestions(page);
  const home = page.locator('[data-content-phase="hero"]');
  const workspace = home.getByRole('button', { name: '选择工作区', exact: true });
  assert.ok(await workspace.isVisible());
  assert.equal(await home.locator('[data-home-whale], [class$="_previewBadge"]').count(), 0);
  assert.ok(await workspace.evaluate(el => parseFloat(getComputedStyle(el).fontSize) > 15));
  await send('测试审批卡换行');
  const card = page.locator('[data-approval-key]');
  await card.waitFor({timeout:10000});
  const waiting = page.locator('[data-chat-running][data-zm-waiting="approval"]');
  await waiting.waitFor({timeout:3000});
  assert.equal(await waiting.getByRole('status').textContent(), '等待审批');
  assert.doesNotMatch(await waiting.innerText(), /正在执行/);
  const body = card.locator('[data-approval-scroll]');
  assert.equal(await body.locator('p').textContent(), justification);
  assert.equal(await body.locator('[data-slot="conversation.approval.detail"]').textContent(), command);
  for (const width of [1200, 360]) {
    await page.setViewportSize({width,height:760});
    // Wait for the sidebar to collapse before measuring the narrow layout.
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-approval-scroll]');
      return el && el.clientWidth >= 240 && el.clientWidth <= innerWidth;
    }, null, {timeout:3000});
    const layout = await body.evaluate(el=>{
      const title = el.querySelector('[class$="_headline"]');
      const style = getComputedStyle(title);
      return {
        font:style.fontSize, line:parseFloat(style.lineHeight),
        overlap:title.getBoundingClientRect().bottom > el.querySelector('p').getBoundingClientRect().top,
        overflow:el.scrollWidth > el.clientWidth,
        whiteSpace:getComputedStyle(el.querySelector('[class$="_command"]')).whiteSpace,
      };
    });
    assert.deepEqual(layout,{font:'15px',line:24,overlap:false,overflow:false,whiteSpace:'pre-wrap'});
    assert.ok(await card.getByRole('button',{name:'允许一次'}).isVisible());
  }
  await check();
  await card.getByRole('button',{name:'拒绝',exact:true}).click();
});

test('工作台真实发现并调用 MCP 搜索，工具结果回到模型',{skip:!process.env.WEB_SMOKE,timeout:60000},async t=>{
  const mock=await fixture(t);
  const {paid,tools,messages}=mock;
  const {page:p,send}=await openWorkbench(t,mock);
  await send('请测试搜索');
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
