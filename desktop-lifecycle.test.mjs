import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createShutdown } from './desktop-lifecycle.mjs';

test('停止服务后优先执行请求的回滚，否则安装已校验的更新，最后退出且只执行一次', async () => {
  const calls = [];
  const shutdown = createShutdown({ stopBackend: async () => calls.push('stop'), updater: { rollbackOnQuitIfRequested() { calls.push('rollback'); return true; }, async installOnQuitIfReady() { calls.push('install'); } }, exit: () => calls.push('exit') });
  await Promise.all([shutdown(), shutdown()]);
  assert.deepEqual(calls, ['stop', 'rollback', 'exit']);
});

test('没有回滚时安装更新，安装异常也不阻止退出', async () => {
  const calls = [];
  const shutdown = createShutdown({ stopBackend: async () => calls.push('stop'), updater: { rollbackOnQuitIfRequested() { return false; }, async installOnQuitIfReady() { calls.push('install'); throw Error('fail'); } }, exit: () => calls.push('exit') });
  await shutdown();
  assert.deepEqual(calls, ['stop', 'install', 'exit']);
});

test('并发关闭只报告一次原始错误，报告回调抛错也要正常退出', async () => {
  const original = Error('停止失败');
  const calls = [];
  const shutdown = createShutdown({
    stopBackend: async () => { calls.push('stop'); throw original; },
    updater: {},
    onError: error => { calls.push(error); throw Error('处理失败'); },
    exit: () => calls.push('exit'),
  });
  await Promise.all([shutdown(), shutdown()]);
  assert.deepEqual(calls, ['stop', original, 'exit']);
});
