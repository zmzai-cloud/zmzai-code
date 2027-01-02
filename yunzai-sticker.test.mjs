import test from 'node:test';
import assert from 'node:assert/strict';
import { basename, join } from 'node:path';
import { materialInfo } from './electron/yunzai/ui/sticker.js';
import { maxSpriteBytes, spriteInfo } from './electron/yunzai/ui/sprite.js';

test('本地素材在解码前检查像素和字节预算，JPG 原图不能作为桌宠存档', () => {
  const header = Uint8Array.of(
    255,
    216,
    255,
    224,
    0,
    2,
    255,
    194,
    0,
    11,
    8,
    0,
    64,
    0,
    128,
    1,
    1,
    17,
    0,
    255,
    217,
  );
  assert.deepEqual(materialInfo(header), { mime: 'image/jpeg', width: 128, height: 64 });
  assert.throws(() => spriteInfo(header));
  assert.throws(() => materialInfo(header.subarray(0, 16)));
  header[13] = 33;
  assert.throws(() => materialInfo(header), /像素/);
  header[11] = header[13] = 20;
  assert.throws(() => materialInfo(header), /像素/);
  assert.throws(() => materialInfo(new Uint8Array(maxSpriteBytes + 1)), /8 MB/);
  assert.throws(() =>
    materialInfo(new TextEncoder().encode('<svg><image href="https://example.invalid"/></svg>')),
  );
});

