import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CATALOG, SPECIES, MARKS, preset, describe } from './electron/yunzai/ui/species.js';

test('十六款原型、二十八套可调色预设，克隆、调色不会改动原版', () => {
  const editable = CATALOG.filter((s) => !s.art && !s.original);
  assert.equal(editable.length, 28);
  assert.equal(MARKS.length, 6);
  assert.equal(SPECIES.length, 16);
  for (const s of editable) {
    const copy = preset(s.id);
    assert.deepEqual(copy, {
      species: s.species,
      body: s.body,
      accent: s.accent,
      mark: 'none',
      ...(s.series === 'anime' ? { style: 'anime' } : {}),
    });
    copy.body = '#abcdef';
    assert.notEqual(preset(s.id).body, copy.body);
  }
});

test('内置伙伴 ID 独立，九款原创像素伙伴使用固定编号，提供中英文介绍', () => {
  assert.equal(CATALOG.length, 49);
  assert.equal(new Set(CATALOG.map((s) => s.id)).size, CATALOG.length);
  const originals = CATALOG.filter((s) => s.series === 'studio');
  assert.equal(originals.length, 9);
  assert.equal(new Set(originals.map((s) => s.name)).size, originals.length);
  assert.equal(originals.find((s) => s.id === 'studio-nimbus')?.name, 'Nimbus');
  for (const { id, name, original, kind, line, en } of originals) {
    assert.match(id, /^studio-[a-z0-9-]+$/);
    assert.equal(original, true);
    assert.deepEqual(preset(id), { original: id });
    assert.match(name, /[A-Za-z]/);
    assert.match(kind, /\p{Script=Han}/u);
    assert.match(line, /\p{Script=Han}/u);
    assert.match(en, /[A-Za-z]/);
    assert.doesNotMatch(en, /\p{Script=Han}/u);
  }
  const files = JSON.parse(readFileSync(new URL('./package.json', import.meta.url))).build.files;
  assert.ok(files.includes('electron/yunzai/ui/originals.js'), '原创像素角色未打包');
});

test('三组原画只使用内置编号，像素与手绘可按角色切换', () => {
  const art = CATALOG.filter((s) => s.art);
  assert.equal(art.length, 12);
  const files = JSON.parse(readFileSync(new URL('./package.json', import.meta.url))).build.files;
  const roles = {};
  for (const series of ['pixel', 'wind', 'ink']) {
    const entries = art.filter((s) => s.series === series);
    roles[series] = entries.map((s) => s.species).sort();
    assert.equal(new Set(roles[series]).size, 4);
    const path = `electron/yunzai/ui/travel-${series}.png`;
    assert.ok(files.includes(path), path + ' 未打包');
    const png = readFileSync(new URL(path, import.meta.url));
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    const occupied = [];
    for (const { id, crop, tiles } of entries) {
      assert.ok(id.startsWith(series + '-'));
      assert.deepEqual(preset(id), { art: id });
      const [x, y, w, h] = crop;
      assert.ok(crop.every(Number.isInteger) && x >= 0 && y >= 0 && w > 0 && h > 0, id);
      assert.ok(x + w <= width && y + h <= height, id + ' 超出原画边界');
      for (const [left, top, tw, th] of tiles ?? [crop]) {
        const right = left + tw, bottom = top + th;
        assert.ok(tw > 0 && th > 0 && left >= x && right <= x + w && top >= y && bottom <= y + h, id);
        for (const other of occupied)
          assert.ok(
            left >= other.right || right <= other.left || top >= other.bottom || bottom <= other.top,
            id + ' 与 ' + other.id + ' 的画面重叠',
          );
        occupied.push({ id, left, top, right, bottom });
      }
    }
  }
  assert.deepEqual(roles.pixel, roles.wind);
});

test('一句话创作只匹配本地词表，保留未指定特征，不能识别时有反馈', () => {
  const d = describe('一只薄荷绿的小龙，额头有星星', preset('cloud'));
  assert.equal(d.species, 'dragon');
  assert.equal(d.mark, 'star');
  assert.equal(d.body, '#a5e5ca');
  assert.deepEqual(describe('换成月亮', d), { ...d, mark: 'moon' });
  assert.equal(describe('https://example.invalid/@user', d), null);
  assert.equal(describe('一只小熊猫', d).species, 'panda');
  assert.equal(describe('粉色六角螈，带一颗爱心', d).species, 'axolotl');
});

test('日漫风切换、角色别名和画风保留', () => {
  assert.deepEqual(describe('日漫风的狐狸', preset('cloud')), preset('anime-fox'));
  assert.deepEqual(describe('月白', preset('fox')), preset('luna'));
  assert.deepEqual(describe('猫耳巫女', preset('cloud')), preset('sakura'));
  assert.deepEqual(describe('改成经典风', preset('anime-fox')), preset('fox'));
  assert.deepEqual(describe('变成飞行员，带星星', preset('luna')), { ...preset('sora'), mark: 'star' });
  assert.deepEqual(describe('换成小龙', preset('ren')), preset('anime-dragon'));
  assert.deepEqual(describe('日漫风', preset('fox')), preset('anime-fox'));
});
