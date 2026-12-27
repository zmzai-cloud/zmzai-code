import assert from 'node:assert/strict';

// DSH asks for a tail of 50 messages. This fixture contains at least a user
// and an assistant message per turn. This limit is only for the cold page.
export function checkPage(ids, turns, previousFirst) {
  const first = ids[0];
  assert.ok(Number.isInteger(first) && first >= 1 && first <= turns, '历史页轮次异常');
  assert.deepEqual(ids, Array.from({ length: turns - first + 1 }, (_, offset) => first + offset),
    '历史页包含缺失、乱序或重复回复');
  if (previousFirst === null) assert.ok(ids.length <= 25, '首次挂载超过 25 轮，请核对分页');
  else assert.ok(first < previousFirst, '翻页后历史记录未前进');
  return first;
}
