import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { zstdCompressSync } from 'node:zlib';
import { readHistory } from './scripts/benchmark.mjs';

test('评测合计普通输入和缓存，区分命令类型，不输出原始请求和响应', async t => {
  const base = await mkdtemp(join(tmpdir(), 'zmzai-benchmark-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const session = join(base, 'sessions', 'a', 'b');
  await mkdir(session, { recursive: true });
  const events = [];
  const add = (type, data) => events.push(JSON.stringify({ type, data }));
  const usage = { inputTokens: 10, cacheReadTokens: 20, cacheWriteTokens: 2, outputTokens: 4 };
  add('assistant/message', { step: 1, usage });
  const command = 'node --test sample.test.mjs';
  for (const [callId, suffix] of [' | tail -10', '', ' || echo private'].entries()) {
    add('tool/call', { step: 1, name: 'bash', callId, arguments: JSON.stringify({ command: command + suffix }) });
    add('tool/result', {
      meta: { cwd: '/sample' },
      message: { source: { callId }, content: [{ text: 'private\n# pass 3\n# fail 0\n' }] },
    });
  }
  add('assistant/message', { step: 2 });
  const log = zstdCompressSync(Buffer.from(events.join('\n')));
  await writeFile(join(session, 'session.v4.jsonl.zstd'), log);
  const result = await readHistory(base, '/sample', 'sample.test.mjs');
  assert.deepEqual(result.steps[0], {
    step: 1, inputTokens: 32, outputTokens: 4, cacheReadTokens: 20, tools: ['bash', 'bash', 'bash'],
  });
  assert.equal(result.steps[1].inputTokens, null);
  assert.deepEqual(result.runs.map(run => run.shape), ['pipeline', 'direct', 'fallback']);
  assert.doesNotMatch(JSON.stringify(result), /private|sample\.test|node --test/);
});
