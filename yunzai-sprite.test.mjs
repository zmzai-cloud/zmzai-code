import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { createSprites } from './electron/yunzai/sprites.mjs';
import { spriteInfo } from './electron/yunzai/ui/sprite.js';

const owner = 'a'.repeat(64);
function png(width = 4, height = 4) {
  const chunk = (key, data = Buffer.alloc(0)) => {
    const buffer = Buffer.alloc(data.length + 12);
    buffer.writeUInt32BE(data.length);
    buffer.write(key, 4);
    data.copy(buffer, 8);
    buffer.writeUInt32BE(crc32(buffer.subarray(4, -4)), buffer.length - 4);
    return buffer;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = 6;
  const pixels = Buffer.alloc((4 * width + 1) * height);
  pixels[4] = 255;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND'),
  ]);
}
function storage(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'yunzai-pictures-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('自创伙伴图片按账号隔离，只接受图片字节，不读取路径。重复保存去重，删除仅清理未引用的本账号图片', (t) => {
  const dir = storage(t);
  const a = createSprites(dir, owner),
    b = createSprites(dir, 'b'.repeat(64));
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.throws(() => createSprites(dir, '../bad'));
  for (const bad of [
    'file:///test.png',
    'test.png',
    null,
    [],
    { path: 'test.png' },
    new Uint8Array(8 * 1024 * 1024 + 1),
  ])
    assert.throws(() => a.save(bad));
  const content = png(),
    hash = a.save(content);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(a.save(new Uint8Array(content)), hash);
  assert.equal(a.has(hash), true);
  assert.deepEqual(Buffer.from(createSprites(dir, owner).read(hash)), content);
  assert.equal(b.has(hash), false);
  assert.throws(() => b.read(hash));
  assert.throws(() => a.read('../' + hash));
  const extra = a.save(png(7, 3));
  b.save(content);
  a.prune([extra]);
  assert.equal(a.has(hash), false);
  assert.equal(a.has(extra), true);
  assert.equal(b.has(hash), true);
  a.prune([]);
  assert.equal(a.has(extra), false);
});
test('自创伙伴图片拒绝截断、损坏和伪装格式，限制普通图片边长并识别两种精灵图', (t) => {
  const a = createSprites(storage(t), owner),
    good = png(),
    damaged = Buffer.from(good);
  damaged[42] ^= 1;
  for (const bad of [
    Buffer.from('<svg/>'),
    good.subarray(0, -3),
    damaged,
    png(2050, 1),
    Buffer.concat([good, Buffer.from('junk')]),
  ])
    assert.throws(() => a.save(bad));
  for (const height of [1872, 2288]) assert.equal(spriteInfo(png(1536, height)).atlas, true);
  assert.equal(spriteInfo(good).atlas, false);
});
test('自创伙伴图片读写和清理拒绝被替换的文件和软链接', { skip: process.platform === 'win32' }, (t) => {
  const dir = storage(t),
    a = createSprites(dir, owner),
    hash = a.save(png());
  const file = fs.readdirSync(dir, { recursive: true }).find((x) => x.includes(hash));
  const path = join(dir, file);
  fs.writeFileSync(path, png(5, 6));
  assert.throws(() => a.read(hash));
  const other = join(dir, 'secret');
  fs.writeFileSync(other, 'untouched');
  fs.unlinkSync(path);
  fs.symlinkSync(other, path);
  assert.throws(() => a.save(png()));
  assert.throws(() => a.read(hash));
  a.prune([]);
  assert.equal(fs.readFileSync(other, 'utf8'), 'untouched');
  const parent = join(dir, file.split('/')[0]);
  fs.renameSync(parent, parent + '.bak');
  fs.symlinkSync(parent + '.bak', parent);
  assert.throws(() => a.save(png(9, 6)));
});

