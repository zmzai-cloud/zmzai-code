// Node 24 + Chrome, from the prepared Code tree. Use --root to test an unpacked app.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const title = '检查订单状态';
const cases = [
  { dir: 'orders', question: '核对门店自提的流程', answer: '取货时需核销订单，并记录提货时间。' },
  { dir: 'checkout-api', question: '核对付款完成后的流程', answer: '支付回调重试会复用原订单号。' },
];
const model = 'search-fixture';
async function waitFor(label, test, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs;
  do {
    const result = await test();
    if (result) return result;
    await sleep(100);
  } while (Date.now() < deadline);
  throw Error('等待超时，' + label);
}
const read = path => readFile(path, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
});

// In the DSH process, write through the real session and workspace services.
// Do not copy session logs into the fixture or feed synthetic search results.
export const inject = ['sessionController', 'workspaceRegistry'];
export function apply({ sessionController: sessions, workspaceRegistry: registry }, { base, ready, result, turns }) {
  async function seed() {
    await waitFor('工作台启动', () => read(ready));
    const ids = [];
    for (const [i, item] of cases.entries()) {
      const dir = join(base, item.dir);
      const ws = i === 0 ? await registry.initializeDefault(async () => dir) : await registry.create(dir);
      const { sessionId } = await sessions.create({ workspaceId: ws.id });
      for (let n = 1; n <= (i === 1 ? turns : 1); n++) {
        const text = n === 1 ? item.question : '确认第' + n + '批订单的交付进展';
        const { accepted } = await sessions.prompt({
          sessionId, requestId: crypto.randomUUID(), mode: 'queue', content: [{ type: 'text', text }],
        }, AbortSignal.timeout(10_000));
        assert.ok(accepted);
        await waitFor(text, async () => {
          const { records } = await sessions.events({ address: { kind: 'session', sessionId }, maxMessages: 10 }, AbortSignal.timeout(10_000));
          const done = records.find(row => row.event?.type === 'turn/end' && row.event.data.turn === n);
          if (!done) return false;
          assert.equal(done.event.data.reason.kind, 'completed');
          return true;
        });
      }
      await sessions.rename({ sessionId, title });
      ids.push(sessionId);
    }
    return ids;
  }
  async function publish(value) {
    await writeFile(result + '.tmp', JSON.stringify(value));
    await rename(result + '.tmp', result);
  }
  seed().then(publish, error => publish({ error: error.stack }));
}

