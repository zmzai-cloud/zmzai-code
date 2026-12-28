import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { createTaskQueue, queueRoute } from './task-queue.mjs';

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'zmzai-jobs-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'tasks.json');
  const sent = [], registry = { archivedSessionIds: [] };
  const controller = {
    list: async () => ({ items: [{ sessionId: 'a' }, { sessionId: 'b' }, { sessionId: 'child', origin: 'subagent' }] }),
    state: async () => ({ active: true, running: false, queue: [], pendingInput: [] }),
    prompt: async request => { sent.push(request); return { accepted: true }; },
  };
  const open = async () => {
    const service = await createTaskQueue({ file, controller, registry });
    t.after(() => service.dispose());
    return service;
  };
  const service = await open();
  const list = () => service.execute({ action: 'list' });
  const doIt = async (action, fields = {}) => service.execute({ action, ...fields, revision: (await list()).revision });
  const add = (sessionId, text) => doIt('add', { sessionId, text });
  async function finish(request, reason = 'completed', status = 'done') {
    const emit = (type, data) => service.observe(request.sessionId, { type, data }, status);
    await emit('turn/start', { turn: 3 });
    await emit('user/message', { source: { kind: 'user', rpcId: request.requestId } });
    await emit('turn/end', { turn: 3, reason: { kind: reason } });
  }
  return { service, file, controller, registry, sent, open, list, doIt, add, finish };
}
async function until(check) {
  for (let n = 0; n < 100; n++) { if (await check()) return; await delay(20); }
  assert.fail('未等到预期的队列状态');
}

test('跨项目排序、暂停和继续只分发排在最前的一项，重复回合不会推进下一项', async t => {
  const { add, doIt, sent, service, finish, list } = await setup(t);
  await add('a', '检查订单');
  const second = await add('b', '先看文档');
  const id = second.items[1].id;
  await doIt('move', { itemId: id, direction: 'up' });
  assert.equal(sent.length, 0);
  await doIt('resume');
  await until(() => sent.length === 1);
  assert.deepEqual([sent[0].requestId, sent[0].sessionId, sent[0].mode, sent[0].content[0].text], [id, 'b', 'queue', '先看文档']);
  await finish({ sessionId: 'b', requestId: 'unrelated' });
  assert.equal((await list()).active.id, id);
  await doIt('pause');
  await finish(sent[0]);
  assert.equal((await list()).active, null);
  assert.equal(sent.length, 1);
  await doIt('resume');
  await until(() => sent.length === 2);
  await finish(sent[0]);
  assert.equal((await list()).active.sessionId, 'a');
  await finish(sent[1]);
  assert.equal((await list()).paused, true);
  assert.equal((await list()).items.length, 0);
  await service.dispose();
});

test('连续执行时不跨过授权、异常和失败，停止后继续不会重发上一项', async t => {
  const { add, doIt, sent, finish, list } = await setup(t);
  await add('a', '第一条');
  await add('b', '第二条');
  await add('a', '第三条');
  await doIt('resume');
  await until(() => sent.length === 1);
  await finish(sent[0]);
  await until(() => sent.length === 2);
  await finish(sent[1], 'aborted');
  assert.equal((await list()).paused, true);
  assert.equal((await list()).items.length, 1);
  await doIt('resume');
  await until(() => sent.length === 3);
  assert.deepEqual(sent.map(r => r.content[0].text), ['第一条', '第二条', '第三条']);
  await add('b', '不应该执行');
  await finish(sent[2], 'completed', 'failed');
  assert.equal((await list()).paused, true);
  assert.match((await list()).reason, /失败/);
});

test('调整剩余任务、删除无关待办和重启都保留未复验的暂停原因', async t => {
  const { add, doIt, sent, finish, list, service, open } = await setup(t);
  await add('a','修改后未验证');
  await add('b','检查另一个项目');
  await add('a','稍后处理');
  await doIt('resume');
  await until(()=>sent.length===1);
  await finish(sent[0],'completed','review');
  const paused=await list();
  assert.ok(paused.paused);
  assert.match(paused.reason,/待核对/);
  assert.equal((await doIt('pause')).reason, paused.reason);
  const itemId=paused.items[1].id;
  await doIt('move',{itemId,direction:'up'});
  await doIt('remove',{itemId});
  await service.dispose();
  const state=await (await open()).execute({action:'list'});
  assert.equal(state.reason,paused.reason);
  assert.ok(state.paused);
  assert.deepEqual(state.items,[paused.items[0]]);
  assert.equal(sent.length,1);
});

