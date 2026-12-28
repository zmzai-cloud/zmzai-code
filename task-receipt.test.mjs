import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { commandSummary, customizeWorkbench } from './scripts/rebrand-client.cjs';
import { taskEvidence } from './scripts/task-receipt.cjs';

const output = '# tests 1\n# suites 0\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 5';
const command = 'node --test sample.test.mjs';

function run(seq, overrides = {}) {
  return {
    kind: 'tool-result', name: 'bash', seq, time: seq * 10, callTime: seq * 10 - 1, subCalls: [],
    card: { command, cwd: '/project', output, exitCode: 0, ...overrides },
  };
}

function evidence(...blocks) {
  const terminal = block => ({ copy: { kind: 'shell', command: block.card.command }, card: block.card });
  const file = (_, block) => ({ summary: 'index.js', filePath: block.meta?.path ?? '/project/index.js' });
  return taskEvidence(blocks.map(root => ({ root })), '/project', terminal, file, commandSummary);
}

test('同一目录复验取最后一次，不同目录保留失败，识别失败用例', () => {
  const failed = run(1, { exitCode: 1, output: 'not ok 1 - broken\n' + output.replace('pass 1', 'pass 0').replace('fail 0', 'fail 1') });
  assert.deepEqual(evidence(failed).failures[0].names, ['broken']);
  const fixed = evidence(failed, run(2));
  assert.equal(fixed.status, 'verified');
  assert.equal(fixed.tests[0].attempts, 2);
  assert.equal(evidence(failed, run(2, { cwd: '/other' })).status, 'failed');
});

test('同一命令的复验项数减少时需核对，恢复完整项数后可通过', () => {
  const two = output.replace('tests 1', 'tests 2');
  const failed = run(1, { exitCode: 1, output: two.replace('fail 0', 'fail 1') });
  const smaller = evidence(failed, run(2), run(3));
  assert.equal(smaller.status, 'unknown');
  assert.equal(smaller.tests[0].fewerTests, true);
  assert.equal(smaller.tests[0].maxTotal, 2);
  assert.equal(evidence(failed, run(2), run(3, { output: two.replace('pass 1', 'pass 2') })).status, 'verified');
  assert.equal(evidence(failed, run(2, { cwd: '/other' })).status, 'failed');
});

test('改动直接指定的测试文件时需核对，按工作目录分辨同名文件和加载选项', () => {
  const edit = { kind: 'tool-result', name: 'edit', seq: 1, time: 10, call: {}, subCalls: [], meta: { path: '/project/sample.test.mjs' } };
  const changed = evidence(edit, run(2, { command: 'node --test ./sample.test.mjs' }));
  assert.equal(changed.tests[0].testEdited, true);
  assert.equal(changed.status, 'unknown');
  assert.equal(evidence(edit, run(2, { exitCode: 1, output: '' })).status, 'failed');
  assert.equal(evidence(edit, run(2, { cwd: '/project/other' })).status, 'verified');
  assert.equal(evidence(edit, run(2, { command: 'node --test --import sample.test.mjs other.test.mjs' })).status, 'verified');
  const windows = { ...edit, meta: { path: 'C:\\project\\test\\sample.test.mjs' } };
  assert.equal(evidence(windows, run(2, { command: 'node --test test/sample.test.mjs', cwd: 'c:\\project' })).status, 'unknown');
});

test('并行或后续写入让旧测试过期，部分应用的补丁只列已落盘路径', () => {
  const edit = { kind: 'tool-result', name: 'edit', seq: 2, time: 20, call: {}, subCalls: [] };
  assert.equal(evidence(run(1), edit).status, 'unknown');
  assert.equal(evidence(edit, { ...run(3), callTime: 18 }).status, 'unknown');
  assert.equal(evidence(edit, run(3)).status, 'verified');
  const partial = evidence(run(1), { ...edit, name: 'apply_patch', meta: { stopped: true, diffs: [{ path: 'a.js' }] } });
  assert.equal(partial.status, 'unknown');
  assert.deepEqual([...partial.files.keys()], ['a.js']);
});

