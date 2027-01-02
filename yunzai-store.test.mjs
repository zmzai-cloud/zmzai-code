import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAssistant, assistantAction } from './electron/yunzai/assistant.mjs';
import { createGrowth, interact, settle } from './electron/yunzai/growth.mjs';
import { createHome } from './electron/yunzai/home.mjs';
import { openStore } from './electron/yunzai/store.mjs';

const now = new Date(2026, 0, 20, 10).getTime(), owner = 'a'.repeat(64);
const context = { authorized: true, now, day: '2026-01-20', projects: [{ id: 'p', name: '示例' }], tasks: [] };
const create = () => ({
  adopted: false, enabled: false, settings: { name: '原名' }, refs: ['定位私有编号'],
  growth: createGrowth(), home: createHome(), assistant: createAssistant(),
});
const observed = {
  valid: true, sessionId: '始终不导出会话名称', roundId: 'r', completedAt: now, delivered: true,
};
function setup(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'yunzai-store-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'profile');
  const open = (id = owner) => openStore(dir, id, create);
  const file = join(dir, owner + '.json');
  return { root, dir, open, file, life: join(root, 'life.json'), work: join(root, 'work.json') };
}

test('云崽存档多窗口读取最新已确认版本，回调失败、禁止异步、磁盘替换失败均不丢星或半写入', t => {
  const { dir, file, open } = setup(t);
  const a = open(), b = open();
  assert.throws(() => { a.read().settings.name = '未确认'; });
  const result = a.update(s => settle(s.growth, observed));
  assert.equal(result.xp, 14);
  assert.equal(b.read().growth.earned, 2);
  const before = fs.readFileSync(file, 'utf8');
  const version = fs.statSync(file, { bigint: true });
  a.update(s => settle(s.growth, observed));
  const noOp = fs.statSync(file, { bigint: true });
  assert.deepEqual([noOp.ino, noOp.mtimeNs], [version.ino, version.mtimeNs]);
  const feed = s => interact(s.growth, { type: 'feed', count: 1, expectedFed: 0 }, now);
  assert.throws(() => a.update(s => { feed(s); throw new Error('取消'); }), /取消/);
  assert.throws(() => a.update(async s => feed(s)));
  // Interrupt the real atomic replacement after serialization and temporary write.
  const rename = t.mock.method(fs, 'renameSync', () => { throw new Error('写入中断'); });
  try { assert.throws(() => a.update(feed)); } finally { rename.mock.restore(); }
  assert.equal(a.read().growth.fed, 0);
  assert.equal(open().read().growth.fed, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(fs.readdirSync(dir).some(f => f.endsWith('.tmp')), false);
  b.update(feed);
  assert.equal(a.read().growth.fed, 1);
  assert.equal(open().update(s => settle(s.growth, observed)).changed, false);
  assert.equal(a.read().growth.earned, 2);
  if (process.platform !== 'win32') for (const f of fs.readdirSync(dir)) {
    assert.equal(fs.statSync(join(dir,f)).mode & 0o077, 0);
  }
});

test('云崽损坏主档不自动重置；签名不符、跨目录、跨账号和越界备份一律拒绝', t => {
  const { root, dir, file, open, life } = setup(t);
  assert.throws(() => open('../bad'));
  const a = open();
  a.update(s => settle(s.growth, observed));
  a.backup('life', life);
  const saved = fs.readFileSync(life, 'utf8');
  assert.match(saved, /"earned":2/);
  assert.doesNotMatch(saved, /定位私有编号|始终不导出会话名称|原名/);
  assert.throws(() => open('b'.repeat(64)).restore('life', life, context));
  const other = openStore(join(root, 'other'), owner, create);
  assert.throws(() => other.restore('life', life, context));
  assert.throws(() => a.restore('work', life, context));
  assert.throws(() => a.backup('unknown', life));
  assert.throws(() => a.backup('life', file));
  assert.throws(() => a.backup('life', join(dir, owner + '.key')));
  fs.writeFileSync(life, saved.replace('"earned":2', '"earned":222'));
  assert.throws(() => a.restore('life', life, context));
  assert.equal(a.read().growth.earned, 2);
  const original = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, original.replace('"earned":2', '"earned":222'));
  assert.throws(() => open());
  assert.throws(() => a.update(s => { s.enabled = true; }));
  fs.writeFileSync(file, '{');
  assert.throws(() => open());
  assert.equal(fs.readFileSync(file, 'utf8'), '{');
});

test('云崽分区恢复不回退已得或已喂的星，布局可恢复，重放备份不重发已删除纪念卡', t => {
  const { open, life } = setup(t);
  const a = open();
  a.backup('life', life);
  a.update(s => settle(s.growth, observed));
  assert.throws(() => a.restore('life', life, context));
  a.backup('life', life);
  a.update(s => interact(s.growth, { type: 'feed', count: 1, expectedFed: 0 }, now));
  assert.throws(() => a.restore('life', life, context));
  assert.equal(a.read().growth.fed, 1);
  a.backup('life', life);
  a.update(s => {
    s.settings.name = '新名字';
    s.home.layouts.default = { positions: {} };
    interact(s.growth, { type: 'forgetCard', id: 'delivery' });
  });
  a.restore('life', life, context);
  a.restore('life', life, context);
  const next = open().read();
  assert.deepEqual(next.home, createHome());
  assert.equal(next.settings.name, '新名字');
  assert.equal(next.growth.cards.some(c => c.id === 'delivery'), false);
  assert.equal(next.growth.fed, 1);
});