test('重复版本只能变更一次，拒绝未知、归档、子会话和越界操作', async t => {
  const { service, list, registry, add, doIt, sent } = await setup(t);
  const command = { action: 'add', text: '仅一次', sessionId: 'a', revision: (await list()).revision };
  const results = await Promise.allSettled([service.execute(command), service.execute(command)]);
  assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected']);
  assert.equal(results[1].reason.code, 'queue-conflict');
  for (const id of ['child', 'absent']) await assert.rejects(add(id, '无效'));
  await assert.rejects(add('b', ' '.repeat(3)));
  const itemId = (await list()).items[0].id;
  await assert.rejects(doIt('move', { itemId, direction: 'up' }));
  registry.archivedSessionIds.push('a');
  await doIt('resume');
  await until(async () => (await list()).paused);
  assert.equal(sent.length, 0);
  await doIt('remove', { itemId });
  assert.equal((await list()).items.length, 0);
});

test('电脑重启不自动重试在途任务，也不会丢失待办；不可读文件保持原样', async t => {
  const { service, file, add, sent, open, doIt } = await setup(t);
  await add('a', '处理中');
  await add('b', '留到下次');
  await doIt('resume');
  await until(() => sent.length === 1);
  await service.dispose();
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
  const recovered = await open();
  const snapshot = await recovered.execute({ action: 'list' });
  assert.ok(snapshot.paused);
  assert.equal(snapshot.active, null);
  assert.equal(snapshot.items[0].needsReview, true);
  await assert.rejects(recovered.execute({ action: 'resume', revision: snapshot.revision }), /核对/);
  await assert.rejects(recovered.execute({ action: 'move', direction: 'down', itemId: snapshot.items[0].id, revision: snapshot.revision }), /核对/);
  assert.equal(snapshot.items.at(-1).text, '留到下次');
  assert.match(snapshot.reason, /核对/);
  assert.equal(sent.length, 1);
  await recovered.dispose();
  await writeFile(file, 'invalid');
  await assert.rejects(open());
  assert.equal(await readFile(file, 'utf8'), 'invalid');
});

test('派发尚未返回就退出时，落盘记录要求核对且保留后续任务', async t => {
  const { controller, sent, open, add, doIt } = await setup(t);
  const pending = Promise.withResolvers();
  controller.prompt = request => { sent.push(request); return pending.promise; };
  await add('a', '可能已开始');
  await add('b', '继续等待');
  await doIt('resume');
  try {
    await until(() => sent.length === 1);
    const recovered = await open();
    const snapshot = await recovered.execute({ action: 'list' });
    assert.equal(snapshot.paused, true);
    assert.equal(snapshot.items[0].id, sent[0].requestId);
    assert.equal(snapshot.items[0].needsReview, true);
    assert.equal(snapshot.items[1].text, '继续等待');
    await assert.rejects(recovered.execute({ action: 'resume', revision: snapshot.revision }), /核对/);
    assert.equal(sent.length, 1);
  } finally { pending.resolve({ accepted: true }); }
});

test('本机 HTTP 接口仅接受同源 JSON POST，拒绝外站和未知参数', async t => {
  const { service } = await setup(t);
  const call = (headers = {}, data = { action: 'list' }) => queueRoute(service, new Request('http://dsh.internal/api/zmzai.taskQueue', {
    method: 'POST', body: JSON.stringify(data), headers: {
      host: '127.0.0.1:9001', origin: 'http://127.0.0.1:9001', 'content-type': 'application/json', 'x-zmzai-task-queue': '1', ...headers,
    },
  }));
  assert.ok((await (await call()).json()).queue.paused);
  for (const headers of [{ origin: 'https://other.invalid' }, { 'x-zmzai-task-queue': 'no' }, { 'content-type': 'text/plain' }]) {
    assert.equal((await call(headers)).status, 403);
  }
  assert.ok((await call({}, { action: 'list', cwd: '/' })).status >= 400);
});

