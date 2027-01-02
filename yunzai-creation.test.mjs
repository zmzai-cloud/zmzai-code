import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { zmReadPet, zmPetPainter } from './scripts/yunzai-card.cjs';

const skill = readFileSync(new URL('./skills/yunzai/SKILL.md', import.meta.url), 'utf8');
const sample = skill.split('```yunzai\n')[1].split('```')[0];
const json = (layers, extra = {}) => JSON.stringify({ name: '糖果', layers, ...extra });
const ink = '#123abc';

test('随包的创作技能示例可直接绘制，眼睛层和路径按声明解析', () => {
  const files = JSON.parse(readFileSync(new URL('./package.json', import.meta.url))).build.files;
  for (const item of ['skills/yunzai/SKILL.md', 'electron/yunzai/ui/sticker.js'])
    assert.ok(files.includes(item));
  const parsed = zmReadPet(sample);
  assert.equal(parsed.name, '海盐');
  assert.equal(parsed.layers.filter((l) => l.eye).length, 4);
  assert.equal(zmReadPet(json([[ink, 'M 4 6, 23 17 8 14Z']])).layers[0].shape, 'M 4 6 L 23 17 L 8 14 Z');
  assert.equal(typeof zmPetPainter, 'function');
});

test('会话画稿拒绝不完整路径、外链、非绘图字段、非法颜色和超出资源限制的内容', () => {
  const good = [ink, [52, 90, 29, 18]];
  for (const content of [
    sample.slice(0, -5),
    'null',
    '<svg></svg>',
    json([]),
    json([good], { name: '\u202e文件' }),
    json([good], { save: true }),
    json([good], { path: 'file:///tmp/photo' }),
    json([['url(https://example.invalid/)', good[1]]]),
    json([[ink, 'M 0 0 L 4']]),
    json([[ink, 'C 1 0 1 2 3 4']]),
    json([[ink, 'M -125 8 L 12 24']]),
    json([[ink, 'M0 0Z3']]),
    json([[ink, 'M1 2<script/>']]),
    json([[ink, 'https://example.invalid/a.png']]),
    json([['none', good[1]]]),
    json([[ink, [0, 10, 1, 0]]]),
    json([[ink, good[1], ink, 13]]),
    json([[ink, good[1], ink, 3, '<script>']]),
    json(Array(65).fill(good)),
    json([[ink, 'M 1 1' + ' L2 3'.repeat(180)]]),
    json(Array(10).fill([ink, 'M 1 1' + ' L2 3'.repeat(111)])),
    ' '.repeat(24001) + sample,
  ])
    assert.throws(() => zmReadPet(content));
});