test('云崽个人备份撤权时停用，过期提醒不补发，已遗忘偏好和已移除待办不复活', t => {
  const { open, work } = setup(t);
  const a = open();
  const act = action => a.update(s => assistantAction(s.assistant, action, context));
  act({ type: 'memory', project: 'p', text: '先给图再讲解' });
  act({ type: 'add', title: '看看回信', project: 'p', due: now + 10_000 });
  a.update(s => { s.assistant.aiEnabled = true; });
  a.backup('work', work);
  if (process.platform !== 'win32') assert.equal(fs.statSync(work).mode & 0o077, 0);
  const saved = fs.readFileSync(work, 'utf8');
  assert.match(saved, /先给图再讲解/);
  assert.doesNotMatch(saved, /定位私有编号|原名|aiEnabled|growth|bookmarks|watches/);
  assert.throws(() => a.restore('work', work, { ...context, authorized: false }));
  act({ type: 'forget', id: a.read().assistant.memories[0].id });
  a.update(s => {
    s.assistant.todos = [];
    s.assistant.aiEnabled = false;
  });
  const ctx = { ...context, now: now + 30_000 };
  a.restore('work', work, { ...ctx, projects: [] });
  assert.equal(a.read().assistant.todos.length, 0);
  a.restore('work', work, ctx);
  assert.equal(a.read().assistant.todos[0].due, null);
  act({ type: 'remove', id: a.read().assistant.todos[0].id });
  a.restore('work', work, ctx);
  const next = open().read().assistant;
  assert.deepEqual(next.memories, []);
  assert.equal(next.aiEnabled, false);
  assert.deepEqual(next.todos, []);
});

test('云崽中断恢复只清理本档未提交的临时文件，密钥丢失后拒绝继续落盘', t => {
  const { dir, file, open } = setup(t);
  const store = open();
  store.update(draft => { draft.settings.name = '确认过的名字'; });
  const pending = join(dir, '.' + owner + '.json.00000000-0000-0000-0000-000000000000.tmp');
  const unrelated = join(dir, '.example.json.00000000-0000-0000-0000-000000000000.tmp');
  fs.writeFileSync(pending, '{"broken":');
  fs.writeFileSync(unrelated, '保留');
  assert.equal(open().read().settings.name, '确认过的名字');
  assert.equal(fs.existsSync(pending), false);
  assert.equal(fs.readFileSync(unrelated, 'utf8'), '保留');
  const original = fs.readFileSync(file, 'utf8');
  fs.unlinkSync(join(dir, owner + '.key'));
  assert.throws(() => store.update(draft => { draft.settings.name = '未确认'; }));
  assert.throws(() => open());
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});

test('云崽另一窗口在修改期间提交后，旧草稿不会覆盖新状态', t => {
  const { open } = setup(t);
  const a = open(), b = open();
  assert.throws(() => a.update(s => {
    s.settings.name = '旧';
    b.update(d => { d.settings.name = '新'; });
  }));
  assert.equal(a.read().settings.name, '新');
});

test('云崽同档案从更早系统快照开始工作，导入较新但分叉的备份也不丢失当下已结轮次', t => {
  const { open, life, file } = setup(t);
  const initial = open();
  const systemSnapshot = fs.readFileSync(file);
  initial.update(s => settle(s.growth, observed));
  initial.update(s => { s.enabled = true; });
  initial.backup('life', life);
  fs.writeFileSync(file, systemSnapshot);
  const reverted = open(), other = { ...observed, roundId: 'different' };
  reverted.update(s => settle(s.growth, other));
  assert.throws(() => reverted.restore('life', life, context));
  assert.equal(reverted.update(s => settle(s.growth, other)).changed, false);
  assert.equal(reverted.read().growth.earned, 2);
});

test('云崽同档案恢复完整后续进度，不凭版本号重新显示本地已移除纪念卡', t => {
  const { open, life, file } = setup(t);
  const initial = open();
  initial.update(s => settle(s.growth, observed));
  const original = fs.readFileSync(file);
  initial.update(s => settle(s.growth, { ...observed, roundId: 'next' }));
  initial.update(s => { s.enabled = true; });
  initial.backup('life', life);
  fs.writeFileSync(file, original);
  const current = open();
  current.update(s => interact(s.growth, { type: 'forgetCard', id: 'delivery' }));
  current.restore('life', life, context);
  assert.equal(current.read().growth.rounds, 2);
  assert.deepEqual(current.read().growth.cards, []);
  assert.equal(current.read().enabled, false);
});

test('云崽档案分叉后，较旧但包含全部进度的签名备份可找回工作与收藏', t => {
  const { open, life, file } = setup(t);
  const initial = open();
  initial.update(s => settle(s.growth, observed));
  const original = fs.readFileSync(file);
  initial.update(s => settle(s.growth, { ...observed, roundId: 'next' }));
  initial.backup('life', life);
  fs.writeFileSync(file, original);
  const current = open();
  for (let i = 0; i < 4; i++) current.update(s => interact(s.growth, { type: 'pet' }, now + i));
  current.restore('life', life, context);
  assert.equal(current.read().growth.rounds, 2);
  assert.equal(interact(structuredClone(current.read().growth), { type: 'pet' }, now + 5).motion, 'shy');
});
