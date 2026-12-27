import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import { taskRows } from '@zmzai/go-bridge/lib/task-center.mjs';
import center from './scripts/task-center.cjs';

function source(snapshot) {
  const listeners = new Set();
  return {
    getSnapshot: () => snapshot,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    set(value) { snapshot = value; for (const fn of listeners) fn(); },
  };
}

function workspace() {
  const sessions = source({ phase: 'pending' });
  const projects = source({ items: [], archivedSessionIds: [] });
  const status = source(new Map());
  const sent = [], opened = [];
  let click;
  const dispose = center.watchTaskAlerts(sessions, projects, status, center.desktopTasks, taskRows, {
    report: (...args) => sent.push(args),
    onOpen(fn) { click = fn; return () => { click = undefined; }; },
  }, id => opened.push(id));
  const update = (turn, result, files = 0) => sessions.set({
    phase: 'ready', ids: ['s'], byId: { s: { title: 'private', running: result === 'running' } },
    projectionsBySession: { s: { values: { zmzaiTask: { version: 1, status: result, turn, deliverables: files } } } },
  });
  return { update, sent, opened, projects, status, click, dispose };
}

test('新结束的失败与交付各通知一次，启动、回放、切换状态及取消不触发', () => {
  const { update, sent, dispose } = workspace();
  update(1, 'failed');
  update(1, 'failed');
  update(2, 'running');
  update(2, 'failed', 1);
  update(2, 'failed', 1);
  update(2, 'running');
  update(2, 'failed');
  update(3, 'running');
  update(3, 'review', 1);
  update(4, 'running');
  update(4, 'verified', 1);
  update(5, 'running');
  update(5, 'verified');
  dispose();
  update(6, 'running');
  update(6, 'failed');
  assert.deepEqual(sent.filter(([kind]) => kind !== 'clear'), [['failed', 's'], ['delivered', 's']]);
});

test('另一端发起重试即撤下上轮结果，不能误撤本轮刚到的授权提醒', () => {
  const { update, sent, status, dispose } = workspace();
  update(1, 'running');
  update(1, 'failed');
  update(2, 'running');
  update(2, 'verified');
  update(3, 'running');
  update(3, 'done', 1);
  status.set(new Map([['s', { running: true, pendingInteraction: { kind: 'approval', key: 'next' } }]]));
  update(4, 'running');
  assert.deepEqual(sent, [['failed', 's'], ['clear', 's'], ['delivered', 's'], ['clear', 's'], ['approval', 's']]);
  dispose();
});

test('授权按请求去重，撤销和归档及时清理，点击只定位当前目录里的会话', () => {
  const { update, sent, opened, projects, status, click, dispose } = workspace();
  update(1, 'running');
  const request = key => status.set(new Map([['s', { pendingInteraction: { kind: 'approval', key } }]]));
  request('a');
  request('a');
  status.set(new Map());
  request('b');
  click('s');
  click('unknown');
  projects.set({ items: [], archivedSessionIds: ['s'] });
  click('s');
  assert.deepEqual(opened, ['s']);
  assert.deepEqual(sent, [['approval', 's'], ['clear', 's'], ['approval', 's'], ['clear', 's']]);
  dispose();
});

async function native(t) {
  const { createTaskAlerts } = await import('./electron/task-alerts.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'task-notice-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'alerts.json');
  let background = true;
  const opened = [], shown = [];
  class Notice extends EventEmitter {
    static isSupported() { return true; }
    constructor(options) { super(); this.options = options; }
    show() { shown.push(this); }
    close() { this.closed = true; this.emit('close'); }
  }
  const create = () => createTaskAlerts({ file, Notification: Notice, background: () => background, open: id => opened.push(id) });
  return { alerts: create(), create, file, shown, opened, focus() { background = false; } };
}

test('桌面通知按本机开关持久化，前台静默，正文、设置均不含会话标识', async t => {
  const { alerts, create, file, shown, opened, focus } = await native(t);
  alerts.report('failed', 's-private');
  assert.equal(shown.length, 0);
  alerts.set('failed', true);
  const next = create();
  next.report('unknown', 's-private');
  next.report('delivered', 's-private');
  next.report('failed', null);
  next.report('failed', 's-private');
  focus();
  next.report('failed', 'other');
  assert.equal(shown.length, 1);
  assert.match(shown[0].options.body, /测试失败/);
  assert.doesNotMatch(JSON.stringify(shown[0].options) + readFileSync(file, 'utf8'), /private/);
  shown[0].emit('click');
  assert.deepEqual(opened, ['s-private']);
});

test('快速处理的授权不弹出，关闭偏好和切换账号令旧通知与延迟回调失效', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { alerts, shown, opened } = await native(t);
  alerts.set('approval', true);
  alerts.report('approval', 'a');
  t.mock.timers.tick(1500);
  assert.equal(shown.length, 0);
  alerts.report('clear', 'a');
  alerts.report('approval', 'b');
  t.mock.timers.tick(2000);
  assert.equal(shown.length, 1);
  alerts.set('approval', false);
  assert.equal(shown[0].closed, true);
  shown[0].emit('click');
  alerts.set('delivered', true);
  alerts.report('delivered', 'c');
  alerts.set('approval', true);
  alerts.report('approval', 'd');
  alerts.reset();
  t.mock.timers.tick(3000);
  shown[1].emit('click');
  assert.equal(shown.length, 2);
  assert.deepEqual(opened, []);
});
