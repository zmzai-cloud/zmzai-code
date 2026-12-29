// Real DSH, Chrome and local SSE fixture. Never uses a configured remote model.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const { startDsh, terminateChild } = await import(process.env.ZMZAI_TEST_APP_ROOT
  ? pathToFileURL(resolve(process.env.ZMZAI_TEST_APP_ROOT, 'muzhi-start.mjs')).href : '../muzhi-start.mjs');

const base = await mkdtemp(join(tmpdir(), 'zm-conversation-'));
const workspace = join(base, 'project');
const model = 'conversation-fixture', requests = [], suggestions = [];
const fence = '```', flow = 'flowchart LR\n A[任务结束] --> B[核对结果]\n B -->|正常完成| C[自动继续]\n B -->|失败或中断| D[暂停队列]\n C --> E[执行下一项]\n D -->|确认后继续| E';
const block = code => [fence + 'mermaid', code, fence].join('\n');
let reply = block(flow) + '\n\n队列会暂停，剩下的任务会保留。先回原会话检查失败原因，确认后再继续。';
const fixture = createServer(async (req, res) => {
  if (req.url !== '/relay/chat/completions' || req.headers.authorization !== 'Bearer fixture') return res.writeHead(404).end();
  let raw = '';
  for await (const buf of req) raw += buf;
  const payload = JSON.parse(raw);
  if (req.headers['x-zmzai-purpose']==='suggestion') {
    suggestions.push(payload);
    const content='能具体说说第'+suggestions.length+'轮要核对的步骤吗？';
    const usage={prompt_tokens:100,completion_tokens:20};
    if (payload.stream) {
      res.writeHead(200,{'content-type':'text/event-stream'});
      const send = (delta,finish_reason) => res.write('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason}]})+'\n\n');
      send({content:content.slice(0,3)},null);
      await new Promise(resolve=>setTimeout(resolve,50));
      send({content:content.slice(3)},suggestions.length===7?'length':'stop');
      res.end('data: '+JSON.stringify({choices:[],usage})+'\n\ndata: [DONE]\n\n');
    } else {
      res.writeHead(200,{'content-type':'application/json'});
      res.end(JSON.stringify({choices:[{message:{content},finish_reason:'stop'}],usage}));
    }
    return;
  }
  requests.push(payload);
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const stream = requests.length===1;
  const content = stream ? [reply.slice(0,42), reply.slice(42)] : [reply];
  for (const [delta, finish_reason] of [...content.map(text=>[{ role: 'assistant', content: text },null]), [{}, 'stop']]) {
    res.write('data: ' + JSON.stringify({ model, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }],
      ...(finish_reason?{usage:{prompt_tokens:150,completion_tokens:50,total_tokens:200}}:{}) }) + '\n\n');
    if (stream && delta.content===content[0]) await new Promise(resolve=>setTimeout(resolve,850));
  }
  res.end('data: [DONE]\n\n');
});
let child, browser;
try {
  await mkdir(workspace);
  await writeFile(join(workspace,'example.txt'),'local fixture');
  await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
  const start = () => startDsh({ models: [{ model, maxInputTokens: 100000 },
      {model:'glm-5.3-flash',allowedReasoningEfforts:['minimal','low']},{model:'glm-5.3'}] },
    { url: 'http://127.0.0.1:' + fixture.address().port, capability: 'fixture' },
    { workspace, homeDir: join(base, 'dsh'), tempDir: base, goBridgeDir: join(base, 'none'),
      onChild: c => { child = c; }, extraPatch: [{ id: 'session-title-llm', disabled: true }] });
  const app = await start();
  browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
  const page = await browser.newPage({ viewport: {width: 1280,height: 800}, permissions:['clipboard-read','clipboard-write'] });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
  page.on('response', r => { if (r.status()>=400) console.log('HTTP', r.status(), new URL(r.url()).pathname); });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0,180)); });
  await page.addInitScript(() => {
    window.zmzaiSettings = {
      subscribe(fn) { this.listener=fn;return ()=>{this.listener=null;}; },
      send(action) {
        if (action==='account') this.listener?.('account',{name:'测试账号',requests:7,balance:'10.00'});
      },
    };
    window.renderTimes = [];
    const starts = new WeakMap(), measured = new WeakSet();
    new MutationObserver(() => {
      for (const graph of document.querySelectorAll('.zm-graph:not([data-source=true])')) {
        if (!measured.has(graph) && !starts.has(graph)) starts.set(graph,performance.now());
      }
    }).observe(document,{subtree:true,childList:true});
    document.addEventListener('load',event=>{
      const el = event.target;
      const box = el.closest?.('.zm-graph-open')?.closest('.zm-graph');
      if (!box || !starts.has(box)) return;
      const start = starts.get(box);
      starts.delete(box);
      measured.add(box);
      requestAnimationFrame(()=>window.renderTimes.push(Math.round(performance.now()-start)));
    },true);
    // Inspect the actual ClipboardItem without changing the user's clipboard.
    Object.defineProperty(navigator, 'clipboard', { value: {
      async writeText(text) { window.copied = text; },
      async write([item]) {
        if (item.types.includes('image/png')) {
          const image = await createImageBitmap(await item.getType('image/png'));
          window.pngSize = [image.width, image.height];
          image.close();
        } else window.copied = await (await item.getType('text/plain')).text();
      },
    } });
  });
  await page.goto(app.url);
  await page.getByRole('button',{name:'继续',exact:true}).first().click();
  const editor = page.locator('[data-composer-input]').last();
  await page.waitForFunction(() => document.querySelector('[data-composer-input]')?.isContentEditable);
  const send = async text => {
    await editor.click();
    await page.keyboard.insertText(text);
    await editor.press('Enter');
  };
  if (process.argv[2] === '--review-visual') {
    const { review } = await import('./visual-evaluation.mjs');
    await review(page, process.argv[3]);
    assert.deepEqual([requests.length, suggestions.length], [0, 0]);
  } else if (process.argv.includes('--composition')) {
    await verifyComposition(page, send, editor);
  } else if (process.argv.includes('--restore')) {
    await verifyRestore(page,start,send,editor);
  } else await verifyExisting(page,send,editor);
  assert.deepEqual(errors, []);
} catch (error) {
  console.error('fixture turns',requests.length,'suggestions',suggestions.length,error.stack);
  throw error;
} finally {
  await browser?.close();
  if (child) await terminateChild(child);
  fixture.close();
  fixture.closeAllConnections();
  await rm(base, {recursive:true,force:true,maxRetries:3});
}