async function verify() {
  const { chromium } = await import('playwright');
  const { values } = parseArgs({ options: { root: { type: 'string' }, shots: { type: 'string' }, 'native-only': { type: 'boolean' }, turns: { type: 'string' } } });
  const turns = values['native-only'] ? 1 : Number(values.turns ?? 28);
  const empty = values['native-only'] ? /^(无匹配会话|未找到匹配的会话)$/ : '未找到匹配的会话';
  assert.ok(Number.isInteger(turns) && turns >= 1 && turns <= 96);
  const cwd = process.cwd();
  const shots = values.shots && resolve(values.shots);
  const root = await realpath(values.root ?? cwd);
  const base = await realpath(await mkdtemp(join(tmpdir(), 'zmzai-search-')));
  const homeDir = join(base, 'home'), ready = join(base, 'ready'), result = join(base, 'seed.json');
  const served = [], errors = [];
  const fixture = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/relay/chat/completions'
      || req.headers.authorization !== 'Bearer fixture') return res.writeHead(404).end();
    try {
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) body += chunk;
      const { messages } = JSON.parse(body);
      const item = cases.find(c => messages.some(m => m.role === 'user' && JSON.stringify(m.content).includes(c.question)));
      if (!item) return res.writeHead(400).end();
      served.push(item.dir);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const n = messages.filter(m => m.role === 'assistant').length + 1;
      const content = n === 1 ? item.answer : n === 2 ? [
        '## 交付清单', ...Array.from({ length: 48 }, (_, i) => '- 订单号 ORD-' + (3201 + i) + ' 已签收'),
        '清单核对完毕，物流异常复核交给售后同事跟进。',
      ].join('\n') : '第' + n + '批订单已按时交付。';
      for (const [delta, finish_reason] of [[{ role: 'assistant', content }, null], [{}, 'stop']]) {
        const choices = [{ index: 0, delta, finish_reason }];
        res.write('data: ' + JSON.stringify({ model, object: 'chat.completion.chunk', choices }) + '\n\n');
      }
      res.end('data: [DONE]\n\n');
    } catch { res.destroy(); }
  });
  let browser, page, child, launcher;
  const capture = name => shots && page.screenshot({ path: join(shots, name + '.png'), animations: 'disabled' });
  try {
    for (const key of Object.keys(process.env)) {
      if (!/^(PATH|LANG|SHELL|SYSTEMROOT|WINDIR)$/i.test(key)) delete process.env[key];
    }
    Object.assign(process.env, { HOME: base, USERPROFILE: base, TEMP: base, TMP: base, TMPDIR: base, ZMZAI_DSH_HOME: homeDir });
    process.chdir(base);
    if (shots) await mkdir(shots, { recursive: true });
    for (const { dir } of cases) await mkdir(join(base, dir));
    launcher = await import(pathToFileURL(join(root, 'muzhi-start.mjs')));
    await new Promise((ok, fail) => fixture.once('error', fail).listen(0, '127.0.0.1', ok));
    const gateway = { url: 'http://127.0.0.1:' + fixture.address().port, capability: 'fixture' };
    browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    let ids;
    for (const seed of [true, false]) {
      const app = await launcher.startDsh({ models: [{ model }] }, gateway, {
        homeDir, workspace: join(base, cases[0].dir), tempDir: base, goBridgeDir: join(base, 'search-go-disabled'),
        onChild: c => { child = c; },
        extraPatch: [
          { id: 'session-title-llm', disabled: true },
          ...(seed ? [{ insert: [{ id: 'seed-search', name: import.meta.url, inject, config: { base, ready, result, turns } }] }] : []),
        ],
      });
      if (seed) {
        await writeFile(ready, 'ready');
        ids = JSON.parse(await waitFor('生成历史', () => read(result), 40_000 + turns * 1000));
        if (ids.error) throw Error(ids.error);
        assert.equal(new Set(ids).size, cases.length);
      }
      page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(app.url);
      const button = name => page.getByRole('button', { name, exact: true });
      if (seed) {
        const welcome = button('继续').first();
        await welcome.click();
        await welcome.waitFor({ state: 'hidden' });
      }
      const input = page.getByPlaceholder('搜索会话', { exact: true });
      const rows = page.getByRole('tree', { name: '搜索结果' }).getByRole('treeitem');
      const center = () => page.getByText('任务中心', { exact: true }).first().click();
      const favorites = page.locator('[data-zmzai-tasks] [data-filter=favorites]');
      const entry = page.locator('.zm-tc-entry[data-session-id="' + ids[0] + '"]');
      const star = entry.locator('.zm-tc-star');
      const favoriteOn = entry.locator('.zm-tc-star[aria-pressed=true]');
      const taskRows = page.locator('.zm-tc-row');
      async function openResult(query, i, turn = 1) {
        const row = rows.filter({ hasText: query });
        await row.waitFor();
        assert.equal(await rows.count(), 1);
        assert.ok((await row.innerText()).includes(title));
        if (!values['native-only']) {
          assert.equal(await row.locator('.zm-history-project').innerText(), cases[i].dir);
          assert.equal(await row.locator('.zm-history-project').getAttribute('title'), join(base, cases[i].dir));
        }
        assert.ok((await row.locator('mark').allTextContents()).join('').includes(query));
        if (!seed && turn === 1) await capture(i ? 'rc10-history-response' : 'rc10-history-match');
        await row.click();
        await page.locator('[data-row-key="session:' + ids[i] + '"][aria-selected="true"]').waitFor();
        if (!values['native-only']) {
          const hit = page.locator('[data-zmzai-search-hit]');
          await hit.waitFor({ timeout: 5000 });
          assert.equal(await hit.getAttribute('data-chat-flow-kind'), i ? 'assistant-step' : 'user');
          assert.equal(await hit.getAttribute('data-chat-turn'), String(turn));
          assert.ok((await hit.innerText()).includes(query));
          assert.equal(await page.evaluate(() => [...CSS.highlights.get('zmzai-history')].map(range => range.toString()).join('')), query);
          await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
          assert.ok(await hit.evaluate(node => {
            const [range] = CSS.highlights.get('zmzai-history');
            const { left, top, width, height } = range.getBoundingClientRect();
            return node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
          }), '高亮文字必须可见，不能被输入框或标题挡住');
          if (!seed) await capture(turn > 1 ? 'rc10-history-long' : i ? 'rc10-history-answer' : 'rc10-history-open');
        }
        await page.locator('[data-chat-turn]').filter({ hasText: cases[i].answer }).first().waitFor();
        assert.equal(await input.inputValue(), '');
        console.log('✓', seed ? '首次' : '重启', query, '→', cases[i].dir);
      }
      if (!seed && !values['native-only']) {
        await center();
        await favoriteOn.waitFor();
        await favorites.click();
        await entry.locator('.zm-tc-row').waitFor();
        assert.equal(await taskRows.count(), 1);
        assert.equal(await entry.locator('.zm-tc-project').innerText(), 'orders');
        await capture('rc11-favorites');
        await entry.locator('.zm-tc-row').click();
        await page.locator('[data-chat-turn]').filter({ hasText: cases[0].answer }).first().waitFor();
        await capture('rc11-favorite-open');
        await center();
        await favorites.waitFor();
        assert.equal(await favorites.getAttribute('aria-pressed'), 'true');
        await star.click();
        await page.getByText('还没有收藏的会话', { exact: true }).waitFor();
        assert.equal(await taskRows.count(), 0);
        await page.locator('[data-zmzai-tasks] [data-filter=all]').click();
        await star.click();
        await favoriteOn.waitFor();
        await button('关闭任务中心').click();
        console.log('✓ 重启后收藏仍在，点同名会话回原项目，返回后可取消、重新收藏。');
      }
      await button('搜索会话').click();
      await input.fill(title);
      await rows.nth(1).waitFor();
      assert.equal(await rows.count(), cases.length);
      if (turns > 25 && !seed) {
        // A title-only hit must preserve native opening. The next result
        // revisits this same session and has to load an earlier page.
        await rows.filter({ hasText: cases[1].dir }).click();
        await page.locator('[data-chat-turn="' + turns + '"][data-chat-flow-kind="assistant-step"]').waitFor();
        assert.equal(await page.locator('[data-chat-turn="1"]').count(), 0, '重启后第一轮应在尚未加载的历史页');
        assert.equal(await page.locator('[data-zmzai-search-hit]').count(), 0, '标题搜索不应定位正文');
        await button('搜索会话').click();
        console.log('✓ 标题命中正常打开第', turns, '轮，待定位的第 1 轮尚未加载。');
      }
      await input.fill('不会出现在这两条历史中的句子');
      await page.getByText(empty, { exact: true }).waitFor();
      assert.equal(await rows.count(), 0);
      await input.fill('支付回调重试');
      await openResult('支付回调重试', 1);
      if (turns > 1) {
        await button('搜索会话').click();
        await input.fill('物流异常复核');
        await openResult('物流异常复核', 1, 2);
      }
      if (!values['native-only']) {
        await page.keyboard.press('Escape');
        await page.locator('[data-zmzai-search-hit]').waitFor({ state: 'detached' });
        assert.equal(await page.evaluate(() => CSS.highlights.has('zmzai-history')), false, '按键接管后清除高亮');
      }
      if (seed || values['native-only']) {
        await button('搜索会话').click();
        await input.fill('门店自提');
      } else {
        await page.getByText('任务中心', { exact: true }).first().click();
        await page.getByRole('searchbox', { name: '搜索任务' }).fill(' 门店自提 ');
        await page.getByText('没有符合条件的任务', { exact: true }).waitFor();
        await capture('rc10-history-entry');
        await button('搜索会话全文').click();
        await page.waitForFunction(() => document.activeElement?.value === '门店自提');
        assert.equal(await input.inputValue(), '门店自提');
      }
      await openResult('门店自提', 0);
      if (seed && !values['native-only']) {
        await center();
        await star.waitFor({ timeout: 5000 });
        assert.equal(await taskRows.count(), 2);
        await star.click();
        await favoriteOn.waitFor();
        await favorites.click();
        assert.equal(await taskRows.count(), 1);
        assert.equal(await entry.locator('.zm-tc-project').innerText(), 'orders');
        await button('关闭任务中心').click();
      }
      if (!seed) {
        if (!values['native-only']) {
          // Web and Electron register different chords. Use the one advertised by this Host.
          const shortcut = await button('搜索会话').getAttribute('aria-keyshortcuts');
          if (shortcut) {
            assert.match(shortcut, /^(Control\+Alt|Alt\+Meta|Control|Meta)\+K$/i);
            await page.keyboard.press(shortcut.replace(/K$/i, 'KeyK'));
          } else {
            assert.equal(process.platform, 'linux');
            await button('搜索会话').click();
          }
          await page.waitForFunction(() => document.activeElement?.placeholder === '搜索会话');
          assert.equal(await input.inputValue(), '', '清空搜索后快捷键不应带出旧筛选词');
          await input.press('Escape');
          await page.getByText('任务中心', { exact: true }).first().click();
          const filter = page.getByRole('searchbox', { name: '搜索任务' });
          await filter.waitFor();
          assert.equal(await filter.inputValue(), ' 门店自提 ');
          await button('关闭任务中心').click();
          console.log('✓ 任务中心带入筛选词，回到正确会话，快捷键不重复带入，任务筛选仍在。');
        }
        await button('搜索会话').click();
        await input.fill('门店自提');
        const match = rows.filter({ hasText: '门店自提' });
        await match.click({ button: 'right' });
        await page.getByRole('menu').getByText('归档会话', { exact: true }).click();
        await page.getByText(empty, { exact: true }).waitFor();
        assert.equal(await rows.count(), 0);
        await button('清除搜索').click();
        await button('视图选项').click();
        await page.getByText('仅显示已归档', { exact: true }).click();
        await button('搜索会话').click();
        await input.fill('门店自提');
        await match.waitFor();
        await match.hover();
        await match.getByRole('button', { name: '取消归档' }).click();
        await match.waitFor({ state: 'hidden' });
        if (!values['native-only']) {
          await center();
          await page.getByRole('searchbox', { name: '搜索任务' }).fill('');
          await entry.waitFor();
          assert.equal(await star.getAttribute('aria-pressed'), 'false', '归档时已移除收藏，取消归档不应自动置顶');
          await favorites.click();
          await page.getByText('还没有收藏的会话', { exact: true }).waitFor();
          console.log('✓ 归档同步移除收藏，取消归档后无过期收藏。');
        }
        console.log('✓ 归档后默认搜索隐藏，切至仅显示已归档时可找到正文并取消归档。');
      }
      await page.context().close();
      await launcher.terminateChild(child);
      child = undefined;
    }
    assert.deepEqual(served, [cases[0].dir, ...Array(turns).fill(cases[1].dir)]);
    assert.deepEqual(errors, []);
    console.log('✓ 原生历史搜索进入两条同名会话，最长', turns, '轮，无多余模型请求。');
  } catch (error) {
    if (page && !page.isClosed() && shots) await capture('rc10-search-error').catch(() => {});
    throw error;
  } finally {
    await browser?.close();
    if (child) await launcher.terminateChild(child);
    fixture.closeAllConnections();
    fixture.close();
    process.chdir(cwd);
    await rm(base, { recursive: true, force: true });
  }
}
if (import.meta.main || process.argv[1] === import.meta.filename) await verify();
