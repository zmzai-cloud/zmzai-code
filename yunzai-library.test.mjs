import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEngine, createProfile } from './electron/yunzai/engine.mjs';
import { openStore } from './electron/yunzai/store.mjs';

const design = { species: 'fox', body: '#ff7700', accent: '#1234ab', mark: 'star' };
const sprite = 'b'.repeat(64);
const custom = (engine, type, args) => engine.act({ type: 'companion', action: { type, ...args } });
function setup(t, options = {}) {
  const root = fs.mkdtempSync(join(tmpdir(), 'yunzai-library-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const owner = 'a'.repeat(64);
  const open = (user = owner) => openStore(root, user, createProfile);
  const store = open();
  return {
    file: join(root, owner + '.json'),
    backup: join(root, 'life.yunzai'),
    open,
    store,
    engine: createEngine(store, options),
  };
}

test('旧档保留昵称和进度，切换全部内置伙伴不改变成长、小屋、工作清单或会话', async (t) => {
  const { store, engine } = setup(t);
  store.update((p) => {
    delete p.creations;
    delete p.companionId;
    p.enabled = p.adopted = true;
    p.settings.name = '棉花';
    p.growth.xp = 120;
    p.growth.earned = 3;
    p.assistant.aiEnabled = false;
  });
  const before = store.read();
  assert.equal(engine.snapshot('pet').companion.id, 'cloud');
  assert.equal(engine.snapshot('pet').companion.name, '棉花');
  assert.deepEqual(engine.snapshot('settings').creations, []);
  const { CATALOG, preset } = await import('./electron/yunzai/ui/species.js');
  assert.equal(CATALOG.length, 49);
  for (const { id, name } of CATALOG) {
    custom(engine, 'choose', { id });
    for (const view of ['pet', 'home', 'panel', 'quick', 'settings']) {
      const snap = engine.snapshot(view);
      assert.deepEqual(snap.companion, { id, name, design: preset(id) });
      assert.equal(snap.settings.name, name);
    }
  }
  for (const field of ['growth', 'home', 'assistant', 'refs'])
    assert.deepEqual(store.read()[field], before[field]);
});

for (const [id, name, kind] of [
  ['pixel-dog', '邮差', 'art'],
  ['studio-nimbus', '积雨云', 'original'],
]) {
  test(`内置伙伴 ${id} 按编号领养，重启保留，不能通过创作入口伪造或占用作品名额`, (t) => {
    const { engine, open } = setup(t);
    engine.act({ type: 'adopt', companionId: id, name });
    const fresh = createEngine(open());
    const expected = { id, name, design: { [kind]: id } };
    assert.deepEqual(fresh.snapshot('pet').companion, expected);
    assert.throws(() => custom(fresh, 'edit', { id, design }));
    assert.throws(() => custom(fresh, 'remove', { id }));
    assert.throws(() => custom(fresh, 'create', { design: expected.design }));
    assert.throws(() => custom(fresh, 'choose', { id: id.split('-')[0] + '-unknown' }));
    assert.deepEqual(fresh.snapshot('pet').companion, expected);
    assert.deepEqual(fresh.snapshot('settings').creations, []);
  });
}

test('领养内建、自创与非法组合互斥，无效输入不会开启或写入', (t) => {
  const { engine, store } = setup(t);
  const before = store.read();
  for (const data of [
    { companionId: 'unknown' },
    { companionId: null },
    { companionId: 'fox', design },
    { design: { art: 'pixel-dog' } },
    { design: { original: 'studio-nimbus' } },
    { design: { ...design, original: 'studio-nimbus' } },
    { design: null },
    { design: {} },
    { design: { ...design, mark: 'bogus' } },
    { design: { ...design, body: 'javascript:alert(1)' } },
    { design: { ...design, accent: ['#123456'] } },
    { design: { ...design, species: '__proto__' } },
    { design: { ...design, xp: 200 } },
    { design: { ...design, style: 'classic' } },
    { design: { ...design, style: 'bogus' } },
    { design: { ...design, species: 'sakura' } },
    { design: { ...design, species: 'anime-fox', style: 'anime' } },
    { design: { ...design, sprite } },
    { design: { sprite } },
    { name: { title: '苹果' } },
  ]) {
    assert.throws(() => engine.act({ type: 'adopt', name: '栗子', ...data }));
    assert.deepEqual(store.read(), before);
  }
  engine.act({ type: 'adopt', companionId: 'fox', name: '  小\t橘 ' });
  assert.equal(engine.snapshot('pet').companion.id, 'fox');
  assert.equal(engine.snapshot('pet').settings.name, '小橘');
  assert.throws(() => engine.act({ type: 'adopt', design, name: '重复领养' }));
  assert.equal(engine.snapshot('settings').creations.length, 0);
});

test('同名作品可单独使用、编辑、改名、移除；重启保持选择，库仅在设置页可见', (t) => {
  const { engine, open } = setup(t);
  engine.act({ type: 'adopt', name: '奶糖', design });
  const first = engine.snapshot('pet').companion;
  assert.match(first.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(first.design, design);
  custom(engine, 'create', { name: '奶糖', design });
  const second = engine.snapshot('pet').companion;
  assert.notEqual(second.id, first.id);
  custom(engine, 'edit', { id: first.id, name: '雪团', design: { ...design, mark: 'heart' } });
  assert.equal(engine.snapshot('pet').companion.id, first.id);
  assert.equal(engine.snapshot('pet').companion.design.mark, 'heart');
  engine.act({ type: 'settings', patch: { name: '🍊'.repeat(19) } });
  const fresh = createEngine(open());
  const snap = fresh.snapshot('settings');
  assert.equal(snap.creations.find((p) => p.id === first.id).name, '🍊'.repeat(16));
  assert.equal(snap.companion.name, snap.settings.name);
  assert.equal(snap.creations.length, 2);
  for (const view of ['pet', 'quick', 'home', 'panel']) {
    assert.equal('creations' in fresh.snapshot(view), false);
    assert.doesNotMatch(JSON.stringify(fresh.snapshot(view)), /奶糖/);
  }
  custom(fresh, 'choose', { id: second.id, name: '豆沙' });
  custom(fresh, 'remove', { id: first.id });
  assert.equal(fresh.snapshot('pet').companion.name, '豆沙');
  assert.deepEqual(fresh.snapshot('settings').creations, [{ ...second, name: '豆沙' }]);
  custom(fresh, 'remove', { id: second.id });
  assert.equal(fresh.snapshot('pet').companion.id, 'cloud');
  assert.equal(fresh.snapshot('settings').creations.length, 0);
  assert.throws(() => custom(fresh, 'choose', { id: second.id }));
  assert.throws(() => custom(fresh, 'remove', { id: 'cloud' }));
  assert.throws(() => custom(fresh, 'edit', { id: 'fox', name: '盐', design }));
});

test('自创上限 24，只允许启用时增改，禁用后不丢失', (t) => {
  const { engine } = setup(t);
  assert.throws(() => custom(engine, 'create', { name: '小白', design }));
  engine.act({ type: 'adopt' });
  for (let i = 0; i < 24; i++) custom(engine, 'create', { name: '小白' + i, design });
  const id = engine.snapshot('pet').companion.id;
  assert.throws(() => custom(engine, 'create', { name: '第25只', design }), /24/);
  assert.throws(() => custom(engine, 'edit', { id, name: '空白', design: { ...design, body: '#zzz' } }));
  engine.act({ type: 'enable', enabled: false });
  assert.throws(() => custom(engine, 'remove', { id }));
  engine.act({ type: 'enable', enabled: true });
  assert.equal(engine.snapshot('pet').companion.name, '小白23');
  assert.equal(engine.snapshot('settings').creations.length, 24);
  custom(engine, 'remove', { id });
  custom(engine, 'create', { name: '再加一只', design });
});

test('图集仅保存已验证的本账号摘要，重复引用删除一条仍需保留，工作备份不含自创信息', async (t) => {
  const { spriteIds } = await import('./electron/yunzai/library.mjs');
  const { engine, store, open, backup } = setup(t, { hasSprite: (id) => id === sprite });
  engine.act({ type: 'adopt', design: { sprite }, name: '自带图集' });
  const { id } = engine.snapshot('pet').companion;
  custom(engine, 'edit', { id, name: '改名图集' });
  assert.equal(engine.snapshot('pet').companion.design.sprite, sprite);
  custom(engine, 'create', { name: '同图集', design: { sprite } });
  assert.deepEqual(spriteIds(store.read()), [sprite]);
  custom(engine, 'remove', { id });
  assert.deepEqual(spriteIds(store.read()), [sprite]);
  for (const bad of [{ sprite: 'a'.repeat(64) }, { sprite: '../foo' }, { sprite, url: 'file:///x' }]) {
    assert.throws(() => custom(engine, 'create', { name: '私密', design: bad }));
  }
  const other = createEngine(open('c'.repeat(64)));
  assert.deepEqual(other.snapshot('settings').creations, []);
  assert.throws(() => other.act({ type: 'adopt', design: { sprite }, name: '另一个账号' }));
  for (const section of ['life', 'work']) {
    store.backup(section, backup);
    assert.doesNotMatch(fs.readFileSync(backup, 'utf8'), /同图集|b{64}/);
  }
  custom(engine, 'remove', { id: engine.snapshot('pet').companion.id });
  assert.deepEqual(spriteIds(store.read()), []);
});

test('养成备份合并本地绘制作品，不覆盖新选择、后续编辑或复活已删作品', (t) => {
  const { store, engine, open, file, backup } = setup(t);
  engine.act({ type: 'adopt', name: '棉花' });
  const original = fs.readFileSync(file);
  custom(engine, 'create', { name: '雪团', design });
  const { id } = engine.snapshot('pet').companion;
  store.backup('life', backup);
  fs.writeFileSync(file, original);
  const next = open(),
    fresh = createEngine(next);
  next.restore('life', backup, fresh.context());
  assert.equal(fresh.snapshot('pet').companion.name, '棉花');
  assert.deepEqual(fresh.snapshot('settings').creations, [{ id, name: '雪团', design }]);
  custom(fresh, 'edit', { id, name: '新名', design });
  next.restore('life', backup, fresh.context());
  assert.equal(fresh.snapshot('settings').creations[0].name, '新名');
  custom(fresh, 'remove', { id });
  next.restore('life', backup, fresh.context());
  assert.deepEqual(fresh.snapshot('settings').creations, []);
});

test('自创日漫重启后仍保留，丢失的图片无法被重新选用', (t) => {
  const { engine, open } = setup(t, { hasSprite: (id) => id === sprite });
  engine.act({ type: 'adopt', design: { sprite } });
  const { id } = engine.snapshot('settings').companion;
  const anime = { ...design, style: 'anime', species: 'sora' };
  custom(engine, 'create', { design: anime, name: '追风' });
  const fresh = createEngine(open(), { hasSprite: () => false });
  assert.deepEqual(fresh.snapshot('pet').companion.design, anime);
  assert.throws(() => custom(fresh, 'choose', { id }), /重新导入/);
  assert.equal(fresh.snapshot('settings').companion.name, '追风');
  custom(fresh, 'remove', { id });
  assert.equal(fresh.snapshot('settings').creations.length, 1);
});
