// Run with Node 24 against a prepared Code tree. See docs/history-scale-check.md.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const elapsed = start => +(performance.now() - start).toFixed(2);
const model = 'history-scale';
const title = '核对订单状态';
const order = i => String(i + 1).padStart(4, '0');
const question = i => '流水号K' + order(i) + 'X';
const answer = i => '回执号R' + order(i) + 'X';
const archivedIndex = 1;
const signal = () => AbortSignal.timeout(15_000);

// The native sidebar replaces an incomplete window and retains only the pages
// committed before it. A partial cold index cannot establish zero matches.
export async function collectSearch(sessions, query, archived = 'exclude') {
  const started = performance.now(), timeout = AbortSignal.timeout(60_000);
  const items = [], pages = [], seen = new Set();
  let retries = 0, firstHitMs = null;
  for (;;) {
    timeout.throwIfAborted();
    const request = {
      query, archived,
      ...(seen.size || retries ? { continuation: true } : {}),
      ...(seen.size ? { expanded: true, seen: [...seen] } : {}),
    };
    const page = [];
    let done;
    for await (const frame of sessions.searchStream(request, timeout)) {
      if (frame.type === 'matches') {
        if (frame.items.length && firstHitMs === null) firstHitMs = elapsed(started);
        page.push(...frame.items);
      } else if (frame.type === 'done') done = frame;
    }
    assert.ok(done, '搜索流缺少结束帧');
    assert.ok(done.available, '未启用全文搜索');
    if (!done.complete) {
      assert.ok(!done.progress || done.progress.state === 'indexing', '索引不完整，已停止构建');
      retries++;
      await sleep(50, null, { signal: timeout });
      continue;
    }
    for (const item of page) {
      assert.ok(!seen.has(item.sessionId), '同一会话重复出现');
      seen.add(item.sessionId);
      items.push(item);
    }
    pages.push(page.length);
    if (!done.hasMore) return { items, pages, retries, firstHitMs, totalMs: elapsed(started) };
    assert.ok(page.length, '搜索分页未前进');
  }
}

async function waitFor(label, check, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  do {
    const value = await check();
    if (value) return value;
    await sleep(25);
  } while (Date.now() < deadline);
  throw Error('等待超时，' + label);
}
const read = path => readFile(path, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
});

async function seed({ sessionController: sessions, workspaceRegistry, workspaceController, sessionPersistence }, { paths, count }) {
  const projects = [await workspaceRegistry.initializeDefault(async () => paths[0]), await workspaceRegistry.create(paths[1])];
  const ids = [];
  async function write(i) {
    const { sessionId } = await sessions.create({ workspaceId: projects[i % 2].id });
    ids[i] = sessionId;
    const { accepted } = await sessions.prompt({
      sessionId, requestId: crypto.randomUUID(), mode: 'queue',
      content: [{ type: 'text', text: '请核对本批次的' + question(i) }],
    }, signal());
    assert.ok(accepted);
    await waitFor(question(i), async () => {
      const { records } = await sessions.events({ address: { kind: 'session', sessionId }, maxMessages: 10 }, signal());
      const end = records.find(row => row.event?.type === 'turn/end');
      if (!end) return false;
      assert.equal(end.event.data.reason.kind, 'completed');
      return true;
    });
    await sessions.rename({ sessionId, title });
  }
  for (let i = 0; i < count; i += 4) {
    await Promise.all(Array.from({ length: Math.min(4, count - i) }, (_, k) => write(i + k)));
  }
  assert.equal(new Set(ids).size, count);
  await workspaceController.archiveSession({ sessionId: ids[archivedIndex] });
  // rename() appends a live event. Do not terminate the writer until even the
  // final batch of titles has crossed the persistence barrier.
  await sessionPersistence.flush();
  return ids;
}

