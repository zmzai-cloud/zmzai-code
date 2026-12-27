import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import center, { desktopTasks } from './scripts/task-center.cjs';
import { customizeWorkbench } from './scripts/rebrand-client.cjs';
import { taskRows } from '@zmzai/go-bridge/lib/task-center.mjs';

const task = status => ({ zmzaiTask: { version: 1, turn: 2, status, title: '测试结果', deliverables: 0 } });
const workspaces = {
  items: [{ workspaceId: 'catalog', title: '库存', sessionIds: ['a', 'b'] }],
  archivedSessionIds: ['archived'],
};

test('任务列表只使用目录里的主会话，排除归档、空白会话和未发布的内部绑定', () => {
  const list = {
    ids: ['a', 'b', 'empty', 'archived', 'sub'],
    byId: {
      a: { title: '核对库存', cwd: '/app/new', projectionValues: task('failed') },
      b: { displayTitle: '按仓库分组', running: true }, empty: { blank: true },
      archived: { running: true }, sub: { origin: 'subagent' }, internal: { running: true },
    },
    projectionsBySession: { a: { values: task('verified') } },
  };
  const rows = desktopTasks(list, workspaces, new Map(), taskRows);
  assert.deepEqual(rows.map(s => [s.sessionId, s.workspaceTitle, s.taskStatus]), [
    ['b', '库存', 'running'], ['a', '库存', 'verified'],
  ]);
  list.projectionsBySession.a.values.zmzaiTask = null;
  assert.equal(desktopTasks(list, workspaces, new Map(), taskRows)[1].taskStatus, 'done');
});

test('授权、提问与实时执行优先，不能根据未读标记推断测试失败', () => {
  const list = { ids: ['a', 'b', 'c'], byId: {
    a: { running: true }, b: { running: true }, c: { cwd: '/app/site' },
  }, projectionsBySession: {} };
  const statuses = new Map([
    ['a', { pendingInteraction: { kind: 'approval' } }],
    ['b', { pendingInteraction: { kind: 'question' } }],
    ['c', { completionFailed: true }],
  ]);
  const rows = desktopTasks(list, workspaces, statuses, taskRows);
  assert.deepEqual(rows.map(s => s.taskStatus), ['approval', 'question', 'done']);
  assert.equal(rows[2].workspaceTitle, 'site');
});

test('收藏只按原置顶顺序展示可见主会话，不挤掉全部中的优先任务，支持同名项目筛选', () => {
  const snapshot = { ...workspaces, pinnedSessionIds: ['missing', 'archived', 'other', 'sub', 'a'] };
  const list = { ids: ['a', 'b', 'other', 'sub', 'archived'], byId: {
    a: { title: '订单确认', cwd: '/repos/store', updatedAt: 2 },
    b: { title: '订单确认', running: true },
    other: { title: '订单确认', cwd: '/repos/site', updatedAt: 1 },
    archived: { title: '订单确认' }, sub: { title: '订单确认', origin: 'subagent' },
  }, projectionsBySession: {} };
  const rows = desktopTasks(list, snapshot, new Map(), taskRows);
  const select = (filter, project = '', query = '') => center.selectTasks(rows, snapshot.pinnedSessionIds, filter, project, query);
  assert.deepEqual(select('all').shown.map(row => row.sessionId), ['b', 'a', 'other']);
  const { shown, totals } = select('favorites');
  assert.deepEqual(shown.map(row => row.sessionId), ['other', 'a']);
  assert.deepEqual(totals, { all: 3, favorites: 2, running: 1, done: 2 });
  assert.deepEqual(select('favorites', 'catalog', '  STORE ').shown.map(row => row.sessionId), ['a']);
  assert.equal(select('favorites', 'catalog').totals.favorites, 1);
  snapshot.pinnedSessionIds = ['a'];
  assert.deepEqual(select('favorites').shown.map(row => row.sessionId), ['a']);
  assert.deepEqual(select('favorites', '', 'site').shown, []);
});