// Exercise Chromium's actual composition pipeline, without changing the user's
// system input source. OS candidate windows still require native verification.
async function verifyComposition(page, send, editor) {
  const cdp = await page.context().newCDPSession(page);
  const hint = page.locator('.zm-next-reply');
  const compose = text => cdp.send('Input.imeSetComposition', {
    text, selectionStart: text.length, selectionEnd: text.length,
  });
  const text = () => editor.evaluate(el => el.textContent);
  await page.evaluate(() => {
    window.inputTrace = [];
    for (const name of ['compositionstart', 'compositionend', 'keydown']) {
      document.addEventListener(name, e => {
        // CDP reports compositionend as synthetic even when the composition
        // started in Blink. Verify final text independently after each end.
        if ((e.isTrusted || e.type === 'compositionend') && e.target.closest('[data-composer-input]')) {
          window.inputTrace.push([e.type, e.code, e.isComposing, e.keyCode]);
        }
      }, true);
    }
  });
  await send('用中文列出恢复步骤');
  await hint.waitFor();
  await editor.focus();
  await compose('zhong');
  await hint.waitFor({state: 'hidden'});
  const marked = await text();
  assert.match(marked, /^zhong\u200b?$/); // Lexical may append a composition sentinel.
  for (const key of ['ArrowDown', 'Tab', 'Escape', 'Enter']) {
    await cdp.send('Input.dispatchKeyEvent', {type: 'rawKeyDown', code: key, key, windowsVirtualKeyCode: 229});
    await cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', code: key, key, windowsVirtualKeyCode: 229});
    assert.equal(await text(), marked, key);
  }
  await compose('中');
  await compose('');
  assert.equal(await text(), '');
  assert.equal(await hint.count(), 0);
  await compose('zhongwen');
  await compose('中文');
  await cdp.send('Input.insertText', {text: '中文'});
  assert.equal(await text(), '中文');
  const trace = await page.evaluate(() => window.inputTrace);
  assert.deepEqual(trace.filter(e => e[0].startsWith('composition')).map(e => e[0]),
    ['compositionstart', 'compositionend', 'compositionstart', 'compositionend']);
  assert.deepEqual(trace.filter(e => e[0] === 'keydown' && e[2] && e[3] === 229).map(e => e[1]),
    ['ArrowDown', 'Tab', 'Escape', 'Enter']);
  const graph = page.locator('.zm-graph img').first();
  await graph.waitFor();
  await page.context().setOffline(true);
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({colorScheme, contrast:'more', forcedColors:'active'});
    await page.waitForFunction(dark => window.zmConversation.read().dark === dark, colorScheme === 'dark');
    await page.waitForFunction(() => document.querySelector('.zm-graph img')?.naturalWidth > 0);
    assert.equal(await text(), '中文');
  }
  await page.context().setOffline(false);
  await page.getByRole('button', {name: /连接中断/}).waitFor({state:'hidden', timeout:30000});
  assert.equal(await text(), '中文');
  assert.equal(await page.locator('[data-chat-flow-kind="user"]').count(), 1);
  assert.equal(requests.length, 1);
  assert.equal(suggestions.length, 1);
  console.log('Chromium composition: cancel, commit, 4 IME keys, offline graph + draft OK. 1 answer / 1 suggestion');
}