async function measure({ sessionController: sessions }, { ids, paths }) {
  const samples = {};
  async function check(label, query, expected, field, archived = 'exclude') {
    const { items, ...metrics } = await collectSearch(sessions, query, archived);
    const found = new Set(items.map(hit => hit.sessionId));
    const missing = expected.filter(id => !found.has(id)).map(id => ids.indexOf(id) + 1);
    assert.deepEqual(missing, [], label + ' 漏掉的会话序号');
    assert.equal(items.length, expected.length, label);
    for (const hit of items) {
      assert.equal(hit.field, field, label);
      assert.equal(hit.title, title, label);
      assert.ok(hit.snippet.includes(query), label);
    }
    samples[label] = { matches: items.length, ...metrics };
  }
  await check('cold', answer(0), [ids[0]], 'response');
  await check('warm', answer(0), [ids[0]], 'response');
  const middle = Math.floor(ids.length / 2), last = ids.length - 1;
  await check('middle', question(middle), [ids[middle]], 'prompt');
  await check('latest', answer(last), [ids[last]], 'response');
  await check('missing', '不会出现的外部核验凭证', []);
  await check('hidden', question(archivedIndex), []);
  await check('archived', question(archivedIndex), [ids[archivedIndex]], 'prompt', 'only');
  await check('titles', title, ids.filter((_, i) => i !== archivedIndex), 'title');
  await check('all', title, ids, 'title', 'include');
  await check('allBodies', '已核对本批次订单', ids, 'response', 'include');
  assert.ok(samples.all.pages.length > 1, '同名结果不足以触发分页');

  const start = performance.now();
  const { items } = await sessions.list({}, signal());
  const listMs = elapsed(start);
  const byId = new Map(items.map(item => [item.sessionId, item]));
  assert.equal(items.length, ids.length);
  for (const [i, id] of ids.entries()) {
    const row = byId.get(id);
    assert.equal(row?.cwd, paths[i % 2]);
    assert.equal(row.agentAvailable, false, '历史搜索意外激活会话');
  }
  return { samples, listMs, rssMiB: +(process.memoryUsage().rss / 2 ** 20).toFixed(1) };
}

// The launcher inserts this same file as a short-lived Cordis plugin. Both
// phases use the live API. The fixture contains no copied logs or search data.
export const inject = ['sessionController', 'workspaceRegistry', 'workspaceController', 'sessionPersistence'];
export function apply(ctx, config) {
  async function publish(value) {
    await writeFile(config.result + '.tmp', JSON.stringify(value));
    await rename(config.result + '.tmp', config.result);
  }
  waitFor('工作台就绪', () => read(config.ready))
    .then(() => config.ids ? measure(ctx, config) : seed(ctx, config))
    .then(publish, error => publish({ error: error.stack }));
}

