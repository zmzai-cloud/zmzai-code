import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Context } from '@deepseek-ai/cordis';
import { ReadonlyArraySessionData, SessionDataService } from '@deepseek-ai/dsh-session-data';
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import * as plugin from './task-projection.mjs';

const unit = plugin.taskProjectionDefinition;
const view = unit.wire.view;
const header = { cwd: '/private/customer-project' };
const start = (turn = 1) => ({ type: 'turn/start', data: { turn } });
const end = (turn = 1, kind = 'completed') => ({ type: 'turn/end', data: { turn, reason: { kind } } });
const present = (...files) => ({ type: 'deliverables/presented', data: { turn: 1, callId: 'p', files } });
const pass = '# tests 1\n# suites 0\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 5.22\n';
const fail = 'not ok 1 - private test name\n' + pass.replace('pass 1', 'pass 0').replace('fail 0', 'fail 1') + '[exit code: 1]';

function tool(step, name, args, text, meta = {}) {
  const callId = 'call_' + step;
  const message = { role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, content: [{ type: 'text', text }] };
  return [
    { type: 'tool/call', data: { turn: 1, step, callId, name, arguments: JSON.stringify(args) } },
    { type: 'tool/result', data: { turn: 1, step, message, meta } },
  ];
}
const run = (step, text, meta) => tool(step, 'bash', { command: 'node --test private.test.mjs', description: '运行测试' }, text, meta);
const edit = step => tool(step, 'edit', { file_path: 'private.mjs', new_string: 'API_KEY=private' }, 'private');
const log = events => events.flat().map((event, seq) => ({ ...event, seq, time: 1000 + seq }));
const fold = (...events) => log(events).reduce(unit.apply, unit.init(header));

test('DSH 注册后按 summaryKeys 自动重放旧记录，检查点与会话列表均只保留摘要', async t => {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  await ctx.plugin(SessionDataService);
  await ctx.plugin(SessionProjectionRegistry);
  const events = log([start(), run(1, fail), edit(2), run(3, pass), present({ path: '/private/file.pdf' }), end()]);
  const data = new ReadonlyArraySessionData({ header, inheritedEventCount: 0, events }, ctx.sessionData);
  assert.equal(ctx.sessionProjections.summaryKeys().has('zmzaiTask'), false);
  await ctx.plugin(plugin);
  const keys = ctx.sessionProjections.summaryKeys();
  assert.equal(keys.has('zmzaiTask'), true);
  const task = { version: 1, turn: 1, status: 'verified', title: '测试通过 1/1', deliverables: 1 };
  const result = ctx.sessionProjections.getProjections(data, keys);
  assert.deepEqual(result.values.zmzaiTask, task);
  assert.equal(result.asOfSeq, events.length - 1);
  const checkpoint = structuredClone(data.getStates().states.zmzaiTask);
  assert.deepEqual(checkpoint, { task });
  assert.deepEqual(view(unit.stateSchema.parse(checkpoint)), task);
});

test('逐事件投影不序列化路径、消息、密钥、命令、测试名或草稿，工具事件不刷新列表', () => {
  let state = unit.init(header);
  assert.equal(view(state), null);
  const events = log([
    start(),
    { type: 'user/message', data: { turn: 1, message: { content: 'private' } } },
    { type: 'assistant/message', data: { turn: 1, message: { content: 'private' }, stream: ['private'] } },
    edit(1), run(2, fail, { cwd: header.cwd }), end(),
  ]);
  for (const event of events) {
    const next = unit.apply(state, event);
    if (event.type.endsWith('/message')) assert.equal(next, state);
    if (event.type.startsWith('tool/')) assert.equal(view(next), view(state));
    assert.deepEqual(unit.stateSchema.parse(next), next);
    assert.deepEqual(unit.wire.viewSchema.parse(view(next)), view(next));
    assert.doesNotMatch(JSON.stringify(next), /private|API_KEY|call_|command|draft|node --test/);
    state = next;
  }
  assert.deepEqual(view(state), { version: 1, turn: 1, status: 'failed', title: '1 条测试命令失败', deliverables: 0 });
  assert.equal(unit.wire.viewSchema.safeParse({ ...view(state), draft: 'private' }).success, false);
});

test('只统计本轮实际呈现且路径非空的文件，切轮立即清空上轮结论与数量', () => {
  const state = fold(start(), present({ path: 'a' }, { path: ' ' }, {}, null, { path: 4 }), present({ path: 'b' }),
    { type: 'deliverables/presented', data: { turn: 99, files: [{ path: 'unrelated' }] } },
    { type: 'assistant/message', data: { turn: 1, files: [{ path: 'claim' }] } }, run(1, fail), end());
  assert.equal(view(state).deliverables, 2);
  assert.equal(unit.apply(state, present({ path: 'late' })), state);
  const running = unit.apply(state, start(2));
  assert.deepEqual(view(running), { version: 1, turn: 2, status: 'running', title: '执行中', deliverables: 0 });
  for (const event of [end(), start(), present({ path: 'old' }), { type: 'approval/asked', data: { turn: 2 } }]) {
    assert.equal(unit.apply(running, event), running);
  }
  const done = unit.apply(running, end(2));
  assert.deepEqual(view(done), { version: 1, turn: 2, status: 'done', title: '已完成', deliverables: 0 });
  assert.equal(unit.apply(done, end(2, 'interrupted')), done);
});

test('改动后未验证、测试输出不完整和非正常结束均待核对，普通回复才直接完成', () => {
  assert.equal(view(fold(start(), edit(1), end())).status, 'review');
  assert.equal(view(fold(start(), run(1, pass), edit(2), end())).title, '改动后待复验');
  assert.equal(view(fold(start(), run(1, '退出码 0'), end())).status, 'review');
  assert.equal(view(fold(start(), run(1, pass), { type: 'tool/ptc-dispatch', data: {} }, end())).status, 'review');
  for (const kind of ['aborted', 'blocked', 'error', 'max-tokens', 'interrupted', 'forked']) {
    assert.equal(view(fold(start(), run(1, fail), end(1, kind))).status, 'review', kind);
  }
  assert.equal(view(fold(start(), end())).status, 'done');
});

test('相同轮次的分支互不污染，检查点缺失前半轮或窗口溢出时不误报通过', () => {
  const events = log([start(), run(1, pass), edit(2), end()]);
  const prefix = events.slice(0, 3).reduce(unit.apply, unit.init(header));
  const branch = events.slice(3).reduce(unit.apply, prefix);
  assert.equal(view(branch).status, 'review');
  const interrupted = unit.stateSchema.parse(structuredClone(prefix));
  assert.equal(view(unit.apply(interrupted, end())).status, 'review');
  assert.equal(view(unit.apply(prefix, end())).status, 'verified');
  const long = fold(start(), ...Array.from({ length: 260 }, (_, i) => run(i, pass)), end());
  assert.equal(view(long).status, 'review');
  assert.equal(view(unit.apply(unit.apply(long, start(2)), end(2))).status, 'done');
});
