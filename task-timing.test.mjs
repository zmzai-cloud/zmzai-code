import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assistantStreamFirstTokenTime } from '@deepseek-ai/dsh-llm/assistant-stream';
import { taskTiming } from './scripts/task-timing.cjs';

const event = (type, time, fields = {}) => ({ type, time, data: { turn: 5, step: 1, ...fields } });
const result = (id, time) => event('tool/result', time, { message: { source: { callId: id } } });

test('任务计时按 step 配对模型，按 callId 累计并发工具，排除其他轮次', () => {
  const events = [
    event('turn/start', 100),
    event('step/start', 110),
    event('assistant/message', 130, {
      stream: [{ type: 'tool-call-chunks', time0: 115, name: 'bash', args: [''], dt: [] }],
    }),
    event('tool/call', 131, { callId: 'a' }),
    event('tool/call', 132, { callId: 'constructor' }),
    event('tool/call', 133, { callId: 'a', turn: 6 }),
    result('constructor', 150),
    result('a', 165),
    event('step/end', 166),
    event('step/start', 170, { step: 2 }),
    event('assistant/message', 180, { step: 2 }),
    event('step/end', 181, { step: 2 }),
    event('turn/end', 185),
  ];
  assert.deepEqual(taskTiming(events), {
    durationMs: 85, modelMs: 30, firstTokenMs: 5, steps: 2, retries: 0, toolMs: 52, toolCalls: 2,
  });
});

test('首 token 与 DSH 紧凑流读取一致，跳过空片段和非 token 事件', () => {
  for (const stream of [
    [{ type: 'text-chunks', time0: 12, texts: ['', '', 'a'], dt: [4, 3] }],
    [{ type: 'reasoning-chunks', time0: 10, texts: ['a'], dt: [] }],
    [{ type: 'tool-call-chunks', time0: 11, args: ['', '{}'], dt: [2] }],
    [{ type: 'chunk', time: 11, chunk: { type: 'usage' } },
      { type: 'chunk', time: 16, chunk: { type: 'text-delta', text: 'a' } }],
    [],
  ]) {
    const reading = taskTiming([
      event('turn/start', 0), event('step/start', 10), event('assistant/message', 20, { stream }),
      event('step/end', 21), event('turn/end', 22),
    ]);
    const time = assistantStreamFirstTokenTime(stream);
    assert.equal(reading.firstTokenMs, time === undefined ? null : time - 10);
  }
});

test('首 token 保留首次尝试，重试仅计实际启动次数', () => {
  const readings = taskTiming([
    event('turn/start', 0), event('step/start', 10),
    event('assistant/attempt', 30, { stream: [{ type: 'text-chunks', time0: 20, texts: ['a'], dt: [] }] }),
    event('llm/retry', 31), event('llm/retry-started', 45),
    event('assistant/attempt', 55, { stream: [{ type: 'text-chunks', time0: 50, texts: ['b'], dt: [] }] }),
    event('llm/retry', 56), event('step/end', 60), event('turn/end', 60),
  ]);
  assert.deepEqual(readings, {
    durationMs: 60, modelMs: null, firstTokenMs: 10, steps: 1, retries: 1, toolMs: null, toolCalls: 0,
  });
});

test('历史截断、缺失配对与不完整时间戳都不报告伪零值', () => {
  const events = [
    event('turn/start', 1), event('step/start', 2), event('assistant/message', undefined),
    event('tool/call', 4, { callId: 'a' }), event('step/end', 6), event('turn/end', 7),
  ];
  for (const partial of [[], events.slice(1), events.slice(0, -1)]) {
    assert.ok(Object.values(taskTiming(partial)).every(value => value === null));
  }
  assert.deepEqual(taskTiming(events), {
    durationMs: 6, modelMs: null, firstTokenMs: null, steps: 1, retries: 0, toolMs: null, toolCalls: 1,
  });
});
