import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPage } from './scripts/long-session-sample.mjs';

test('长历史冷开只挂载页尾，向前分页须有进展，直到第一轮', () => {
  assert.equal(checkPage([3, 4, 5], 5, null), 3);
  assert.equal(checkPage([1, 2, 3, 4, 5], 5, 3), 1);
  assert.throws(() => checkPage([3, 4, 5], 5, 3), /未前进/);
  assert.throws(() => checkPage(Array.from({length: 26}, (_, n) => n + 1), 26, null), /首次挂载/);
});

test('长历史不得漏轮、乱序、重复渲染或串入另一会话', () => {
  for (const page of [[], [1, 2], [1, 2, 2, 3], [1, 3], [3, 2, 1], [0, 1, 2, 3], ['SHORT', 2, 3]]) {
    assert.throws(() => checkPage(page, 3, null));
  }
});