test('截取输出保留报告计数，管道退出码、未知命令及空报告都不能证明通过', () => {
  const piped = evidence(run(1, { command: 'ls && ' + command + ' 2>&1 | tail -12' }));
  assert.equal(piped.status, 'unknown');
  assert.equal(piped.tests[0].label, '通过 1/1');
  assert.equal(piped.tests[0].command, command);
  assert.equal(evidence(run(1, { command: command + ' 2>&1' })).status, 'verified');
  for (const extra of ['node --test "sample.test.mjs"', 'cd src && node --test', 'node --test | head', 'npm test --token=private',
    '/opt/homebrew/bin/node --test other.test.mjs', 'node --import tsx --test other.test.ts', 'C:\\node\\node.exe --test other.test.mjs']) {
    const result = evidence(run(1), run(2, { command: extra, exitCode: 1 }));
    assert.equal(result.status, 'unknown');
    assert.equal(result.failures.length, 0);
    assert.ok(!JSON.stringify(result).includes('private'));
  }
  for (const extra of ['node script.mjs --test', 'node --version', 'echo node --test']) {
    assert.equal(evidence(run(1), run(2, { command: extra })).status, 'verified');
  }
  for (const fields of [{ background: true }, { signal: 'SIGINT' }, { output: '' }, { output: output.replaceAll('1', '0') }]) {
    assert.equal(evidence(run(1), run(2, fields)).status, 'unknown');
  }
});

test('回合停止、失败或工具记录不完整时优先提示核对，纯文字中断也可见', async () => {
  const { registerTaskReceipt } = await import('./scripts/task-receipt.cjs');
  let events, render, timing;
  const ctx = { uiConversation: { events: { register(value) { events = value; } } },
    slots: { inject: (_, install) => install(), register: (_, component) => { render = component; } } };
  const install = Function('react', 'CONVERSATION_NS', 'return (' + registerTaskReceipt + ')')({ createElement: (...args) => args }, 'test');
  install(ctx, () => ({ ...timing }));
  function result(kind, toolCalls = 1, toolMs = 10) {
    timing = { toolCalls, toolMs, retries: 0 };
    const state = { data: { turn: 4, reason: { kind } } };
    return events.buildLocationData({ state, matches: [], start: true }, 'turn').value;
  }
  assert.equal(result('completed').review, undefined);
  assert.match(result('completed', 1, null).review, /记录不完整/);
  assert.match(result('failed').review, /未完成/);
  const stopped = result('aborted', 0);
  const [, attrs, message] = render({ turn: { data: new Map([['zmzai-timing', stopped]]) }, t: () => '运行中' });
  assert.equal(attrs['data-zmzai-receipt'], 'review');
  assert.match(message, /已停止，需核对/);
});

test('旧工作台重复构建时同步替换行内汇总和回执，不重复注册', async () => {
  const name = 'dsh-client-ui-tool';
  const source = await readFile(new URL('./node_modules/@deepseek-ai/dsh-client-ui-tool/lib/client.js', import.meta.url), 'utf8');
  const current = customizeWorkbench(name, source);
  const old = current.replace(/\/\* zmzai-receipt \*\/[\s\S]*?\/\* \/zmzai-receipt \*\//, '')
    .replace(commandSummary.toString(), 'function commandSummary(card, state) {\n  return null;\n}');
  assert.equal(customizeWorkbench(name, old), current);
  assert.equal(current.split('/* zmzai-receipt */').length, 2);
});

test('同名的两个目标都出现在回执中，已完成的纯文字轮次不订阅工具数据', async () => {
  const edit = path => ({ kind: 'tool-result', name: 'edit', seq: 1, time: 10, call: {}, subCalls: [], meta: { path } });
  const { files } = evidence(edit('/app/index.js'), edit('/docs/index.js'));
  assert.deepEqual([...files.values()], ['/app/index.js', '/docs/index.js']);
  const { registerTaskReceipt } = await import('./scripts/task-receipt.cjs');
  let render;
  const ctx = { uiConversation: { events: { register() {} } },
    slots: { inject: (_key, install) => install(), register: (_, component) => { render = component; } } };
  const install = Function('react', 'CONVERSATION_NS', 'return (' + registerTaskReceipt + ')')({}, 'test');
  install(ctx);
  const props = { turn: { data: new Map() }, t: () => '运行中' };
  assert.equal(render(props), null);
  props.turn.data.set('zmzai-timing', { toolCalls: 0, retries: 0 });
  assert.equal(render(props), null);
});
