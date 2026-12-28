// Run from the prepared Code checkout under test. See docs/long-session-check.md.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { copyFile, symlink, writeFile, mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify, parseArgs } from 'node:util';
import { chromium, _electron } from 'playwright';
import { checkPage } from './long-session-sample.mjs';

const { values } = parseArgs({ options: {
  mixed: {type:'boolean'}, graphs: {type:'boolean'},
  desktop: {type:'boolean'},
  turns: { type: 'string', default: '48' }, rounds: { type: 'string', default: '3' },
} });
const turns = Number(values.turns), rounds = Number(values.rounds);
assert.ok(!values.desktop || (!values.graphs && process.platform!=='win32'), '桌面对照需要 ps，图表专项请单独运行');
assert.ok(Number.isInteger(turns) && turns >= 2 && turns <= 200, '--turns 取值 2 至 200');
assert.ok(Number.isInteger(rounds) && rounds >= 1 && rounds <= 50, '--rounds 取值 1 至 50');
const readTurn = values.mixed ? Math.min(3,turns) : null;
const graphAt = id => values.graphs || values.mixed && id%4===0;
let toolCalls=0, readBack=false, attached=false;
const root = process.cwd();
const dsh = JSON.parse(await readFile(join(root, 'node_modules/@deepseek-ai/dsh/package.json'))).version;
const base = await realpath(await mkdtemp(join(tmpdir(), 'zmzai-long-')));
const homeDir = join(base, 'dsh'), workspace = join(base, 'project');
const model = 'local-long-session';
const longDraft = '只留在长会话的草稿';
const marker = id => 'ZMANSWER' + id + 'X';
const elapsed = start => Math.round(performance.now() - start);

function reply(id) {
  if (id === 'SHORT' || id === 'RESUME') return marker(id);
  return [
    '## 第 ' + id + ' 轮审查', '',
    '下面按文件核对输入、输出和失败分支。所有数值来自固定样例。', '',
    '| 模块 | 预期 | 结果 |', '| --- | --- | --- |',
    ...Array.from({ length: 16 }, (_, i) => '| module-' + i + ' | 正常返回并保留输入顺序 | 通过 |'),
    '', '~~~js', 'function summarize(values) {',
    '  return values.map((value, index) => ({ index, value }))', '}', '~~~', '',
    ...Array.from({ length: 6 }, (_, i) => '- 样例 ' + i + ' 已检查空值、重复项和顺序，重新载入后应能继续编辑。'),
    ...(graphAt(id) ? ['','~~~mermaid','flowchart LR','A[第 '+id+' 轮] --> B[核对结果]','~~~'] : []),
    '', marker(id),
  ].join('\n');
}

// A fresh response marker per request prevents a stale, still-mounted chat from passing.
let calls = 0, answerBytes = 0, historyVerified = false;
const fixture = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/relay/chat/completions') return res.writeHead(404).end();
  if (req.headers.authorization !== 'Bearer fixture') return res.writeHead(401).end();
  try {
    let raw = '';
    req.setEncoding('utf8');
    for await (const part of req) {
      raw += part;
      if (raw.length > 4_000_000) return res.writeHead(413).end();
    }
    const { messages, stream } = JSON.parse(raw);
    // DSH may append context as separate user messages after the prompt.
    let id;
    for (let i = messages.length - 1; i >= 0 && !id; i--) {
      if (messages[i].role === 'user') id = JSON.stringify(messages[i].content).match(/ZMQUESTION(\d+|SHORT|RESUME)X/)?.[1];
    }
    if (!id || !stream) return res.writeHead(400).end();
    calls++;
    if (values.mixed && id==='1') attached=raw.includes('RC5-MIXED-FILE') || raw.includes('rc5-note.txt');
    if (id === 'RESUME') {
      const history = messages.filter(message => message.role === 'assistant' && !message.tool_calls?.length).map(m => JSON.stringify(m.content));
      historyVerified = !raw.includes(longDraft) && history.length === turns && history.every((text, i) => text.includes(marker(i + 1)));
    }
    const tool = Number(id)===readTurn && !toolCalls;
    if (tool) toolCalls++;
    else if (Number(id)===readTurn) readBack=messages.some(m=>m.role==='tool' && JSON.stringify(m).includes('RC5-LOCAL-READ'));
    const content = reply(id);
    if (!tool && /^\d+$/.test(id)) answerBytes += Buffer.byteLength(content);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const part = tool ? {tool_calls:[{index:0,id:'rc5read',type:'function',function:{name:'read',arguments:JSON.stringify({file_path:'owner.txt'})}}]} : {content};
    for (const [delta, finish_reason] of [[{ role: 'assistant', ...part }, null], [{}, tool?'tool_calls':'stop']]) {
      const choices = [{ index: 0, delta, finish_reason }];
      res.write('data: ' + JSON.stringify({ model, object: 'chat.completion.chunk', choices }) + '\n\n');
    }
    res.end('data: [DONE]\n\n');
  } catch { res.destroy(); }
});

