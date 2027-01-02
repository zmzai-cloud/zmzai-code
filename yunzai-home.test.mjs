import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHome, decorate, homeView } from './electron/yunzai/home.mjs';

function house(stage = 4) {
  const data = createHome();
  const growth = { stage, themes: [], gifts: [], milestones: [] };
  const view = () => homeView(data, growth);
  const act = (type, id, options) => decorate(data, { type, id, ...options }, growth);
  const item = (id) => view().items.find((o) => o.id === id);
  return { data, growth, view, act, item };
}

test('Y3-01 扩建保留已有位置，切换形态不改变小屋阶段', () => {
  const { growth, item, view, act } = house(0);
  assert.ok(item('bed') && item('light'));
  assert.equal(item('desk'), undefined);
  act('move', 'bed', { x: 300, y: 390 });
  const added = ['leaf', 'desk', 'list', 'scope'];
  for (const [i, id] of added.entries()) {
    growth.stage++;
    assert.equal(item(id).stored, false);
    assert.equal(item('bed').y, 390);
    assert.equal(view().stage, i + 1);
  }
  const before = view();
  growth.form = 'baby';
  assert.deepEqual(view(), before);
});

test('Y3-02 解锁按永久所有权，重复获得不复制摆件，未发布不发纪念物', () => {
  const { growth, view, item, act } = house();
  assert.equal(item('lamp'), undefined);
  assert.throws(() => act('restore', 'lamp'));
  growth.gifts = [
    { id: 'lamp', owned: true },
    { id: 'hammock', owned: false },
  ];
  growth.milestones = ['delivery', 'delivery'];
  assert.equal(view().items.filter((i) => i.id === 'lamp').length, 1);
  assert.ok(item('lamp').source);
  assert.equal(item('hammock'), undefined);
  assert.equal(item('publish'), undefined);
  growth.milestones.push('publish');
  assert.ok(item('publish').source);
});

test('Y3-03 桌面支撑和收纳，墙面不可转向，能旋转的家具不越界', () => {
  const { act, item } = house();
  const desk = item('desk');
  const book = item('book');
  assert.ok(!desk.stored && !book.stored);
  assert.throws(() => act('move', 'book', { x: 110, y: 370 }), /桌/);
  act('move', 'desk', { x: desk.x, y: desk.y - 10 });
  assert.equal(item('book').y, book.y - 10);
  assert.throws(() => act('rotate', 'calendar'), /转/);
  act('rotate', 'desk');
  assert.equal(item('desk').flipped, true);
  assert.throws(() => act('store', 'desk'), /桌面/);
  act('store', 'desk', { confirm: true });
  assert.ok(item('book').stored);
  assert.throws(() => act('restore', 'book'), /桌/);
  act('restore', 'desk');
  act('restore', 'book');
  assert.ok(!item('book').stored);
});

test('Y3-04 越界、重叠和通道拦截不写入；最近空位与连续撤销重启后仍生效', () => {
  const { data, growth, act, view, item } = house();
  const before = view();
  for (const x of [-1, 30, 450, NaN, Infinity, 900, 360.5, item('bed').x]) {
    assert.throws(() => act('move', 'leaf', { x, y: 400 }));
    assert.deepEqual(view(), before);
  }
  const bed = item('bed');
  act('store', 'bed');
  act('move', 'leaf', { x: bed.x, y: bed.y });
  assert.throws(() => act('restore', 'bed'), /空位/);
  assert.ok(item('bed').stored);
  act('store', 'scope');
  act('restore', 'bed');
  assert.ok(!item('bed').stored && item('bed').x !== bed.x);
  assert.equal(item('leaf').x, bed.x);
  assert.deepEqual(homeView(JSON.parse(JSON.stringify(data)), growth), view());
  for (let i = 0; i < 4; i++) act('undo');
  assert.deepEqual(view(), before);
});

test('Y3-05 九套主题布局相互独立，拒绝未完成主题和非白名单选项', () => {
  const { growth, act, view, item } = house();
  const ids = ['mail', 'workshop', 'aurora', 'library', 'cafe', 'forest', 'ocean', 'snow', 'train'];
  growth.themes = ids.map((id) => ({ id, name: id, complete: false }));
  assert.throws(() => act('theme', 'mail'));
  for (const t of growth.themes) {
    t.complete = true;
    act('theme', t.id);
    assert.equal(view().theme, t.id);
    assert.ok(view().items.some((i) => i.theme === t.id && !i.stored));
    assert.ok(!item('bed').stored);
    act('store', 'bed');
    act('style', 'rug', { value: 1 });
  }
  act('theme', 'default');
  assert.ok(!item('bed').stored);
  assert.equal(view().styles.rug, 0);
  act('theme', 'mail');
  assert.ok(item('bed').stored);
  assert.equal(view().styles.rug, 1);
  for (const id of ['__proto__', 'constructor', 'invalid']) {
    assert.throws(() => act('theme', id));
    assert.throws(() => act('style', id, { value: 1 }));
  }
});