async function verifySearchUI(url,count) {
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({channel:'chrome',args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  try {
    const page=await browser.newPage();
    await page.goto(url);
    const button=name=>page.getByRole('button',{name,exact:true}).first();
    await button('继续').click();
    await button('搜索会话').click();
    const input=page.getByPlaceholder('搜索会话',{exact:true});
    const rows=page.getByRole('tree',{name:'搜索结果'}).getByRole('treeitem');
    const times=[];
    for(let i=0;i<24;i++) {
      const term=answer(i===0 ? 0 : 2+Math.floor((i-1)*(count-3)/22));
      const start=performance.now();
      await input.fill(term);
      await page.waitForFunction(term=>[...document.querySelectorAll('[role="treeitem"]')].some(el=>{
        if(!el.textContent.includes(term) || el.closest('[inert],[aria-disabled="true"]')) return false;
        const rect=el.getBoundingClientRect();
        return rect.width>0 && rect.height>0 && el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
      }),term,{timeout:5000});
      times.push(elapsed(start));
      await rows.filter({hasText:term}).click({trial:true,timeout:3000});
    }
    await input.fill(answer(0));
    await input.fill('没有匹配的本地记录');
    await page.getByText('未找到匹配的会话',{exact:true}).waitFor();
    assert.equal(await rows.count(),0);
    return {times,p95:times.slice().sort((a,b)=>a-b)[Math.ceil(times.length*.95)-1]};
  } finally {await browser.close();}
}

async function verify() {
  const { values } = parseArgs({ options: {
    root: { type: 'string' }, sessions: { type: 'string', default: '240' }, 'compare-warmup': { type: 'boolean' }, web:{type:'boolean'},
  } });
  const compare = values['compare-warmup'];
  const count = Number(values.sessions);
  assert.ok(Number.isInteger(count) && count >= 24 && count <= 1000, '--sessions 取值 24 至 1000');
  const cwd = process.cwd(), root = await realpath(values.root ?? cwd);
  const dsh = JSON.parse(await readFile(join(root, 'node_modules/@deepseek-ai/dsh/package.json'), 'utf8')).version;
  const base = await realpath(await mkdtemp(join(tmpdir(), 'zmzai-history-scale-')));
  const homeDir = join(base, 'home'), paths = [join(base, '甲', 'orders'), join(base, '乙', 'orders')];
  const answered = new Set();
  let calls = 0;
  const fixture = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/relay/chat/completions'
      || req.headers.authorization !== 'Bearer fixture') return res.writeHead(404).end();
    calls++;
    try {
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) body += chunk;
      const { messages } = JSON.parse(body);
      const prompts = messages.filter(m => m.role === 'user');
      const i = Number(JSON.stringify(prompts).match(/流水号K(\d{4})X/)?.[1]) - 1;
      if (!(i >= 0 && i < count)) return res.writeHead(400).end();
      answered.add(i);
      const content = '已核对本批次订单，' + answer(i) + '。';
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const [delta, finish_reason] of [[{ role: 'assistant', content }, null], [{}, 'stop']]) {
        const choices = [{ index: 0, delta, finish_reason }];
        res.write('data: ' + JSON.stringify({ model, object: 'chat.completion.chunk', choices }) + '\n\n');
      }
      res.end('data: [DONE]\n\n');
    } catch { res.destroy(); }
  });

  try {
    for (const key of Object.keys(process.env)) {
      if (!/^(PATH|LANG|SHELL|SYSTEMROOT|WINDIR)$/i.test(key)) delete process.env[key];
    }
    Object.assign(process.env, { HOME: base, USERPROFILE: base, TEMP: base, TMP: base, TMPDIR: base, ZMZAI_DSH_HOME: homeDir });
    process.chdir(base);
    // Go is intentionally absent in the fixture. Keep stdout valid JSON.
    console.log = (...args) => {
      if (!String(args[0]).startsWith('ZMZAI Go 未启用')) console.error(...args);
    };
    for (const path of paths) await mkdir(path, { recursive: true });
    const launcher = await import(pathToFileURL(join(root, 'muzhi-start.mjs')));
    await new Promise((ok, fail) => fixture.once('error', fail).listen(0, '127.0.0.1', ok));
    const gateway = { url: 'http://127.0.0.1:' + fixture.address().port, capability: 'fixture' };

    async function launch(phase, ids, options = { warmup: false }) {
      const ready = join(base, phase + '.ready'), result = join(base, phase + '.json');
      const config = { paths, count, ready, result, ...(ids ? { ids } : {}) };
      const indexPath = options ? join(base, phase + '.sqlite') : join(homeDir, 'cache', 'session-search');
      async function indexOpened() {
        try {
          if (!options) return (await readdir(indexPath)).some(name => name.endsWith('.sqlite'));
          return (await stat(indexPath)).isFile();
        } catch (error) {
          if (error.code === 'ENOENT') return false;
          throw error;
        }
      }
      assert.equal(await indexOpened(), false, '各组必须使用独立的空索引');
      let child;
      try {
        const started = performance.now();
        const app=await launcher.startDsh({ models: [{ model }] }, gateway, {
          homeDir, workspace: paths[0], tempDir: base, goBridgeDir: join(base, 'scale-go-disabled'),
          onChild: c => { child = c; },
          extraPatch: [
            { id: 'session-title-llm', disabled: true },
            ...(options ? [{ id: 'session-search-sqlite', config: { ...options, indexPath } }] : []),
            { insert: [{ id: 'history-scale', name: import.meta.url, inject, config }] },
          ],
        });
        const startupMs = elapsed(started);
        // Equal time in the foreground for every arm. The plugin will not
        // issue its first query until this signal has been written.
        const idleMs = compare && ids ? 3000 : 0;
        if (idleMs) await sleep(idleMs);
        const openedBeforeQuery = await indexOpened();
        await writeFile(ready, 'ready');
        const value = JSON.parse(await waitFor(phase, () => {
          if (child.exitCode !== null || child.signalCode) throw Error('工作台提前退出');
          return read(result);
        }, 300_000));
        if (value.error) throw Error(value.error);
        if (!ids) return value;
        if(values.web && phase==='search') value.web=await verifySearchUI(app.url,count);
        return { startupMs, idleMs, openedBeforeQuery, ...value };
      } finally {
        if (child) await launcher.terminateChild(child);
      }
    }
    const start = performance.now();
    const ids = await launch('seed');
    const seedMs = elapsed(start);
    assert.equal(ids.length, count);
    assert.equal(answered.size, count);
    assert.equal(calls, count);
    const result = await launch('search', ids);
    assert.equal(result.openedBeforeQuery, false, '关闭预热后查询前不应打开新索引');
    const indexBytes = (await stat(join(base, 'search.sqlite'))).size;
    assert.ok(indexBytes > 0);
    let comparison;
    if (compare) {
      // Cordis replaces the whole config. Omit the final override to exercise
      // the real launcher settings and the isolated home's default cache.
      const previous = await launch('previous', ids, { warmupDelayMs: 5000, buildSessions: 2, buildSliceMs: 50 });
      const current = await launch('current', ids, null);
      assert.ok(current.openedBeforeQuery, '工作台未在首查之前启动背景索引');
      comparison = { previous, current };
    }
    assert.equal(calls, count, '搜索阶段触发额外模型调用');
    process.stdout.write(JSON.stringify({
      dsh, node: process.version, sessions: count, seedMs, calls, searchCalls: calls - count, indexBytes, ...result, comparison,
    }, null, 2) + '\n');
  } finally {
    fixture.close();
    fixture.closeAllConnections();
    process.chdir(cwd);
    await rm(base, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (import.meta.main || process.argv[1] === import.meta.filename) await verify();