const selected = '[data-row-key^="session:"][aria-selected="true"]';
let browser, child, terminateChild, page, editor, cdp, stage = '初始化', pageErrors = 0;
async function ready(key, id) {
  await page.waitForFunction(({ selected, key, text }) => {
    const input = [...document.querySelectorAll('[data-composer-input]')].at(-1);
    if (!input?.isContentEditable || document.querySelector(selected)?.dataset.rowKey !== key) return false;
    // The newest answer is at the tail. Avoid scanning every prior table on each frame.
    const column = document.querySelector('[data-chat-flow]');
    const flow = column?.querySelector('[data-slot="conversation.chat.flow"]') ?? column;
    for (let node = flow?.lastElementChild; node; node = node.previousElementSibling) {
      const content = node.textContent;
      if (content.includes(text) && node.getClientRects().length) return true;
      if (node.hasAttribute('data-chat-turn') && content.includes('ZMANSWER')) break;
    }
    return false;
  }, { selected, key, text: marker(id) });
  await frames();
}

const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function pasteNote() {
  await editor.evaluate(el=>{
    const data=new DataTransfer();
    data.items.add(new File(['RC5-MIXED-FILE'],'rc5-note.txt',{type:'text/plain'}));
    el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));
  });
  await page.getByRole('button',{name:/移除文件.*rc5-note/}).waitFor();
  await page.getByText('上传中…',{exact:true}).waitFor({state:'hidden'});
}
async function send(key, id) {
  stage = '发送 ' + id;
  const text = '验证会话 ZMQUESTION' + id + 'X';
  await editor.click();
  if (values.mixed && id===1) await pasteNote();
  await page.keyboard.insertText(text);
  await editor.filter({ hasText: text }).waitFor();
  await editor.press('Enter');
  await ready(key, id);
}

async function switchTo(key, id) {
  stage = '切换至 ' + id;
  const start = performance.now();
  await page.locator('[data-row-key="' + key + '"]').click();
  await ready(key, id);
  return elapsed(start);
}

async function typeDraft() {
  stage = '编辑草稿';
  await editor.click();
  const start = performance.now();
  await page.keyboard.insertText('下一轮草稿');
  await editor.filter({ hasText: '下一轮草稿' }).waitFor();
  await frames();
  const ms = elapsed(start);
  await editor.fill('');
  assert.equal((await editor.innerText()).trim(), '');
  return ms;
}

async function checkScroll(longKey, initial) {
  stage = '翻阅更早的历史';
  const pages = [];
  let first = initial;
  const flow = page.locator('[data-chat-flow]:not([data-step-process-content])');
  while (first > 1) {
    const start = performance.now();
    const earlier = flow.locator('[data-chat-history] button');
    await earlier.scrollIntoViewIfNeeded();
    // Native paging starts on scroll. Clicking too can race a disabled button.
    await page.waitForFunction(previous => {
      const chat = document.querySelector('[data-chat-flow]');
      return chat?.textContent.includes('ZMANSWER' + (previous - 1) + 'X');
    }, first);
    await frames();
    const ids = await readPage();
    first = checkPage(ids, turns, first);
    pages.push({ first, mounted: ids.length, ms: elapsed(start) });
  }
  if (pages.length) {
    await page.getByRole('button', { name: '回到底部', exact: true }).click();
    await page.locator('[data-chat-following-tail]').waitFor();
    await ready(longKey, turns);
  }
  return pages;
}

async function readPage() {
  return page.locator('[data-chat-flow]:not([data-step-process-content])').evaluate(flow =>
    Array.from(flow.textContent.matchAll(/ZMANSWER(\d+|SHORT|RESUME)X/g), match => Number(match[1])));
}