test(
  '工坊粘图和会话草稿共用本地预览，只有确认才创建，取消后不拦截粘贴',
  { skip: process.env.WEB_SMOKE !== '1' },
  async (t) => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ channel: 'chrome' });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 820, height: 666 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (r) => {
      const url = new URL(r.request().url());
      if (url.origin !== 'http://ui.local') {
        errors.push(url.origin);
        return r.abort();
      }
      if (url.pathname === '/')
        return r.fulfill({
          contentType: 'text/html',
          headers: {
            'Content-Security-Policy':
              "default-src 'none'; script-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'",
          },
          body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/studio.css"><main></main>',
        });
      return r.fulfill({ path: join('electron/yunzai/ui', basename(url.pathname)) });
    });
    await page.goto('http://ui.local/');
    await page.evaluate(async () => {
      const { mountStudio } = await import('./studio.js');
      const { preset } = await import('./species.js');
      const { prepareSticker } = await import('./sticker.js');
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      async function picture(type, w = 100, h = 60, clear = false) {
        canvas.width = w;
        canvas.height = h;
        context.fillStyle = '#b73542';
        const margin = clear ? 10 : 0;
        context.fillRect(margin, margin, w - margin * 2, h - margin * 2);
        return new Uint8Array(
          await (await new Promise((resolve) => canvas.toBlob(resolve, type))).arrayBuffer(),
        );
      }
      const jpg = await picture('image/jpeg');
      const png = await picture('image/png');
      const transparent = await picture('image/png', 100, 60, true);
      const webp = await picture('image/webp');
      const oversized = await picture('image/png', 2200, 1100, true);
      const brokenAtlas = await picture('image/png', 1536, 1872);
      window.files = { jpg, png, webp, transparent, oversized, brokenAtlas };
      window.checkImage = async (bytes) => {
        const { sprite, bytes: result, rounded } = await prepareSticker(bytes);
        const { width, height } = sprite;
        canvas.width = width;
        canvas.height = height;
        context.drawImage(sprite.image, 0, 0);
        sprite.image.close();
        return [
          result === bytes,
          !!rounded,
          sprite.mime,
          sprite.crop,
          context.getImageData(3, 3, 1, 1).data[3],
          context.getImageData(width / 2, height / 2, 1, 1).data[3],
        ];
      };
      window.sent = [];
      window.handoffs = [];
      window.yunzai = { composePet: async (value) => window.handoffs.push(value) };
      window.openDraft = (incoming) => {
        window.studio?.dispose();
        window.studio = mountStudio(
          document.querySelector('main'),
          { adopted: true, settings: { name: '云崽' }, companion: { id: 'cloud', design: preset('cloud') } },
          {
            esc: (s) => s,
            act: async (command) => window.sent.push(command),
            toast: (message) => {
              throw Error(message);
            },
          },
          () => {},
          incoming,
        );
      };
      window.paste = (kind, selector) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', '粘贴文本');
        if (kind)
          clipboardData.items.add(
            new File([window.files[kind]], '小鱼.' + kind, {
              type: kind === 'jpg' ? 'image/jpeg' : 'image/png',
            }),
          );
        const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
        (selector ? document.querySelector(selector) : document.body).dispatchEvent(event);
        return event.defaultPrevented;
      };
      window.openDraft();
    });
    for (const name of ['jpg', 'png', 'webp'])
      assert.deepEqual(await page.evaluate((k) => window.checkImage(window.files[k]), name), [
        false,
        true,
        'image/png',
        [2, 2, 100, 60],
        0,
        255,
      ]);
    const clear = await page.evaluate(() => window.checkImage(window.files.transparent));
    assert.deepEqual(clear, [true, false, 'image/png', [10, 10, 80, 40], 0, 255]);
    const large = await page.evaluate(() => window.checkImage(window.files.oversized));
    assert.equal(large[1], false);
    assert.ok(large[3][2] <= 1024);
    await assert.rejects(
      page.evaluate(() => window.checkImage(window.files.brokenAtlas)),
      /透明背景/,
    );
    const name = page.locator('#yz-name');
    const save = page.locator('[data-save]');
    const pick = async (n) => page.locator('[data-mode=' + n + ']').click();
    const pasted = async (input, selector) =>
      page.evaluate(([file, target]) => window.paste(file, target), [input, selector]);
    assert.equal(await pasted(null, '#yz-name'), false);
    for (const mode of ['pick', 'create', 'import']) {
      await pick(mode);
      assert.equal(await pasted('jpg', mode === 'create' ? '#yz-description' : null), true);
      await page.getByText(/未使用 AI 抠图/).waitFor();
      assert.equal(await save.isEnabled(), true);
      assert.equal(await name.inputValue(), '小鱼');
    }
    assert.equal(await page.evaluate(() => window.sent.length), 0);
    await page.locator('[data-cancel]').click();
    assert.equal(await pasted('png'), false);
    await page.evaluate(() =>
      window.openDraft({ name: '星鱼', bytes: window.files.jpg, fileName: '鱼.jpg' }),
    );
    await page.getByText(/未使用 AI 抠图/).waitFor();
    assert.equal(await name.inputValue(), '星鱼');
    assert.equal(await page.evaluate(() => window.sent.length), 0);
    await save.click();
    assert.deepEqual(
      await page.evaluate(() => [
        window.sent.length,
        window.sent[0].action.name,
        ...window.sent[0].imageBytes.slice(0, 4),
      ]),
      [1, '星鱼', 137, 80, 78, 71],
    );
    await page.evaluate(async () => {
      const { preset } = await import('./species.js');
      window.openDraft({ name: '星龙', design: { ...preset('anime-dragon'), mark: 'star' } });
    });
    assert.equal(await name.inputValue(), '星龙');
    assert.equal(await page.locator('[data-species=dragon]').getAttribute('aria-pressed'), 'true');
    const prompt = '  保留我小狗左耳上的白斑  ';
    await page.locator('#yz-description').fill(prompt);
    assert.equal(await pasted('png', '#yz-description'), true);
    await page.getByText(/未使用 AI 抠图/).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await name.inputValue(), '星龙');
    assert.equal(await page.locator('#yz-description').inputValue(), prompt);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'yz-description');
    await page.locator('[data-compose-pet]').click();
    assert.deepEqual(await page.evaluate(() => window.handoffs), [prompt]);
    assert.equal(await page.evaluate(() => window.sent.length), 1);
    await save.click();
    assert.deepEqual(
      await page.evaluate(() => {
        const c = window.sent[1].action;
        return [c.type, c.name, c.design.species, c.design.mark, c.design.style];
      }),
      ['create', '星龙', 'dragon', 'star', 'anime'],
    );
    await page.evaluate(() => {
      window.openDraft({ bytes: window.files.jpg });
      window.studio.dispose();
    });
    assert.equal(await pasted('png'), false);
    assert.deepEqual(errors, []);
  },
);