test(
  '自创伙伴在隔离 CSP 下解码透明 PNG 与 WebP，拒绝空白和不透明图片，按动作绘制精灵图',
  { skip: process.env.WEB_SMOKE !== '1' },
  async (t) => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ channel: 'chrome' });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.route('**/*', (r) =>
      r.request().url() === 'http://ui.local/sprite.js'
        ? r.fulfill({ path: 'electron/yunzai/ui/sprite.js', contentType: 'text/javascript' })
        : r.fulfill({
            body: '<!doctype html><title>测试</title>',
            contentType: 'text/html',
            headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; img-src 'self'" },
          }),
    );
    await page.goto('http://ui.local/');
    const result = await page.evaluate(async () => {
      const { drawSprite, decodeSprite } = await import('./sprite.js');
      const source = document.createElement('canvas'),
        out = document.createElement('canvas');
      source.width = source.height = 128;
      out.width = 320;
      out.height = 260;
      const src = source.getContext('2d'),
        c = out.getContext('2d', { willReadFrequently: true });
      const bytes = async (mime = 'image/png') =>
        new Uint8Array(await (await new Promise((r) => source.toBlob(r, mime))).arrayBuffer());
      const bad = async () => {
        try {
          await decodeSprite(await bytes());
          return false;
        } catch {
          return true;
        }
      };
      const checks = [await bad()];
      src.fillStyle = '#c32651';
      src.fillRect(0, 0, 128, 128);
      checks.push(await bad());
      src.clearRect(0, 0, 128, 128);
      src.fillRect(42, 32, 54, 62);
      const render = (sprite, status, time = 0, still = true) => {
        c.clearRect(0, 0, 320, 260);
        drawSprite(c, sprite, { status, time, still, stage: 1 });
        return out.toDataURL();
      };
      const webp = await bytes('image/webp');
      for (const data of [webp, await bytes()]) {
        const sprite = await decodeSprite(data);
        const frames = [
          'idle',
          'working',
          'waiting',
          'failed',
          'review',
          'passed',
          'delivered',
          'done',
          'sleep',
          'stopped',
        ].map((s) => render(sprite, s));
        checks.push(
          !sprite.atlas,
          new Set(frames).size === frames.length,
          render(sprite, 'idle', 42) === frames[0],
          c.getImageData(160, 130, 1, 1).data[3] === 255,
          c.getImageData(0, 0, 1, 1).data[3] === 0,
        );
        sprite.image.close();
        const thumb = await decodeSprite(data, { thumbnail: true });
        render(thumb, 'idle');
        checks.push(
          thumb.image.width === 54,
          thumb.image.height === 62,
          c.getImageData(160, 130, 1, 1).data[3] === 255,
        );
        thumb.image.close();
      }
      for (const height of [1872, 2288]) {
        source.width = 1536;
        source.height = height;
        for (const [row, count] of [6, 8, 8, 4, 5, 8, 6, 6, 6].entries())
          for (let col = 0; col < count; col++) {
            src.fillStyle = 'rgb(' + (20 + row * 20) + ',' + (10 + col * 10) + ',100)';
            src.fillRect(192 * col + 36, 208 * row + 40, 120, 140);
          }
        const sprite = await decodeSprite(await bytes());
        checks.push(sprite.atlas);
        for (const [status, row] of Object.entries({
          idle: 0,
          working: 7,
          waiting: 6,
          failed: 5,
          review: 8,
          passed: 4,
          done: 3,
        })) {
          render(sprite, status, 22);
          const rgba = c.getImageData(160, 130, 1, 1).data;
          checks.push(rgba[0] === 20 + row * 20 && rgba[1] === 10);
        }
        render(sprite, 'idle', 0.29, false);
        checks.push(c.getImageData(160, 130, 1, 1).data[1] === 20);
        sprite.image.close();
        const thumb = await decodeSprite(await bytes(), { thumbnail: true });
        render(thumb, 'working', 0.29, false);
        const first = c.getImageData(160, 130, 1, 1).data;
        checks.push(thumb.image.width === 192, thumb.image.height === 208, first[0] === 20, first[1] === 10);
        thumb.image.close();
        src.clearRect(0, 0, 192, 208);
        checks.push(await bad());
      }
      return { checks, webp: [...webp] };
    });
    assert.ok(result.checks.every(Boolean), JSON.stringify(result.checks));
    assert.doesNotThrow(() => createSprites(storage(t), owner).save(Uint8Array.from(result.webp)));
  },
);