test('休眠会话先检查恢复后的原队列、授权和忙碌状态，落盘后再核对目标', async t => {
  const { add, doIt, sent, controller, list } = await setup(t);
  const idle = { active: true, running: false, queue: [], pendingInput: [], cursor: 5 };
  let current = { ...idle, active: false, queue: null };
  controller.state = async () => current;
  controller.resolveAgent = async id => {
    assert.equal(id, 'a');
    current = { ...idle, queue: [{ id: 'old', placement: 'queued' }] };
    return { agent: { id } };
  };
  await add('a', '保留至安全时机');
  async function blocked() {
    await doIt('resume');
    await until(async () => (await list()).paused || sent.length);
    assert.equal(sent.length, 0);
    assert.equal((await list()).items.length, 1);
    assert.equal((await list()).active, null);
  }
  await blocked();
  current = { ...idle, pendingInput: [{}] };
  await blocked();
  current = { ...idle, running: true };
  await blocked();
  let checks = 0;
  controller.state = async () => ++checks === 1 ? idle : { ...idle, cursor: 6 };
  await blocked();
});

for (const canceled of [true, false]) {
  test(canceled ? '同会话的其他撤回不影响当前项，撤回当前项自动暂停' : '在 user/message 之前中断，不会永远在执行或自动重试', async t => {
    const { service, sent, add, doIt, list } = await setup(t);
    await add('a', '本条可能被撤回');
    await add('b', '下一条');
    await doIt('resume');
    await until(() => sent.length);
    const emit = (type, data) => service.observe('a', { type, data });
    const splice = data => emit('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [], ...data });
    const row = { id: 'msg', source: { kind: 'user', rpcId: sent[0].requestId } };
    await splice({ inserted: [row] });
    await splice({ inserted: [{ id: 'other' }] });
    await splice({ removedCount: 1, outcome: 'canceled' });
    assert.equal((await list()).active.id, sent[0].requestId);
    if (canceled) {
      await splice({ removedCount: 1, outcome: 'canceled' });
    } else {
      await emit('turn/start', { turn: 2 });
      await splice({ removedCount: 1 });
      await emit('turn/end', { turn: 2, reason: { kind: 'aborted' } });
    }
    assert.equal((await list()).active, null);
    assert.ok((await list()).paused);
    assert.equal((await list()).items.at(-1).sessionId, 'b');
    assert.equal(sent.length, 1);
  });
}

test('另一进程先写入后，旧进程不能覆盖新内容', async t => {
  const { add, open, list } = await setup(t);
  const other = await open();
  const { revision } = await other.execute({ action: 'list' });
  await add('a', '由第一进程保留');
  await assert.rejects(other.execute({ action: 'add', sessionId: 'b', text: '旧请求', revision }), { code: 'queue-conflict' });
  const fresh = await open();
  assert.deepEqual(await fresh.execute({ action: 'list' }), await list());
});

test('桌面继续原会话仅提交有序 ID，拒绝新正文、缺失 ID 和跨站请求', async () => {
  const { resumeRoute } = await import('./task-queue.mjs');
  const requests = [];
  const send = async body => { requests.push(body); return { accepted: true }; };
  const call = (data, origin = 'http://127.0.0.1:8123') => resumeRoute(send, new Request('http://dsh.internal/api/zmzai.resumeQueue', {
    method: 'POST', body: JSON.stringify(data), headers: {
      host: '127.0.0.1:8123', origin, 'content-type': 'application/json', 'x-zmzai-task-queue': '1',
    },
  }));
  const value = { sessionId: 'main', itemIds: ['b', 'a'] };
  assert.equal((await call(value, 'https://other.invalid')).status, 403);
  for (const bad of [{ ...value, text: 'replay' }, { ...value, itemIds: [] }, { ...value, itemIds: undefined }]) {
    assert.equal((await call(bad)).status, 400);
  }
  assert.deepEqual(await (await call(value)).json(), { accepted: true });
  assert.deepEqual(requests, [value]);
});
