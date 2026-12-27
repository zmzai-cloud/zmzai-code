import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { readReceipt, receiptCommand } from './cli-receipt.mjs';

async function fixture(t) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'zmzai-receipt-')));
  t.after(() => rm(home, { recursive: true, force: true }));
  const cwd = join(home, 'project');
  await mkdir(cwd);
  async function save(id, events, { compressed = false, project = 'group', header = {} } = {}) {
    const folder = join(home, 'sessions', project, id);
    await mkdir(folder, { recursive: true });
    const lines = [{ type: 'session', id, version: 4, cwd, ...header }, ...events];
    const bytes = lines.map(event => JSON.stringify(event) + '\n');
    const path = join(folder, 'session.v4.jsonl' + (compressed ? '.zstd' : ''));
    const contents = compressed ? Buffer.concat(bytes.map(line => zstdCompressSync(line))) : bytes.join('');
    await writeFile(path, contents);
    return path;
  }
  return { home, cwd, save };
}

const start = (turn, time) => ({ type: 'turn/start', time, data: { turn } });
const end = (turn, time) => ({ type: 'turn/end', time, data: { turn, reason: { kind: 'completed' } } });
const summarize = (events, cwd) => ({ events, cwd });

test('压缩日志只传入最近一轮成对的事件，排除未结束轮和其他会话', async t => {
  const { home, cwd, save } = await fixture(t);
  const turn = [start(2, 30), { type: 'tool/call', data: { turn: 2 } }, end(2, 40)];
  await save('session-chat', [start(1, 10), end(1, 20), ...turn, start(3, 50)], { compressed: true });
  await save('session-other', [start(1, 100), end(1, 200)]);
  const receipt = await readReceipt(home, { sessionId: 'session-chat' }, summarize);
  assert.deepEqual(receipt, { sessionId: 'session-chat', events: turn, cwd });
});

test('--latest 按轮次结束时间和工作目录查找，不使用文件修改时间或子代理的会话', async t => {
  const { home, cwd, save } = await fixture(t);
  await save('session-recent', [start(1, 10), end(1, 20)]);
  await save('session-other', [start(1, 100), end(1, 200)], { header: { cwd: home } });
  await save('session-agent', [start(1, 100), end(1, 300)], { header: { origin: 'subagent' } });
  await save('session-old', [start(1, 1), end(1, 2), start(2, 400)]);
  assert.equal((await readReceipt(home, { cwd }, summarize)).sessionId, 'session-recent');
  assert.equal((await readReceipt(home, { cwd: home }, summarize)).sessionId, 'session-other');
  assert.equal(await readReceipt(home, { cwd }, () => null), null);
});

test('无轮次标记的 PTC 事件也会让测试结果降级为待核对', async t => {
  const { home, cwd, save } = await fixture(t);
  const args = { description: '执行单测', command: 'node --test' };
  const text = '# tests 1\n# suites 0\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 13';
  const commands = [
    start(1, 1),
    { type: 'tool/call', seq: 2, time: 2, data: { turn: 1, step: 1, callId: 't', name: 'bash', arguments: JSON.stringify(args) } },
    { type: 'tool/result', seq: 3, time: 3, data: {
      turn: 1, step: 1, meta: { cwd },
      message: { source: { callId: 't' }, content: [{ type: 'text', text }] },
    } },
  ];
  await save('session-test', [...commands, end(1, 10)]);
  assert.equal((await readReceipt(home, { cwd })).status, 'verified');
  for (const type of ['tool/ptc-dispatch-start', 'tool/ptc-dispatch']) {
    await save('session-test', [...commands, { type, seq: 4, data: {} }, end(1, 10)]);
    assert.equal((await readReceipt(home, { cwd })).status, 'unknown');
  }
});

test('单轮至多取 512 条事件，超限时整轮不展示且不退回前一轮', async t => {
  const { home, cwd, save } = await fixture(t);
  const events = [start(1, 1), end(1, 2), start(2, 3), ...Array(510).fill({ type: 'step/start', data: { turn: 2 } })];
  await save('session-limit', [...events, end(2, 4)]);
  assert.equal((await readReceipt(home, { cwd }, summarize)).events.length, 512);
  await save('session-limit', [...events, { type: 'step/end', data: { turn: 2 } }, end(2, 4)]);
  assert.equal(await readReceipt(home, { cwd }, summarize), null);
});