async function verifyExisting(page,send,editor) {
  await send('几个项目一起排队，如果中间有个任务失败了，后面的还会继续跑吗？');
  const graph = page.locator('.zm-graph').first();
  await page.locator('.zm-chat-code pre').filter({hasText:'flowchart'}).waitFor();
  assert.equal(await graph.count(),0);
  await graph.waitFor();
  const lines = await page.evaluate(async () => {
    const labels = [];
    for (const style of ['default', 'board']) {
      const result = await window.zmConversation.diagram(
        'flowchart LR\n 卡点["第一行<br/>第二行<br>第三行<br />第四行"] --> 结果', {style});
      if (result.error) return '换行被拒绝';
      const svg = new DOMParser().parseFromString(result.svg, 'image/svg+xml');
      labels.push([...svg.querySelectorAll('text > tspan')].map(t => t.textContent).filter(Boolean));
    }
    return labels;
  });
  const expected = ['第一行','第二行','第三行','第四行','结果'];
  assert.deepEqual(lines, [expected,expected], '中文节点的无属性换行应保留为独立文本行');
  console.log('guidance', JSON.stringify(requests[0]).includes('视觉表达偏好'), await page.evaluate(()=>window.zmConversation.read()));
  await graph.locator('img').first().waitFor();
  assert.ok(JSON.stringify(requests[0]).includes('视觉表达偏好'));
  const shot = async name => {
    if (process.env.ZMZAI_PREVIEW_SHOTS) await page.screenshot({path:join(process.env.ZMZAI_PREVIEW_SHOTS, name+'.png')});
  };
  const hint = page.locator('.zm-next-reply');
  await hint.waitFor();
  assert.equal(suggestions.length,1);
  assert.equal(suggestions[0].model,'glm-5.3-flash');
  assert.equal(suggestions[0].max_tokens,512);
  assert.equal(suggestions[0].reasoning_effort,'minimal');
  assert.equal(suggestions[0].tools,undefined);
  assert.equal(suggestions[0].stream,true);
  assert.equal(suggestions[0].stream_options.include_usage,true);
  assert.equal(await hint.locator('span').textContent(),'能具体说说第1轮要核对的步骤吗？');
  assert.ok(suggestions[0].messages.at(-1).content.includes('几个项目一起排队'));
  assert.ok(!suggestions[0].messages.at(-1).content.includes('flowchart'));
  await shot('default');
  // Capture just the packaged graph and its controls. The full fixture includes
  // a synthetic model name and usage counters that do not belong in the guide.
  if (process.env.ZMZAI_PREVIEW_SHOTS) {
    await graph.screenshot({path: join(process.env.ZMZAI_PREVIEW_SHOTS, 'diagram.png'), animations: 'disabled'});
  }
  console.log('first graph ms',await page.evaluate(()=>window.renderTimes[0]));
  await page.getByRole('button',{name:'复制',exact:true}).last().click();
  await page.waitForFunction(original=>window.copied===original, reply);
  const showDark = async name => {
    const previous = await graph.locator('img').first().getAttribute('src');
    await page.emulateMedia({colorScheme:'dark'});
    await page.waitForFunction(prev=>document.querySelector('.zm-graph img')?.src!==prev,previous);
    await shot(name+'-dark');
    await page.emulateMedia({colorScheme:'light'});
    await page.waitForFunction(()=>!window.zmConversation.read().dark);
  };
  await showDark('default');
  await graph.hover();
  await graph.getByText('复制图片', {exact:true}).click();
  await page.waitForFunction(()=> window.pngSize?.every(n => n > 100));
  await graph.getByText('复制源码', {exact:true}).click();
  await page.waitForFunction(code=>window.copied===code, flow);
  await graph.getByText('放大', {exact:true}).click();
  await graph.getByRole('dialog').waitFor();
  await graph.getByLabel('放大一级').click();
  await graph.getByText('125%').waitFor();
  await graph.locator('.zm-graph-pan').hover();
  await page.mouse.wheel(0,-60);
  await graph.getByText('135%').waitFor();
  await page.mouse.down();
  await page.mouse.move(450,250,{steps:6});
  await page.mouse.up();
  assert.ok(await graph.locator('.zm-graph-pan').evaluate(el=>el.scrollLeft>0));
  await graph.getByLabel('适应窗口').click();
  await graph.getByText('100%').waitFor();
  await graph.locator('.zm-graph-pan').dblclick({position:{x:10,y:10}});
  await graph.getByRole('dialog').waitFor({state:'hidden'});
  await graph.locator('.zm-graph-open').click();
  await page.keyboard.press('Escape');
  await graph.getByRole('dialog').waitFor({state:'hidden'});
  await graph.getByText('源码', {exact:true}).click();
  await graph.locator('pre').first().waitFor();
  await graph.getByText('图表', {exact:true}).click();
  await page.getByRole('button',{name:'工作台菜单'}).click();
  await page.getByText('设置',{exact:true}).click();
  const settings = page.getByRole('dialog',{name:'设置'});
  const search=settings.getByRole('searchbox',{name:'搜索设置'});
  for (const term of ['手绘','Mermaid','图表','视觉','推荐','回复','推荐回复模型']) {
    await search.fill(term);
    await settings.locator('[data-zm-section=zm-conversation]').waitFor();
  }
  await search.press('Enter');
  const picker=settings.getByLabel('推荐回复模型',{exact:true});
  await picker.scrollIntoViewIfNeeded();
  assert.equal(await picker.inputValue(),'auto');
  assert.match(await picker.locator('option:checked').innerText(),/自动.*glm-5\.3-flash/);
  await shot('reply-settings');
  await settings.getByRole('switch',{name:'优先使用视觉化表达'}).click();
  await page.waitForFunction(()=>!window.zmConversation.read().guide);
  await shot('settings');
  const before = await graph.locator('img').first().getAttribute('src');
  const start = Date.now();
  await settings.getByRole('button',{name:'手绘白板'}).click();
  await page.waitForFunction(previous=>{
    const img = document.querySelector('.zm-graph[data-board=true] img');
    return img?.complete && img.naturalWidth && img.src!==previous;
  }, before);
  console.log('style swap ms', Date.now()-start, 'png', await page.evaluate(()=>window.pngSize));
  await page.keyboard.press('Escape');
  await settings.waitFor({state:'hidden'});
  const matrix = await page.evaluate(async () => {
    const {diagram} = window.zmConversation;
    const stats = {};
    for (const style of ['default','board']) {
      for (const type of ['flowchart','graph','sequenceDiagram','stateDiagram-v2']) {
        const times = [];
        for (let i=0; i<10; i++) {
          const steps = Array.from({length:i+1},(_,n)=>n);
          const code = type==='sequenceDiagram' ? type+'\n'+steps.map(n=>'用户->>服务'+n+': 请求 '+n+'\n服务'+n+'-->>用户: 返回结果').join('\n')
            : type==='stateDiagram-v2' ? type+'\n [*] --> S0\n'+steps.map(n=>'S'+n+' --> S'+(n+1)+' : 下一步').join('\n')+'\n S'+(i+1)+' --> [*]'
            : type+(i%2?' LR':' TD')+'\n'+steps.map(n=>'A'+n+'[步骤 '+n+'] -->|已完成| A'+(n+1)+'\n A'+n+' -->|失败| C[检查]').join('\n');
          const start = performance.now();
          const result = await diagram(code,{style,dark:i%2===1});
          if (result.error) throw Error('render '+style+' '+type+' '+i);
          const img = new Image();
          img.src = URL.createObjectURL(new Blob([result.svg],{type:'image/svg+xml'}));
          await img.decode();
          URL.revokeObjectURL(img.src);
          times.push(Math.round(performance.now()-start));
        }
        stats[style+' '+type]=times;
      }
    }
    for (const [kind,code] of Object.entries({
      er:'erDiagram\n ORDER ||--|{ ITEM : contains', class:'classDiagram\n A <|-- B',
      mindmap:'mindmap\n  root\n    子项', gantt:'gantt\n dateFormat YYYY-MM-DD\n Demo :2026-01-01, 2d',
      pie:'pie\n "成功" : 3\n "失败" : 1',
    })) stats[kind] = await Promise.all(['default','board'].map(async style=> !!(await diagram(code,{style})).svg));
    for (const code of ['flowchart LR\n A["<script>alert(1)</script>"]','graph LR\n click A "https://example.invalid"','graph LR\nA -->',
      'graph LR\n A["甲<br onclick=x>乙"]', 'graph LR\n A["甲<br/><img src=x>乙"]', 'graph LR\n A["甲<bravo>乙"]']) {
      if (!(await diagram(code,{})).error) throw Error('unsafe or invalid diagram accepted');
    }
    return stats;
  });
  console.log(JSON.stringify(matrix));
  await shot('board');
  await showDark('board');
  await page.setViewportSize({width:780,height:770});
  await page.waitForTimeout(400);
  await shot('narrow');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.setViewportSize({width:1280,height:800});
  await editor.press('Enter');
  await hint.waitFor();
  const suggestion = await hint.locator('span').innerText();
  await editor.press('Tab');
  await hint.waitFor({state:'hidden'});
  assert.equal(await editor.innerText(),suggestion);
  await page.keyboard.press('ControlOrMeta+z');
  await page.waitForFunction(()=>!document.querySelector('[data-composer-input]').textContent);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await page.waitForFunction(text=>document.querySelector('[data-composer-input]').textContent===text,suggestion);
  await page.keyboard.insertText('请简短说明。');
  assert.equal(await editor.innerText(),suggestion+'请简短说明。');
  assert.equal(requests.length,1);
  reply = [block('graph LR\n A --> B'), '|结果|数量|\n|---|---|\n|完成|1|', block('flowchart LR\n A -->'),
    fence+'js\nconst a = 1;\n'+fence, fence+'mermaid\ngraph LR\n A --> Unclosed'].join('\n\n');
  await editor.press('Enter');
  await hint.waitFor();
  assert.equal(requests.length,2);
  const second = JSON.stringify(requests[1]);
  assert.ok(second.lastIndexOf('先前的视觉表达偏好不再适用') > second.lastIndexOf('优先用 flowchart'));
  await page.getByText('重新渲染',{exact:true}).last().click();
  await page.getByText('重新渲染',{exact:true}).last().waitFor();
  await page.locator('.zm-chat-code pre').filter({hasText:'Unclosed'}).waitFor();
  assert.ok(await page.locator('table').count());
  await hint.click();
  await hint.waitFor({state:'hidden'});
  assert.ok((await editor.innerText()).includes('步骤'));
  await page.getByRole('button',{name:'工作台菜单'}).click();
  await page.getByText('设置',{exact:true}).click();
  await settings.locator('[data-zm-section=zm-conversation]').click();
  await picker.selectOption({label:'glm-5.3 · ZMZAI Relay'});
  await page.waitForFunction(()=>window.zmConversation.read().replyModel?.model==='glm-5.3');
  await page.keyboard.press('Escape');
  await settings.waitFor({state:'hidden'});
  assert.ok((await editor.innerText()).includes('步骤'));
  reply = '本轮已完成。';
  await editor.press('Enter');
  await hint.waitFor();
  await editor.press('Escape');
  await hint.waitFor({state:'hidden'});
  await send('输入测试');
  await hint.waitFor();
  assert.deepEqual(suggestions.map(row=>row.model),['glm-5.3-flash','glm-5.3-flash','glm-5.3','glm-5.3']);
  await editor.dispatchEvent('compositionstart');
  await hint.waitFor({state:'hidden'});
  await editor.dispatchEvent('compositionend');
  await page.keyboard.insertText('中');
  assert.equal(await editor.innerText(),'中');
  await page.evaluate(()=>window.zmConversation.request({render:false,suggest:false}));
  await page.waitForFunction(()=>!document.querySelector('.zm-graph img'));
  assert.equal(await editor.innerText(),'中');
  await editor.press('Enter');
  await page.waitForFunction(()=>document.body.innerText.split('本轮已完成。').length>=4);
  await page.waitForTimeout(600);
  assert.equal(await hint.count(),0);
  assert.equal(requests.length,5);
  assert.equal(suggestions.length,4);
  await page.evaluate(()=>window.zmConversation.request({render:true,suggest:true}));
  await graph.scrollIntoViewIfNeeded();
  await page.waitForFunction(()=>document.querySelector('.zm-graph[data-board=true] img')?.naturalWidth);
  const selected = await page.locator('[data-row-key^="session:"][aria-selected="true"]').getAttribute('data-row-key');
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.zmConversation?.read().ready);
  await page.locator('[data-row-key="'+selected+'"]').click();
  await graph.scrollIntoViewIfNeeded();
  await page.waitForFunction(()=>document.querySelector('.zm-graph[data-board=true] img')?.naturalWidth);
  await page.waitForTimeout(500);
  assert.equal(await hint.count(),0);
  assert.equal(requests.length,5);
  for (const prefix of ['/mo','@example']) {
    await send(prefix[0]==='/'?'测试命令输入优先级':'测试文件引用优先级');
    await hint.waitFor();
    await editor.focus();
    await page.keyboard.type(prefix);
    await hint.waitFor({state:'hidden'});
    const menu = page.locator('[data-trigger-menu]');
    await menu.waitFor();
    await editor.press('Escape');
    await menu.waitFor({state:'hidden'});
    assert.equal(await editor.innerText(),prefix);
    await editor.press('ControlOrMeta+a');
    await editor.press('Backspace');
    await page.waitForTimeout(400);
    assert.equal(await hint.count(),0);
  }
  assert.equal(requests.length,7);
  assert.ok(requests.every(row=>row.model===model));
  assert.equal(suggestions.length,6);
  assert.equal(suggestions.at(-1).model,'glm-5.3');
  const usage=await page.evaluate(()=>window.zmConversation.usage());
  assert.deepEqual(usage.filter(row=>row.kind==='suggestion').map(r=>[r.model,r.requests,r.input,r.output]),
    [['glm-5.3-flash',2,200,40],['glm-5.3',4,400,80]]);
  console.log('model isolation, usage, switch and persistence OK');
  await page.getByRole('button',{name:'工作台菜单'}).click();
  await page.getByRole('menuitem',{name:'账户与用量'}).click();
  const stats = settings.locator('.zm-reply-usage');
  await stats.getByText('推荐回复',{exact:true}).first().waitFor();
  assert.ok((await stats.innerText()).includes('输入 400 / 输出 80'));
  await stats.scrollIntoViewIfNeeded();
  await shot('usage');
  await page.keyboard.press('Escape');
  await settings.waitFor({state:'hidden'});
  await page.getByRole('button',{name:'工作台菜单'}).click();
  await page.getByText('设置',{exact:true}).click();
  await settings.locator('[data-zm-section=zm-conversation]').click();
  const grant=settings.getByRole('button',{name:'确认允许跨渠道'});
  await grant.click();
  await page.waitForFunction(()=>window.zmConversation.read().replyModel?.crossProvider===true);
  await shot('cross-provider');
  await settings.getByRole('button',{name:'撤销跨渠道授权'}).click();
  await page.waitForFunction(()=>!window.zmConversation.read().replyModel?.crossProvider);
  await grant.click();
  await page.waitForFunction(()=>window.zmConversation.read().replyModel?.crossProvider===true);
  await picker.selectOption({label:'glm-5.3-flash · ZMZAI Relay'});
  await page.waitForFunction(()=>window.zmConversation.read().replyModel?.model==='glm-5.3-flash');
  assert.ok(!await page.evaluate(()=>window.zmConversation.read().replyModel.crossProvider));
  await picker.selectOption('auto');
  await page.waitForFunction(()=>window.zmConversation.read().replyModel===null);
  await page.keyboard.press('Escape');
  await settings.waitFor({state:'hidden'});
  console.log('keyboard, dismissal, disabled, mixed markdown and cross-provider consent OK');
  await send('演示推荐截断后的诊断。');
  await page.waitForFunction(async()=> (await window.zmConversation.diagnostic())?.code==='length');
  assert.equal(await hint.count(),0);
  await page.getByRole('button',{name:'工作台菜单'}).click();
  await page.getByRole('menuitem',{name:'请求诊断'}).click();
  const report=settings.locator('.zm-reply-diagnostic');
  await report.getByText(/达到输出上限/).waitFor();
  assert.doesNotMatch(await report.innerText(),/第7轮|演示推荐/);
  await shot('reply-truncated');
  await page.keyboard.press('Escape');
  await settings.waitFor({state:'hidden'});
  console.log('truncated reply hidden, diagnostic visible OK');
  if (process.env.ZMZAI_GRAPH_PERF) {
    await page.evaluate(()=>window.zmConversation.request({style:'default',suggest:false}));
    await page.waitForTimeout(500);
    const results = { simple:[], complex:[] };
    for (let i=0;i<20;i++) {
      for (const [kind,times] of Object.entries(results)) {
        const code = kind==='simple' ? flow : 'flowchart TD\n'+Array.from({length:28},(_,j)=>
          '节点'+j+' -->|通过| 节点'+(j+1)+'\n节点'+j+' -->|失败| 检查'+Math.floor(j/4)).join('\n');
        reply = block(code+'\n%% sample '+i);
        const count = await page.evaluate(()=>window.renderTimes.length);
        await send('测量 '+kind+' '+i);
        await page.waitForFunction(n=>window.renderTimes.length>n,count);
        times.push(await page.evaluate(()=>window.renderTimes.at(-1)));
      }
    }
    console.log('visible times',JSON.stringify(results));
    for (const [kind,times] of Object.entries(results)) assert.ok(times.sort((a,b)=>a-b)[18] <= (kind==='simple'?300:1000));
  }
}

