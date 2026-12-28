import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { historyFeedback, patchHistoryFeedback } from './scripts/history-feedback.cjs';

test('历史搜索仅在完整查询后提示无匹配，索引未完成和失败都有独立状态', () => {
  const partial = { status: 'ready', complete: false, progress: { state: 'indexing' } };
  assert.equal(historyFeedback(partial, 0).text, '正在整理历史会话');
  assert.equal(historyFeedback(partial, 1).text, '正在索引，结果可能不完整');
  assert.ok(historyFeedback({ ...partial, progress: { state: 'failed' } }, 1).retry);
  for (const status of ['unavailable', 'error']) assert.ok(historyFeedback({ status }, 0).retry);
  assert.equal(historyFeedback({ status: 'loading', complete: true }, 0), null);
  assert.equal(historyFeedback({ status: 'ready', complete: true }, 0).text, '未找到匹配的会话');
  assert.equal(historyFeedback({ status: 'ready', complete: true }, 2), null);
});

test('工作台搜索自动补全，取消旧请求，断流后可重试当前查询', async () => {
  const path = new URL('./node_modules/@deepseek-ai/dsh-client-ui-workspace/lib/client.js', import.meta.url);
  const client = patchHistoryFeedback(await readFile(path, 'utf8'), true);
  assert.equal(patchHistoryFeedback(client, true), client);
  assert.equal(client.split('/* zm-history-status */').length, 2);
  assert.ok(client.includes('onClick:zmRetry'));
  // Execute the actual patched effect with deterministic timers and no network.
  const start = client.indexOf('const{before}=page;const[zmAttempt');
  const end = client.indexOf(';const onSessionUnarchive=', start);
  assert.ok(start > 0 && end > start);
  let remote, attempt = 0, run, cleanup, scheduled;
  const react = {
    useReducer: reduce => [attempt, () => { attempt = reduce(attempt); }],
    useCallback: fn => fn,
    useEffect(fn, deps) { assert.ok(deps.includes(attempt)); run = fn; },
  };
  const window = { setTimeout(fn) { scheduled = fn; return 1; }, clearTimeout() { scheduled = null; } };
  function search(normalizedQuery, searchSessions) {
    cleanup?.();
    const scope = {
      react, window, normalizedQuery, searchSessions, remoteSearch: remote, page: { limit: 20 },
      setRemoteSearch: next => { remote = typeof next === 'function' ? next(remote) : next; },
      collapsed: false, scope: '', searchResultLimit: 20, archivedSearch: 'exclude',
      searchedArchive: false, searchRetryMs: 2, searchRetryMaxMs: 10, SEARCH_DEBOUNCE_MS: 0,
    };
    const retry = Function(...Object.keys(scope), client.slice(start, end) + ';return zmRefresh;')(...Object.values(scope));
    cleanup = run();
    return retry;
  }
  async function tick() {
    const callback = scheduled;
    scheduled = null;
    callback();
    await new Promise(resolve => setImmediate(resolve));
  }
  const done = { type: 'done', complete: true, available: true, hasMore: false };
  const matches = sessionId => ({ type: 'matches', items: [{ sessionId }] });
  const delayed = Promise.withResolvers();
  search('旧', async function* () { await delayed.promise; yield matches('old'); yield done; });
  await tick();
  search('新', async function* ({ continuation }) {
    yield matches('new');
    if (continuation) { yield matches('second'); yield done; }
    else yield { ...done, complete: false, progress: { state: 'indexing' } };
  });
  delayed.resolve();
  await tick();
  assert.equal(remote.complete, false);
  assert.deepEqual(remote.items, [{ sessionId: 'new' }]);
  await tick();
  assert.equal(remote.complete, true);
  assert.deepEqual(remote.items.map(item => item.sessionId), ['new', 'second']);
  const retry = search('断流', async function* () { yield matches('partial'); });
  await tick();
  assert.equal(remote.status, 'error');
  assert.equal(scheduled, null);
  retry();
  assert.equal(attempt, 1);
  search('断流', async function* () { yield done; });
  await tick();
  assert.equal(remote.status, 'ready');
  assert.equal(remote.query, '断流');
  cleanup();
});