test('忽略伪造的会话头、错配的边界和符号链接，禁止越权路径', async t => {
  const { home, cwd, save } = await fixture(t);
  const valid = [start(1, 1), end(1, 2)];
  await save('session-spoof', valid, { header: { id: 'session-other' } });
  await save('session-broken', [start(1, 1), end(2, 3)]);
  const outside = join(home, 'other.jsonl');
  const path = await save('session-link', valid);
  await rm(path);
  await writeFile(outside, [{ type: 'session', id: 'session-link', version: 4, cwd }, ...valid].map(JSON.stringify).join('\n'));
  if (process.platform !== 'win32') await symlink(outside, path);
  assert.equal(await readReceipt(home, { cwd }, summarize), null);
  const { error } = console;
  console.error = () => {};
  t.after(() => { console.error = error; });
  for (const args of [['../other.jsonl'], ['session-../x'], ['--latest', '--draft', '--json'], ['session-link', '--exec']]) {
    assert.equal(await receiptCommand(home, args, summarize), 2);
  }
});

test('输出验收摘要、JSON 或纯草稿，草稿缺失不输出，查询不改动会话目录', async t => {
  const { home, cwd, save } = await fixture(t);
  await save('session-demo', [start(1, 100), end(1, 190)]);
  const original = await readdir(home, { recursive: true });
  const receipt = {
    version: 1, turn: 1, durationMs: 90, title: '测试失败', status: 'failed', files: ['main.mjs'],
    tests: [{ command: 'node --test', label: '失败 1', attempts: 2 }], draft: '只复跑失败的用例\nnode --test',
  };
  const output = [];
  const { log, error } = console;
  console.log = text => output.push(text);
  console.error = () => {};
  t.after(() => { console.log = log; console.error = error; });
  assert.equal(await receiptCommand(home, ['session-demo'], () => receipt), 0);
  assert.match(output.pop(), /测试失败.*90 ms.*main\.mjs.*node --test.*运行 2 次/s);
  assert.equal(await receiptCommand(home, ['--latest', cwd, '--json'], () => receipt), 0);
  assert.deepEqual(JSON.parse(output.pop()), { sessionId: 'session-demo', ...receipt });
  assert.equal(await receiptCommand(home, ['session-demo', '--draft'], () => receipt), 0);
  assert.equal(output.pop(), receipt.draft);
  assert.equal(await receiptCommand(home, ['session-demo', '--draft'], () => ({ ...receipt, draft: null })), 1);
  assert.deepEqual(output, []);
  assert.deepEqual(await readdir(home, { recursive: true }), original);
});

test('命令行在当前目录找到真实格式的失败记录，可按 ID 取出同一条复跑草稿', async t => {
  const { home, cwd, save } = await fixture(t);
  const args = { description: '运行测试', command: 'node --test' };
  const text = 'not ok 1 - broken\n# tests 1\n# suites 0\n# pass 0\n# fail 1\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 13\n[exit code: 1]';
  await save('session-check', [
    start(1, 10),
    { type: 'tool/call', seq: 2, time: 20, data: { turn: 1, step: 1, name: 'bash', callId: 't', arguments: JSON.stringify(args) } },
    { type: 'tool/result', seq: 3, time: 30, data: {
      turn: 1, step: 1, meta: { cwd },
      message: { source: { callId: 't' }, content: [{ type: 'text', text }] },
    } },
    end(1, 100),
  ], { compressed: true });
  const cli = join(import.meta.dirname, 'bin', 'zmzai.mjs');
  const invoke = (...argv) => execFileSync(process.execPath, [cli, 'receipt', ...argv], {
    cwd, encoding: 'utf8', timeout: 10000, env: { DSH_HOME: home },
  }).trim();
  const receipt = JSON.parse(invoke('--latest', '--json'));
  assert.equal(receipt.status, 'failed');
  assert.equal(receipt.sessionId, 'session-check');
  assert.equal(receipt.durationMs, 90);
  assert.deepEqual(receipt.tests[0].names, ['broken']);
  assert.equal(invoke(receipt.sessionId, '--draft'), receipt.draft);
});
