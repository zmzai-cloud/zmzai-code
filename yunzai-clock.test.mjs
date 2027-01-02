import assert from 'node:assert/strict';
import test from 'node:test';
import { createObserver } from './electron/yunzai/observer.mjs';
import { createGrowth, growthView, settle } from './electron/yunzai/growth.mjs';

const minute = 60_000, base = new Date(2026, 0, 19, 8).getTime();
function timeline() {
  const events = [];
  const observer = createObserver(e => events.push(e));
  const at = m => base + m * minute;
  const emit = (type, m, body = {}, id = 'main') => observer.event({
    id, header: id === 'main' ? {} : { origin: 'subagent', parentSession: 'main' },
  }, { type, time: at(m), data: { turn: 1, step: 1, ...body } });
  const result = (callId, m, id) => emit('tool/result', m, { message: { source: { callId } } }, id);
  const reply = (m, id) => emit('assistant/message', m, { message: { content: [{ type: 'text', text: '答复' }] } }, id);
  const end = (m, id) => emit('turn/end', m, { reason: 'completed' }, id);
  const minutes = m => {
    const { since, elapsed } = events.at(-1);
    return (elapsed + (since === null ? 0 : at(m) - since)) / minute;
  };
  const finish = (m, expected) => {
    reply(m);
    end(m);
    const g = createGrowth();
    settle(g, events.at(-1).round);
    assert.equal(growthView(g, base).today.entries[0].activeMinutes, expected);
    assert.equal(minutes(m), expected);
  };
  emit('turn/start', 0);
  emit('user/message', 0, { source: { kind: 'user' } });
  return { emit, result, reply, end, minutes, finish, observer };
}

test('云崽失败尝试立即撤销预估，实际时钟和结算都排除失败与退避', () => {
  const { emit, minutes, finish } = timeline();
  emit('step/start', 0);
  assert.equal(minutes(30), 30);
  emit('assistant/attempt', 32);
  assert.equal(minutes(32), 0);
  emit('llm/retry', 32);
  emit('llm/retry-started', 33);
  assert.equal(minutes(33), 0);
  emit('llm/retry', 35);
  emit('llm/retry-started', 38);
  assert.equal(minutes(38), 0);
  finish(39, 1);
});

test('云崽撤销父轮估算时保留子任务的有效段、并行未决段，之后只撤回失败子任务', () => {
  const { emit, result, minutes, finish, end } = timeline();
  emit('step/start', 0);
  emit('turn/start', 1, {}, 'child');
  emit('tool/call', 3, { callId: 'cmd' }, 'child');
  emit('turn/start', 5, {}, 'retry');
  emit('step/start', 6, {}, 'retry');
  emit('llm/retry', 12);
  assert.equal(minutes(12), 9);
  result('cmd', 14, 'child');
  end(15, 'child');
  assert.equal(minutes(16), 13);
  emit('assistant/attempt', 18, {}, 'retry');
  assert.equal(minutes(19), 11);
  emit('llm/retry-started', 20);
  finish(24, 15);
});

test('云崽仅暂停正在等授权的工具，并行工具继续计时，休眠不跨段', () => {
  const { emit, result, minutes, finish, observer } = timeline();
  emit('tool/call', 1, { callId: 'a' });
  emit('tool/call', 2, { callId: 'b' });
  emit('approval/asked', 3, { id: 'req', callId: 'a' });
  assert.equal(minutes(6), 5);
  result('b', 8);
  assert.equal(minutes(10), 7);
  emit('approval/decided', 11, { id: 'req' });
  observer.sleep(true, base + 12 * minute);
  observer.sleep(false, base + 42 * minute);
  result('a', 44);
  assert.equal(minutes(44), 10);
  emit('step/start', 45, { step: 2 });
  finish(47, 12);
});

test('云崽不把结束时仍无回执的模型或工具、等待提问的耗时作为已确认工作', () => {
  const { emit, minutes, finish, end } = timeline();
  emit('tool/call', 1, { name: 'ask_user_question', callId: 'ask' });
  assert.equal(minutes(5), 0);
  emit('turn/start', 5, {}, 'child');
  emit('step/start', 6, {}, 'child');
  end(21, 'child');
  assert.equal(minutes(21), 0);
  emit('tool/call', 22, { callId: 'missing' });
  emit('step/start', 30, { step: 2 });
  finish(33, 3);
});
