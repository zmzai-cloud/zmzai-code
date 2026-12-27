// Run from the prepared Code checkout under test. See docs/long-session-check.md.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { checkPage } from './long-session-sample.mjs';

const { values } = parseArgs({ options: {
  turns: { type: 'string', default: '48' }, rounds: { type: 'string', default: '3' },
} });
const turns = Number(values.turns), rounds = Number(values.rounds);
assert.ok(Number.isInteger(turns) && turns >= 2 && turns <= 128, '--turns 取值 2 至 128');
assert.ok(Number.isInteger(rounds) && rounds >= 1 && rounds <= 10, '--rounds 取值 1 至 10');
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
      if (raw.length > 2_000_000) return res.writeHead(413).end();
    }
    const { messages, stream } = JSON.parse(raw);
    // DSH may append context as separate user messages after the prompt.
    let id;
    for (let i = messages.length - 1; i >= 0 && !id; i--) {
      if (messages[i].role === 'user') id = JSON.stringify(messages[i].content).match(/ZMQUESTION(\d+|SHORT|RESUME)X/)?.[1];
    }
    if (!id || !stream) return res.writeHead(400).end();
    calls++;
    if (id === 'RESUME') {
      const history = messages.filter(message => message.role === 'assistant').map(m => JSON.stringify(m.content));
      historyVerified = !raw.includes(longDraft) && history.length === turns && history.every((text, i) => text.includes(marker(i + 1)));
    }
    const content = reply(id);
    if (/^\d+$/.test(id)) answerBytes += Buffer.byteLength(content);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const [delta, finish_reason] of [[{ role: 'assistant', content }, null], [{}, 'stop']]) {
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
async function send(key, id) {
  stage = '发送 ' + id;
  const text = '验证会话 ZMQUESTION' + id + 'X';
  await editor.click();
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
  await switchTo(shortKey, 'SHORT');
  assert.equal((await editor.innerText()).trim(), '', '短会话不应出现长会话草稿');
  await switchTo(longKey, turns);
  await editor.filter({ hasText: longDraft }).waitFor();
  assert.equal((await editor.innerText()).trim(), longDraft, '长会话草稿缺失或重复');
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

async function stop() {
  try { await browser?.close(); }
  finally { if (child) await terminateChild(child); }
}

let expired = false;
function interrupt() {
  expired = true;
  void stop().catch(() => {});
}
const timeoutMinutes = turns > 96 ? 6 : 3;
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
  process.chdir(workspace);
  // Keep stdout machine-readable. The Go bridge is deliberately absent.
  console.log = (...args) => {
    if (!String(args[0]).startsWith('ZMZAI Go 未启用')) console.error(...args);
  };
  const launcher = await import(pathToFileURL(join(root, 'muzhi-start.mjs')));
  terminateChild = launcher.terminateChild;
  await new Promise((resolve, reject) => fixture.once('error', reject).listen(0, '127.0.0.1', resolve));
  const gateway = { url: 'http://127.0.0.1:' + fixture.address().port, capability: 'fixture' };
  browser = await chromium.launch({
    channel: 'chrome', headless: true, timeout: 20_000,
    handleSIGINT: false, handleSIGTERM: false,
    args: ['--disable-crashpad-for-testing', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  async function open(firstRun = false) {
    stage = '启动工作台';
    if (expired) throw new Error('已中断');
    const app = await launcher.startDsh({ models: [{ model, maxInputTokens: 1_000_000 }] }, gateway, {
      homeDir, workspace, tempDir: base, goBridgeDir: join(base, 'no-go'), onChild: c => { child = c; },
      extraPatch: [{ id: 'session-title-llm', disabled: true }],
    });
    page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(15_000);
    page.on('pageerror', () => pageErrors++);
    cdp = await page.context().newCDPSession(page);
    await page.goto(app.url);
    editor = page.locator('[data-composer-input]').last();
    if (firstRun) await page.getByRole('button', { name: '继续', exact: true }).first().click();
    await page.locator(selected).waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('[data-composer-input]')].at(-1)?.isContentEditable);
    return page.locator(selected).getAttribute('data-row-key');
  }

  const short = await open(true);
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
  for (let i = 1; i <= turns; i++) await send(long, i);
  const seedMs = elapsed(seedStart);
  const seededMemory = await memory();
  await page.close();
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
    samples.push({
      toShortMs: await switchTo(short, 'SHORT'),
      toLongMs: await switchTo(long, turns),
      longDraftMs: await typeDraft(),
    });
  }
  const switchedMemory = await memory();
  await checkDraft(long, short);
  const pages = await checkScroll(long, checkPage(await readPage(), turns, null));
  const expandedMemory = await memory();
  await send(long, 'RESUME');
  assert.equal(calls, turns + 2, '模型请求数异常');
  assert.ok(historyVerified, '续发时历史回复缺失、乱序或带入未发送的草稿');
  assert.equal(pageErrors, 0, '页面出现未捕获异常');
  process.stdout.write(JSON.stringify({
    dsh, node: process.version, chrome: browser.version(), turns, rounds, calls, answerBytes, historyVerified,
    seedMs, shortDraftMs, reopenMs, firstOpenMs, samples,
    history: { first: initial, mounted: cold.length, pages, draftVerified: true },
    memory: { short: shortMemory, seeded: seededMemory, reopened: reopenedMemory, switched: switchedMemory, expanded: expandedMemory },
  }, null, 2) + '\n');
} catch (error) {
  const message = expired ? '收到中断或超出 ' + timeoutMinutes + ' 分钟时限' : error.message.replace(/\?token=\S+/g, '?token=…');
  throw new Error(stage + '失败，' + message);
} finally {
  clearTimeout(deadline);
  try { await stop(); }
  finally {
    fixture.close();
    fixture.closeAllConnections();
    process.chdir(root);
    await rm(base, { recursive: true, force: true, maxRetries: 3 });
  }
}