test('工作台连续预处理仅保留一个入口，升级时能替换旧版中心', async () => {
  const name = 'dsh-client-ui-workspace';
  const source = await readFile(new URL('./node_modules/@deepseek-ai/dsh-client-ui-workspace/lib/client.js', import.meta.url), 'utf8');
  const current = customizeWorkbench(name, source);
  assert.equal(current.split('/* zmzai-task-center */').length, 2);
  assert.equal(current.split('/api/zmzai.taskQueue').length, 2);
  assert.ok(current.includes('跨项目队列'));
  assert.equal(customizeWorkbench(name, current), current);
  assert.equal(customizeWorkbench(name, current.replace('data-zmzai-tasks', 'old-tasks')), current);
});

const queue = revision => ({ revision, paused: true, reason: '', items: [], active: null });
const tick = () => new Promise(resolve => setImmediate(resolve));

// Control polling and response order independently of the network.
function panel(t) {
  const requests = [], timers = new Map(), states = [];
  const document = new EventTarget();
  const env = {
    document,
    fetch(path, options) {
      const deferred = Promise.withResolvers();
      requests.push({ path, ...options, command: JSON.parse(options.body),
        reply: (data, status = 200) => deferred.resolve(Response.json(data, { status })) });
      return deferred.promise;
    },
    setTimeout(fn, ms) { timers.set(fn, ms); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  };
  const client = center.connectTaskQueue(s => states.push(s), env);
  t.after(() => client.dispose());
  return {
    client, requests, states, timers, current: () => states.at(-1),
    hide(value) { document.hidden = value; document.dispatchEvent(new Event('visibilitychange')); },
    poll() {
      assert.equal(timers.size, 1);
      const [next] = timers.keys();
      timers.delete(next);
      next();
    },
  };
}

test('队列只用同源 POST，隐藏和关闭后停止轮询，晚到的响应不能更新面板', async t => {
  const p = panel(t), [first] = p.requests;
  assert.equal(first.path, '/api/zmzai.taskQueue');
  assert.equal(first.method, 'POST');
  assert.equal(first.credentials, 'same-origin');
  assert.equal(first.mode, 'same-origin');
  assert.equal(first.redirect, 'error');
  assert.equal(first.headers['x-zmzai-task-queue'], '1');
  assert.equal(first.headers['content-type'], 'application/json');
  assert.deepEqual(first.command, { action: 'list' });
  p.hide(true);
  assert.ok(first.signal.aborted);
  assert.equal(p.timers.size, 0);
  p.hide(false);
  p.requests[1].reply({ queue: queue('new') });
  await tick();
  first.reply({ queue: queue('old') });
  await tick();
  assert.equal(p.current().queue.revision, 'new');
  p.poll();
  const count = p.states.length;
  p.client.dispose();
  assert.ok(p.requests[2].signal.aborted);
  p.requests[2].reply({ queue: queue('after') });
  p.hide(false);
  await tick();
  assert.equal(p.states.length, count);
  assert.equal(p.requests.length, 3);
  assert.equal(p.timers.size, 0);
});

test('队列写入打断旧轮询，拒绝连点，所有操作携带用户看到的版本', async t => {
  const p = panel(t);
  p.requests[0].reply({ queue: queue('0') });
  await tick();
  const actions = [
    { action: 'add', sessionId: 'a', text: '只看此次改动' },
    { action: 'move', itemId: 'q', direction: 'up' },
    { action: 'move', itemId: 'q', direction: 'down' },
    { action: 'remove', itemId: 'q' }, { action: 'resume' }, { action: 'pause' },
  ];
  for (const [index, command] of actions.entries()) {
    p.poll();
    const background = p.requests.at(-1);
    const save = p.client.send(command, String(index));
    const request = p.requests.at(-1);
    assert.equal(p.current().saving, true);
    assert.ok(background.signal.aborted);
    assert.equal(await p.client.send(command, String(index)), false);
    assert.equal(p.requests.at(-1), request);
    assert.deepEqual(request.command, { ...command, revision: String(index) });
    request.reply({ queue: queue(String(index + 1)) });
    assert.equal(await save, true);
    background.reply({ queue: queue('old') });
    await tick();
    assert.equal(p.current().queue.revision, String(index + 1));
    assert.equal(p.current().saving, false);
  }
  assert.equal(await p.client.send({ action: 'pause' }, '0'), false);
  assert.equal(p.requests.length, 1 + actions.length * 2);
});

test('冲突只重新读取，不重放写入，保留失败说明并允许用户重新提交', async t => {
  const p = panel(t);
  p.requests[0].reply({ queue: queue('r1') });
  await tick();
  const command = { action: 'add', sessionId: 'a', text: '要保留的正文' };
  const save = p.client.send(command, 'r1');
  p.requests[1].reply({ error: '队列已在手机上更改' }, 409);
  assert.equal(await save, false);
  assert.equal(p.current().saving, false);
  assert.match(p.current().error, /手机/);
  p.poll();
  assert.deepEqual(p.requests[2].command, { action: 'list' });
  p.requests[2].reply({ queue: queue('r2') });
  await tick();
  assert.match(p.current().error, /手机/);
  const again = p.client.send(command, 'r2');
  p.requests[3].reply({ queue: queue('r3') });
  assert.equal(await again, true);
  assert.equal(p.current().error, '');
});

test('异常快照禁止写入，轮询恢复后重新开放操作', async t => {
  const p = panel(t);
  p.requests[0].reply({ queue: queue('x'.repeat(129)) });
  await tick();
  assert.ok(p.current().offline);
  assert.equal(await p.client.send({ action: 'resume' }, 'x'.repeat(129)), false);
  p.poll();
  p.requests[1].reply({ queue: queue('ready') });
  await tick();
  assert.equal(p.current().offline, false);
  assert.equal(p.current().queue.revision, 'ready');
});

test('切换主目录后按登记的工作区 ID 归组，保留会话实际目录及当前所有目录', () => {
  const main = '/repos/丙/orders', old = '/repos/甲/orders';
  const list = { ids: ['old', 'new', 'another'], byId: {
    old: { cwd: old, title: '旧会话' }, new: { cwd: main, title: '新会话' }, another: { cwd: main, title: '另一项目' },
  }, projectionsBySession: {} };
  const snapshot = { items: [
    { workspaceId: 'id-alpha', title: '订单', path: main, sessionIds: ['old', 'new'], defaultEnvironmentId: 'a' },
    { workspaceId: 'id-beta', title: '订单', path: main, sessionIds: ['another'], defaultEnvironmentId: 'b' },
  ], archivedSessionIds: [] };
  const environments = [
    { environmentId: 'a', resources: [{ kind: 'dir', path: main }, { kind: 'dir', path: old }] },
    { environmentId: 'b', resources: [{ kind: 'dir', path: main }] },
  ];
  const [first, second, other] = desktopTasks(list, snapshot, new Map(), taskRows, environments);
  assert.equal(first.workspaceId, 'id-alpha');
  assert.equal(first.workspaceTitle, second.workspaceTitle);
  assert.notEqual(first.workspaceTitle, other.workspaceTitle);
  assert.deepEqual(first.workspaceDirectories, [main, old]);
  assert.deepEqual(other.workspaceDirectories, [main]);
  assert.equal(first.cwd, old);
  assert.equal(second.cwd, main);
  assert.ok(first.directoryLabel.includes('甲/orders'));
  assert.equal(second.directoryLabel, '');
  const [removed] = desktopTasks(list, snapshot, new Map(), taskRows, [environments[1]]);
  assert.equal(removed.cwd, old);
  assert.deepEqual(removed.workspaceDirectories, [main]);
  list.byId.old.cwd = '/repos/甲/storefront';
  const [distinct] = desktopTasks(list, snapshot, new Map(), taskRows, environments);
  assert.equal(distinct.directoryLabel, 'storefront');
});

test('任务中心借用原生侧栏全文搜索，升级时检查查询交接点', async () => {
  const name = 'dsh-client-ui-workspace';
  const source = await readFile(new URL('./node_modules/@deepseek-ai/dsh-client-ui-workspace/lib/client.js', import.meta.url), 'utf8');
  const patched = customizeWorkbench(name, source);
  assert.ok(patched.includes('搜索会话全文'));
  assert.equal(patched.split('zm-history-project').length, 2);
  assert.equal(patched.split('/* zmzai-search-query */').length, 2);
  assert.equal(customizeWorkbench(name, patched), patched);
  assert.throws(() => customizeWorkbench(name, patched.replace('setLastSearchRequest(shortcutState.searchRequest);', 'noop();')), /全文搜索/);
});
