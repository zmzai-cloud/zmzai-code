import test from 'node:test';
import assert from 'node:assert/strict';
import { collectSearch } from './scripts/verify-history-scale.mjs';

const hits = (...ids) => ({ type: 'matches', items: ids.map(sessionId => ({ sessionId })) });
const end = { type: 'done', complete: true, available: true, hasMore: false };

// Deterministic asynchronous boundaries around index catch-up, which can finish
// before the first request on a fast machine. The CLI uses the real DSH service.
test('索引未就绪时替换当前窗口，翻页只跳过已完成的会话，归档筛选保持不变', async () => {
  const requests = [];
  async function* searchStream(request) {
    requests.push(request);
    switch (requests.length) {
      case 1: yield hits('stale'); yield { ...end, complete: false, progress: { state: 'indexing' } }; return;
      case 2: yield hits('a'); yield hits('b'); yield { ...end, hasMore: true }; return;
      case 3: yield hits('c'); yield end; return;
      default: assert.fail('多余搜索');
    }
  }
  const result = await collectSearch({ searchStream }, '检查订单', 'only');
  assert.deepEqual(result.items.map(item => item.sessionId), ['a', 'b', 'c']);
  assert.deepEqual(result.pages, [2, 1]);
  assert.equal(result.retries, 1);
  assert.deepEqual(requests, [
    { query: '检查订单', archived: 'only' },
    { query: '检查订单', archived: 'only', continuation: true },
    { query: '检查订单', archived: 'only', continuation: true, expanded: true, seen: ['a', 'b'] },
  ]);
});

test('空结果有明确结束帧，索引未启用、缺少结束帧和无法推进的分页都不得记为通过', async () => {
  const run = (...frames) => collectSearch({ async *searchStream() { yield* frames; } }, '遗漏');
  const empty = await run(end);
  assert.equal(empty.firstHitMs, null);
  assert.deepEqual(empty.items, []);
  await assert.rejects(run({ ...end, available: false }), /未启用/);
  await assert.rejects(run(hits('a')), /结束/);
  await assert.rejects(run({ ...end, hasMore: true }), /未前进/);
  await assert.rejects(run(hits('a'), { ...end, hasMore: true }), /重复/);
  await assert.rejects(run({ ...end, complete: false, progress: { state: 'settled' } }), /索引不完整/);
});