async function checkDraft(longKey, shortKey) {
  stage = '跨会话草稿隔离';
  await editor.click();
  await page.keyboard.insertText(longDraft);
  await editor.filter({ hasText: longDraft }).waitFor();
  if (values.mixed) await pasteNote();
  await switchTo(shortKey, 'SHORT');
  if (values.mixed) assert.equal(await page.getByRole('button',{name:/移除文件.*rc5-note/}).count(),0);
  assert.equal((await editor.innerText()).trim(), '', '短会话不应出现长会话草稿');
  await switchTo(longKey, turns);
  await editor.filter({ hasText: longDraft }).waitFor();
  assert.equal((await editor.innerText()).trim(), longDraft, '长会话草稿缺失或重复');
  if (values.mixed) await page.getByRole('button',{name:/移除文件.*rc5-note/}).click();
  await editor.fill('');
}

async function memory() {
  await cdp.send('HeapProfiler.collectGarbage');
  const { usedSize } = await cdp.send('Runtime.getHeapUsage');
  const rssKiB = process.platform === 'win32' ? null :
    Number(execFileSync('ps', ['-o', 'rss=', '-p', String(child.pid)], { encoding: 'utf8' }));
  return {
    pageHeapMiB: +(usedSize / 2 ** 20).toFixed(1),
    dshRssMiB: rssKiB ? +(rssKiB / 1024).toFixed(1) : null,
    elements: await page.locator('*').count(),
  };
}

