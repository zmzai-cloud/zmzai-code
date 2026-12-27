import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { customizeWorkbench } from './scripts/rebrand-client.cjs';
import jump from './scripts/history-jump.cjs';

test('保留全文搜索的事件序号，标题命中不生成虚假的位置', async () => {
  const source = await readFile('node_modules/@deepseek-ai/dsh-api-session-controller/lib/index.js', 'utf8');
  const patched = jump.patchSearchHost(source);
  assert.equal(jump.patchSearchHost(patched), patched);
  const items = /items: frame\.items\.map\(\(hit\) => \(\{[\s\S]*?\}\)\)/.exec(patched);
  assert.ok(items);
  const map = Function('frame', 'return ({' + items[0] + '}).items');
  const result = map({ items: [
    { sessionId: 'a', match: { field: 'prompt', seq: 17, snippet: '订单', highlights: [] } },
    { sessionId: 'b', match: { field: 'title', seq: null, snippet: '订单', highlights: [] } },
  ] });
  assert.equal(result[0].zmzaiSeq, 17);
  assert.equal(result[1].zmzaiSeq, null);
  assert.throws(() => jump.patchSearchHost(''), /搜索/);
});

test('重复准备聊天资源不叠加监听器，原生聊天接口变化应停止构建', async () => {
  const name = 'dsh-client-ui-chat';
  const source = await readFile('node_modules/@deepseek-ai/' + name + '/lib/client.js', 'utf8');
  const patched = customizeWorkbench(name, source);
  assert.equal(customizeWorkbench(name, patched), patched);
  assert.throws(() => customizeWorkbench(name, patched.replace('const{listRef}=scroll;', '')), /搜索/);
});

test('未挂载时只保留最后一次正文定位，选择其它会话、标题或缺失序号会取消', t => {
  const host = new EventTarget();
  const visit = jump.visitHistory;
  const ready = () => host.dispatchEvent(new Event('zmzai-search-ready'));
  const first = { id: 'first', field: 'prompt', zmzaiSeq: 4 };
  const second = { id: 'second', field: 'response', zmzaiSeq: 9 };
  t.after(() => host.dispatchEvent(new Event('zmzai-search-cancel')));
  visit(host, first);
  visit(host, second);
  const hits = [];
  host.addEventListener('zmzai-search-jump', e => {
    hits.push(e.detail);
    e.preventDefault();
  });
  ready();
  ready();
  assert.deepEqual(hits.map(h => [h.id, h.seq]), [['second', 9]]);
  assert.equal(hits[0].signal.aborted, false);
  host.dispatchEvent(new Event('pointerdown'));
  assert.equal(hits[0].signal.aborted, true);
  visit(host, first);
  visit(host, { ...second, field: 'title' });
  assert.equal(hits[1].signal.aborted, true);
  visit(host, { ...second, zmzaiSeq: null });
  visit(host, { ...second, zmzaiSeq: -1 });
  visit(host, { ...second, field: 'thinking' });
  ready();
  assert.equal(hits.length, 2);
});
