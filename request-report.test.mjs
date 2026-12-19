import { test } from 'node:test';
import assert from 'node:assert/strict';
import { historyNote, requestReport } from './request-report.mjs';

test('诊断仅复制数值、目录模型、阶段和合法请求 ID，不复制识图编号或原文', () => {
  const data = { requestId: 'b5036916-01a2-412f-8209-09de5ecd0911', model: 'glm-5.4', phase: 'cancelled', errorPhase: 'streaming',
    status: 200, bodyBytes: 1048576, imageCount: 3, imageBytes: 1111, headersMs: 0, firstEventMs: null,
    cookie: 'private', body: 'private', compacted: ['img-0123456789abcdef'] };
  const result = requestReport('1.1.6', data);
  assert.ok(result.includes(data.requestId));
  assert.match(result, /连接取消 · 200\n中断阶段：接收响应/);
  assert.match(result, /1\.00 MiB/);
  assert.match(result, /响应头：0 ms/);
  assert.doesNotMatch(result, /private|img-|null/);
  assert.doesNotMatch(requestReport('1', { ...data, requestId: 'private', model: 'https://private', phase: 'private', status: 'private' }), /private/);
  assert.match(requestReport('1', null), /尚无/);
});

test('恢复说明仅含可用引用，去重并提示不可用时重传', () => {
  const ref = 'img-0123456789abcdef';
  const text = historyNote({ compacted: [ref, ref, 'secret'], missing: [ref] });
  assert.equal(text.split('恢复图片 ').length, 2);
  assert.match(text, /请重新附图/);
  assert.doesNotMatch(text, /secret/);
  assert.equal(historyNote(null), '');
});