async function checkGraphs(long, short) {
  stage='历史图表按需渲染';
  const graphs=page.locator('.zm-graph');
  assert.equal(await graphs.count(),turns);
  const loaded=()=>page.locator('.zm-graph-open img').count();
  const initial=await loaded();
  assert.ok(initial<turns,'离屏图表全部渲染');
  const visit=async graph=>{
    await graph.evaluate(el=>el.scrollIntoView({behavior:'instant',block:'center'}));
    await graph.locator('.zm-graph-open img').waitFor();
  };
  for(let i=turns-1;i>=0;i--) await visit(graphs.nth(i));
  const sources=()=>page.locator('.zm-graph-open img').evaluateAll(images=>images.map(img=>img.src));
  const first=await sources();
  assert.equal(first.length,turns);
  await visit(graphs.last());
  await visit(graphs.first());
  assert.deepEqual(await sources(),first,'同主题重复滚动不重建图表');
  await graphs.first().locator('.zm-graph-open').click();
  await graphs.first().getByLabel('放大一级').click();
  await graphs.first().getByText('125%',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  const previous=first[0];
  await page.emulateMedia({colorScheme:'dark'});
  await page.waitForFunction(url=>document.querySelector('.zm-graph-open img')?.src!==url,previous);
  await frames();
  const updated=(await sources()).filter((url,i)=>url!==first[i]).length;
  assert.ok(updated>0 && updated<turns,'切换主题只更新可见图表');
  await switchTo(short,'SHORT');
  await page.waitForFunction(()=>window.rc5Images.size===0);
  await page.getByRole('button',{name:'搜索会话',exact:true}).first().click();
  await page.getByPlaceholder('搜索会话',{exact:true}).fill(marker(1));
  await page.getByRole('tree',{name:'搜索结果'}).getByRole('treeitem').filter({hasText:marker(1)}).click();
  await page.locator('[data-zmzai-search-hit][data-chat-turn="1"]').waitFor();
  assert.equal(await page.locator(selected).getAttribute('data-row-key'),long);
  await visit(graphs.first());
  await visit(graphs.last());
  return {initial,total:first.length,updated,released:true,search:true};
}

async function stop() {
  try { await browser?.close(); }
  finally { if (child) await terminateChild(child); }
}

let expired = false;
function interrupt() {
  expired = true;
  void stop().catch(() => {});
}
const timeoutMinutes = turns > 96 ? 14 : 6;
let monitor, sampling=false, startupMs;
const peaks={browser:0,dsh:0,samples:0},curve=[];
const runFile=promisify(execFile);
async function samplePeak() {
  if(sampling || !child || process.platform==='win32') return;
  sampling=true;
  try {
    const dshPid=child.pid;
    const ids = values.desktop
      ? await browser.evaluate(({app})=>app.getAppMetrics().map(p=>p.pid))
      : (await monitor.send('SystemInfo.getProcessInfo')).processInfo.map(p=>p.id);
    ids.push(dshPid);
    const {stdout}=await runFile('ps',['-o','pid=,rss=','-p',ids.join(',')]);
    let browserKiB=0, dshKiB=0;
    for(const line of stdout.trim().split('\n')){
      const [pid,kib]=line.trim().split(/\s+/).map(Number);
      if(pid===dshPid)dshKiB=kib;
      else browserKiB+=kib;
    }
    if(dshKiB && browserKiB) {
      peaks.samples++;
      peaks.browser=Math.max(peaks.browser,Math.round(browserKiB/1024));
      peaks.dsh=Math.max(peaks.dsh,Math.round(dshKiB/1024));
    }
  } catch { /* Browser and DSH restart independently. */ }
  finally {sampling=false;}
}
let samplingTimer;
const deadline = setTimeout(interrupt, timeoutMinutes * 60_000);
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
try {
  // Isolate the launcher, its subprocess, and the browser before loading Code.
  for (const key of Object.keys(process.env)) {
    if (!/^(PATH|LANG|LC_ALL|SystemRoot|COMSPEC|PATHEXT|WINDIR)$/i.test(key)) delete process.env[key];
  }
  Object.assign(process.env, {
    HOME: base, USERPROFILE: base, TMPDIR: base, TMP: base, TEMP: base, ZMZAI_DSH_HOME: homeDir,
    ZMZAI_GO_SERVER: 'http://127.0.0.1:9',
  });
  await mkdir(workspace);
  await writeFile(join(workspace,'owner.txt'),'RC5-LOCAL-READ');
  process.chdir(workspace);
  // Keep stdout machine-readable. The Go bridge is deliberately absent.
  console.log = (...args) => {
    if (!String(args[0]).startsWith('ZMZAI Go 未启用')) console.error(...args);
  };
  const launcher = await import(pathToFileURL(join(root, 'muzhi-start.mjs')));
  terminateChild = launcher.terminateChild;
  await new Promise((resolve, reject) => fixture.once('error', reject).listen(0, '127.0.0.1', resolve));
  const gateway = { url: 'http://127.0.0.1:' + fixture.address().port, capability: 'fixture' };
  // Run the checkout's real desktop entry and preload. Only replace the login
  // launcher in a disposable copy, pointing it to the isolated DSH above.
  const desktop = join(base, 'desktop.mjs');
  const args = ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'];
  if (values.desktop) {
    await copyFile(join(root, 'desktop.mjs'), desktop);
    const source = await readFile(desktop, 'utf8');
    const imports = [...source.matchAll(/from '\.\/([^'/]+)'/g)].map(m=>m[1]);
    for (const name of new Set([...imports, 'electron', 'node_modules'])) {
      await symlink(join(root, name), join(base, name));
    }
    await writeFile(join(base, 'muzhi-start.mjs'), `
      process.on('message', () => {});
      process.on('disconnect', () => process.exit());
      process.send({type:'dsh-ready',url:process.env.TEST_WORKBENCH});
    `);
  } else browser = await chromium.launch({
    channel: 'chrome', headless: true, timeout: 20_000,
    handleSIGINT: false, handleSIGTERM: false,
    args: ['--disable-crashpad-for-testing', ...args],
  });
  async function open(firstRun = false) {
    stage = '启动工作台';
    if (expired) throw new Error('已中断');
    const app = await launcher.startDsh({ models: [{ model, maxInputTokens: 1_000_000 }] }, gateway, {
      homeDir, workspace, tempDir: base, goBridgeDir: join(base, 'no-go'), onChild: c => { child = c; },
      extraPatch: [{ id: 'session-title-llm', disabled: true }],
    });
    if (values.desktop) {
      browser = await _electron.launch({
        args: [...args, desktop], cwd: base, timeout: 20000,
        env: { ...process.env, TEST_WORKBENCH: app.url, ZMZAI_DESKTOP_HOME: join(base,'profile') },
      });
      page = await browser.firstWindow({timeout:15000});
    } else page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(15_000);
    page.on('pageerror', () => pageErrors++);
    cdp = await page.context().newCDPSession(page);
    if(values.graphs) await page.addInitScript(()=>{
      const create=URL.createObjectURL, revoke=URL.revokeObjectURL;
      const urls=window.rc5Images=new Set();
      URL.createObjectURL=blob=>{
        const url=create.call(URL,blob);
        if(blob.type==='image/svg+xml') urls.add(url);
        return url;
      };
      URL.revokeObjectURL=url=>{urls.delete(url);revoke.call(URL,url);};
    });
    if (!values.desktop) await page.goto(app.url);
    editor = page.locator('[data-composer-input]').last();
    if (firstRun) await page.getByRole('button', { name: '继续', exact: true }).first().click();
    await page.locator(selected).waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('[data-composer-input]')].at(-1)?.isContentEditable);
    return page.locator(selected).getAttribute('data-row-key');
  }

  if (!values.desktop) monitor=await browser.newBrowserCDPSession();
  samplingTimer=setInterval(samplePeak,300);
  const start=performance.now();
  const short = await open(true);
  startupMs=elapsed(start);
  await send(short, 'SHORT');
  const shortDraftMs = await typeDraft();
  const shortMemory = await memory();
  stage = '新建长会话';
  await page.getByRole('button', { name: '新建会话', exact: true }).first().click();
  await page.waitForFunction(({ selected, short }) => {
    const row = document.querySelector(selected);
    return row && row.dataset.rowKey !== short;
  }, { selected, short });
  const long = await page.locator(selected).getAttribute('data-row-key');
  const seedStart = performance.now();
  for (let i = 1; i <= turns; i++) {
    await send(long,i);
    if(i%20===0) console.error('已生成',i);
  }
  if (values.mixed) assert.ok(readBack,'工具未读到项目文件');
  if (values.mixed) assert.ok(attached,'附件没有进入模型上下文');
  const seedMs = elapsed(seedStart);
  const seededMemory = await memory();
  if (values.desktop) await browser.close();
  else await page.close();
  await terminateChild(child);

  const restart = performance.now();
  const active = await open();
  const firstOpenMs = active === long ? null : await switchTo(long, turns);
  if (active === long) await ready(long, turns);
  const reopenMs = elapsed(restart);
  const cold = await readPage();
  const initial = checkPage(cold, turns, null);
  const reopenedMemory = await memory();
  const samples = [];
  for (let i = 0; i < rounds; i++) {
    if(i%10===0) curve.push({round:i,...await memory()});
    samples.push({
      toShortMs: await switchTo(short, 'SHORT'),
      toLongMs: await switchTo(long, turns),
      longDraftMs: await typeDraft(),
    });
  }
  const switchedMemory = await memory();
  curve.push({round:rounds,...switchedMemory});
  await checkDraft(long, short);
  const pages = await checkScroll(long, checkPage(await readPage(), turns, null));
  const expandedMemory = await memory();
  const graphs=values.graphs ? await checkGraphs(long,short) : null;
  await send(long, 'RESUME');
  assert.equal(calls, turns + 2 + toolCalls, '模型请求数异常');
  assert.ok(historyVerified, '续发时历史回复缺失、乱序或带入未发送的草稿');
  assert.equal(pageErrors, 0, '页面出现未捕获异常');
  process.stdout.write(JSON.stringify({
    dsh, node: process.version, ...(values.desktop ? {electron:await browser.evaluate(()=>process.versions.electron)} : {chrome:browser.version()}),
    turns, rounds, calls, answerBytes, historyVerified,
    seedMs, shortDraftMs, reopenMs, firstOpenMs, samples, startupMs, peaks, curve, toolCalls, readBack, attached,
    history: { first: initial, mounted: cold.length, pages, draftVerified: true, graphs },
    memory: { short: shortMemory, seeded: seededMemory, reopened: reopenedMemory, switched: switchedMemory, expanded: expandedMemory },
  }, null, 2) + '\n');
} catch (error) {
  console.error('已请求',calls,'次');
  const message = expired ? '收到中断或超出 ' + timeoutMinutes + ' 分钟时限' : error.message.replace(/\?token=\S+/g, '?token=…');
  throw new Error(stage + '失败，' + message);
} finally {
  clearInterval(samplingTimer);
  clearTimeout(deadline);
  try { await stop(); }
  finally {
    fixture.close();
    fixture.closeAllConnections();
    process.chdir(root);
    await rm(base, { recursive: true, force: true, maxRetries: 3 });
  }
}