async function verifyRestore(page,start,send,editor) {
  reply='项目之间的名额互相独立。';
  const selected='[data-row-key^="session:"][aria-selected="true"]';
  const active=()=>page.locator(selected).getAttribute('data-row-key');
  const hint=page.locator('.zm-next-reply span');
  const switchTo=async key=>{
    await page.locator('[data-row-key="'+key+'"]').click();
    await page.waitForFunction(([sel,id])=>document.querySelector(sel)?.dataset.rowKey===id,[selected,key]);
    // 两个会话的回答相同。侧栏先选中时，旧正文和编辑器可能还挂在页面上。
    const id=key.slice('session:'.length);
    const content=page.locator('[data-conversation-session="'+id+'"]');
    await content.getByText(reply,{exact:true}).last().waitFor();
    await content.locator('[data-composer-session="'+id+'"] [data-composer-input][contenteditable=true]').waitFor();
  };
  const getHint=async()=>{
    await hint.waitFor();
    assert.equal(await editor.textContent(),'');
    return hint.innerText();
  };
  const restart=async key=>{
    await page.goto('about:blank');
    await terminateChild(child);
    const next=await start();
    // 默认会话的编辑器可以先于历史快照就绪。此时切走会在侧栏仍打开引用时释放它。
    const history=page.waitForEvent('websocket',{timeout:30000}).then(socket=>
      socket.waitForEvent('framereceived',{timeout:30000,predicate:({payload})=>{
        if (typeof payload!=='string' || !payload.includes('"snapshot"')) return false;
        const {value}=JSON.parse(payload);
        return value?.type==='snapshot' && !!value.header?.id;
      }}));
    const [{payload}]=await Promise.all([history,page.goto(next.url)]);
    await page.waitForFunction(id=>window.zmConversation?.read().ready &&
      document.querySelector('[data-composer-session="'+id+'"] [data-composer-input][contenteditable=true]'),
      JSON.parse(payload).value.header.id, {timeout:30000});
    await switchTo(key);
  };
  const noHint=async()=>{
    await page.waitForTimeout(500);
    assert.equal(await hint.count(),0);
  };
  await send('收藏名额怎么分配？');
  const one=await getHint(), a=await active();
  await page.getByRole('button',{name:'新建会话',exact:true}).first().click();
  await page.waitForFunction(([sel,id])=>document.querySelector(sel)?.dataset.rowKey!==id&&
    document.querySelector('[data-composer-input]')?.isContentEditable&&!document.querySelector('.zm-next-reply'),[selected,a]);
  await send('不同项目能共享名额吗？');
  const two=await getHint(), b=await active();
  assert.notEqual(a,b);
  assert.notEqual(one,two);
  await switchTo(a);
  assert.equal(await getHint(),one);
  console.log('switch restored the exact hint',requests.length,suggestions.length);
  await restart(a);
  assert.equal(await getHint(),one);
  assert.deepEqual(await page.evaluate(()=>window.zmConversation.usage()),[]);
  if(process.env.ZMZAI_PREVIEW_SHOTS) await page.screenshot({path:join(process.env.ZMZAI_PREVIEW_SHOTS,'restored.png')});
  await editor.press('Escape');
  await hint.waitFor({state:'hidden'});
  await switchTo(b);
  assert.equal(await getHint(),two);
  await editor.press('Tab');
  assert.equal(await editor.innerText(),two);
  await editor.press('ControlOrMeta+a');
  await editor.press('Backspace');
  await restart(a);
  await noHint();
  await switchTo(b);
  await noHint();
  assert.equal(suggestions.length,2);
  console.log('restart, Esc and Tab OK');
  await send('哪些情况会释放名额？');
  await getHint();
  await editor.focus();
  await page.keyboard.insertText('我自己的草稿');
  await hint.waitFor({state:'hidden'});
  await editor.press('ControlOrMeta+a');
  await editor.press('Backspace');
  await switchTo(a);
  await switchTo(b);
  await noHint();
  await send('名额用完了怎么办？');
  await getHint();
  await page.evaluate(()=>window.zmConversation.request({suggest:false}));
  await hint.waitFor({state:'hidden'});
  await page.evaluate(()=>window.zmConversation.request({suggest:true}));
  await restart(b);
  await noHint();
  assert.deepEqual(await page.evaluate(()=>window.zmConversation.usage()),[]);
  assert.equal(requests.length,4);
  assert.equal(suggestions.length,4);
  console.log('input, disable and restart OK, 4 main calls, 4 recommendations, no repeated calls');
}
