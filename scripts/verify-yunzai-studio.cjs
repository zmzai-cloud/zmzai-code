// Offline Chrome smoke. The only mock is the Electron boundary. The actual
// engine, per-account store, image reader, and packaged UI modules are used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const ui = path.resolve(__dirname, '../electron/yunzai/ui');
const output = process.env.YUNZAI_SCREENSHOTS;
const owner = 'a'.repeat(64);

// Original local fixture, intentionally off-center for crop testing.
// All atlas cells have a transparent margin and a distinguishable frame.
async function picture(page, atlas = false) {
  const base64 = await page.evaluate((atlas) => {
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    c.width = atlas ? 1536 : 260;
    c.height = atlas ? 2288 : 236;
    for (let i = 0; i < (atlas ? 88 : 1); i++) {
      const row = Math.floor(i / 8),
        col = i % 8;
      if (col >= [6, 8, 8, 4, 5, 8, 6, 6, 6, 8, 8][row]) continue;
      ctx.save();
      ctx.translate(col * 192 + 96, row * 208 + 104 + Math.sin(col) * 4);
      ctx.rotate(Math.sin(i) * 0.2);
      ctx.fillStyle = atlas ? 'hsl(' + (210 + 14 * row) + ' 85% 82%)' : '#ffda78';
      ctx.strokeStyle = '#293761';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 10;
      ctx.beginPath();
      for (let j = 0; j < 10; j++) {
        const rad = j % 2 ? 51 : 87,
          a = (j * Math.PI) / 5;
        ctx.lineTo(Math.sin(a) * rad, -Math.cos(a) * rad);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.fill();
      for (const x of [-21, 21]) {
        ctx.fillStyle = '#293761';
        ctx.beginPath();
        ctx.ellipse(x, -4, 5, 8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fa9284';
        ctx.beginPath();
        ctx.ellipse(x * 1.5, 10, 8, 4, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 7, 8, 0, Math.PI);
      ctx.stroke();
      ctx.restore();
    }
    return c.toDataURL(atlas ? 'image/webp' : 'image/png').split(',')[1];
  }, atlas);
  return {
    name: atlas ? 'spritesheet.webp' : '小星星.png',
    mimeType: atlas ? 'image/webp' : 'image/png',
    buffer: Buffer.from(base64, 'base64'),
  };
}

// The pointed hat used to leave the canvas at the peak of a celebration.
// Sample the drawing in logical pixels, independent of monitor scaling.
async function checkCharacterBounds(page) {
  const samples = await page.evaluate(async () => {
    const { drawChibi } = await import('./chibi.js');
    const { drawOriginal } = await import('./originals.js');
    const { CATALOG, SPECIES, preset } = await import('./species.js');
    const canvas = new OffscreenCanvas(320, 260);
    const c = canvas.getContext('2d', { willReadFrequently: true });
    const poses = ['idle', 'work', 'sleep', 'ask', 'fix', 'done', 'review', 'closed'];
    const times = [0.48, 1.63, 2.62, 4.84];
    const outfits = ['cap', 'ocean', 'scarf', 'forest', 'cafe', ''];
    function checkFrame(label) {
      const pixels = new Uint32Array(c.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
      let painted = 0;
      for (let i = 0; i < pixels.length; i++) {
        if (!pixels[i]) continue;
        if (i < 320 || i >= pixels.length - 320 || i % 320 === 0 || i % 320 === 319)
          throw Error(label + ' 触边');
        painted++;
      }
      if (painted < 1200) throw Error(label + ' 画面为空');
      return pixels;
    }
    const count = { chibi: 0, studio: 0 };
    for (const { id } of SPECIES.filter((s) => s.chibi)) {
      const design = preset(id);
      for (let form = 0; form < 14; form++) {
        const stage = form === 0 ? 0 : form >= 4 ? 2 : 1;
        for (const pose of poses) {
          for (const time of times) {
            c.clearRect(0, 0, canvas.width, canvas.height);
            c.save();
            if (form === 3 || form >= 5) c.translate(0, Math.sin(time * 2.5) * 3);
            drawChibi(c, stage, pose, time, {
              design,
              look: form,
              wings: form === 3,
              outfit: outfits[form % outfits.length],
            });
            c.restore();
            checkFrame(`${id} (形态 ${form}, ${pose}, ${time}s)`);
            count.chibi++;
          }
        }
      }
    }
    for (const { id } of CATALOG.filter((s) => s.original)) {
      for (const time of times) {
        let idle;
        for (const status of ['idle', 'working', 'waiting', 'review', 'failed', 'passed', 'sleep']) {
          c.clearRect(0, 0, canvas.width, canvas.height);
          c.save();
          drawOriginal(c, id, { status, time, still: false, progress: 0, stage: 2 });
          c.restore();
          const pixels = checkFrame(`${id} (${status}, ${time}s)`);
          if (status === 'idle') idle = pixels;
          if (status === 'working' && pixels.every((v, i) => v === idle[i]))
            throw Error(`${id} 工作和待机画面相同 (${time}s)`);
          count.studio++;
        }
      }
    }
    return count;
  });
  assert.ok(samples.chibi >= 4 * 14 * 8 * 4);
  assert.equal(samples.studio, 9 * 7 * 4);
  console.log('PASS 日漫和原创伙伴形态、表情和动作边界抽样', samples);
}

async function inspect(browser, width, height, scheme, dpr, atlas, initial = 'pick') {
  const { createEngine, createProfile } = await import('../electron/yunzai/engine.mjs');
  const { openStore } = await import('../electron/yunzai/store.mjs');
  const { createSprites } = await import('../electron/yunzai/sprites.mjs');
  const { spriteIds } = await import('../electron/yunzai/library.mjs');
  const { CATALOG, SPECIES } = await import('../electron/yunzai/ui/species.js');
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'yunzai-studio-'));
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: scheme,
    deviceScaleFactor: dpr,
    reducedMotion: 'reduce',
  });
  const store = openStore(dir, owner, createProfile);
  const sprites = createSprites(dir, owner);
  const engine = createEngine(store, { hasSprite: sprites.has });
  const state = () => engine.snapshot('settings');
  const errors = [];
  let count = 0;
  const prefix = scheme + '-' + width + '-' + dpr + 'x-';
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const file = path.join(ui, path.basename(url.pathname));
    if (url.origin === 'http://ui.local' && fs.existsSync(file) && fs.statSync(file).isFile()) {
      if (file.endsWith('.png')) return route.fulfill({ path: file, contentType: 'image/png' });
      return route.fulfill({ path: file });
    }
    errors.push('意外请求 ' + url.href);
    return route.abort();
  });
  async function open(view) {
    const p = await context.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.setDefaultTimeout(5000);
    if (view === 'pet') await p.setViewportSize({ width: 190, height: 232 });
    await p.exposeFunction('readImage', (id) => {
      assert.ok(spriteIds(store.read()).includes(id));
      return Array.from(sprites.read(id));
    });
    await p.exposeFunction('request', (a) => {
      if (a) {
        assert.equal(view, 'settings');
        if (a.imageBytes) {
          const data = a.type === 'adopt' ? a : a.action;
          data.design = { sprite: sprites.save(Uint8Array.from(a.imageBytes)) };
          delete a.imageBytes;
        }
        engine.act(a);
        sprites.prune(spriteIds(store.read()));
      }
      return engine.snapshot(view);
    });
    await p.addInitScript(() => {
      window.yunzai = {
        get: () => window.request(),
        act: (a) => window.request(a.imageBytes ? { ...a, imageBytes: Array.from(a.imageBytes) } : a),
        sprite: async (id) => Uint8Array.from(await window.readImage(id)),
        onChange: (fn) => (window.refresh = fn),
        pointer() {},
        hold() {},
        drag() {},
      };
    });
    await p.goto('http://ui.local/index.html?view=' + view);
    await p
      .locator(view === 'pet' ? 'canvas' : '#yz-name')
      .first()
      .waitFor();
    return p;
  }
  const refresh = (page, view) => page.evaluate((s) => window.refresh(s), engine.snapshot(view));
  async function shot(p, name) {
    await p.mouse.move(1, 1);
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    const defects = await p.evaluate((name) => {
      const bad = [];
      const art = document.querySelector('.ys-art-grid');
      if (art || name === 'adopt' || name === 'adopt-en') {
        const panel = document.querySelector('.ys-gallery').getBoundingClientRect();
        const footer = document.querySelector('.ys-footer').getBoundingClientRect();
        const grid = art || document.querySelector('.ys-studio-grid');
        const cards = [...grid.querySelectorAll('[data-partner]')];
        const visible = cards.filter((card) => {
          const rect = card.getBoundingClientRect();
          return (
            rect.top >= Math.max(0, panel.top) - 1 &&
            rect.bottom <= Math.min(innerHeight, panel.bottom, footer.top) + 1
          );
        });
        const minimum = art ? 4 : innerWidth >= 820 ? 6 : 3;
        if (visible.length < minimum) bad.push(['首屏伙伴被遮挡', visible.length, minimum]);
      }
      for (const b of document.querySelectorAll(
        'body,main,button,input:not([type=file]),select,[role=tab]',
      )) {
        const rect = b.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const label = b.textContent.trim().slice(0, 28);
        if (rect.left < -1 || rect.right > innerWidth + 1) bad.push([label, rect.left, rect.right]);
        if (b.matches('body,main') && b.scrollWidth > b.clientWidth + 1)
          bad.push([b.tagName, '水平滚动', b.scrollWidth, b.clientWidth]);
        if (b.matches('button,[role=tab]') && (rect.width < 24 || rect.height < 24))
          bad.push([label, '点击范围', rect.width, rect.height]);
        if (b.matches('button') && b.scrollWidth > b.clientWidth + 2)
          bad.push([label, '内容溢出', b.scrollWidth, b.clientWidth]);
        if (b.matches('.ys-studio-grid button') && b.scrollHeight > b.clientHeight + 2)
          bad.push([label, '角色介绍被裁切', b.scrollHeight, b.clientHeight]);
      }
      return bad;
    }, name);
    if (output) await p.screenshot({ path: path.join(output, prefix + name + '.png'), omitBackground: true });
    assert.deepEqual(defects, [], prefix + name);
    assert.deepEqual(errors, [], prefix + name);
    count++;
  }
  try {
    const page = await open('settings');
    const get = (selector) => page.locator(selector).first();
    const mode = (id) => get('[data-mode="' + id + '"]').click();
    const series = async (id) => {
      const button = get('[data-series="' + id + '"]');
      if (['classic', 'anime'].includes(id) && (await button.isHidden()))
        await get('[data-more-series]').click();
      await button.click();
    };
    const style = (id) => get('[data-style="' + id + '"]').click();
    const partner = (id) => get('[data-partner="' + id + '"]');
    const preview = () => get('.ys-stage canvas').evaluate((c) => c.toDataURL());
    const checkPoses = async (prefix) => {
      const poses = new Set();
      for (const pose of ['working', 'waiting', 'sleep', 'idle']) {
        await get('[data-pose="' + pose + '"]').click();
        poses.add(await preview());
        await shot(page, prefix + pose);
      }
      assert.equal(poses.size, 4, '动作预览应当有可见区别');
    };
    const choices = () =>
      page.locator('[data-partner]:visible').evaluateAll((all) => all.map((b) => b.dataset.partner));
    const studio = () => get('[data-cmd=partners]').click();
    const save = async () => {
      await get('[data-save]').click();
      await get('[data-cmd=partners]').waitFor();
    };
    const name = get('#yz-name');
    const picker = get('input[type=file]');
    const loadImage = async () => {
      await picker.setInputFiles(await picture(page, atlas));
      await page.waitForFunction(() => document.querySelector('[data-save]')?.disabled === false);
      assert.match(await get('[data-feedback]').innerText(), atlas ? /已识别动作图/ : /已识别透明图片/);
    };
    // A PNG decode is asynchronous even with reduced motion enabled. Wait for
    // the main portrait and the entire set of thumbnails before inspecting it.
    const waitForArt = (p, selector) =>
      p.waitForFunction((selector) => {
        const canvases = [...document.querySelectorAll(selector)];
        if (!canvases.length) return false;
        return canvases.every((c) => {
          const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let visible = 0;
          for (let i = 3; i < data.length; i += 4) if (data[i] > 88) visible++;
          return visible > c.width * c.height * 0.05;
        });
      }, selector);
    const originals = CATALOG.filter((s) => s.series === 'studio');
    const nimbus = originals.find((s) => s.id === 'studio-nimbus');
    assert.equal(originals.length, 9);
    assert.equal(await get('[data-series=studio]').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(
      await page.locator('button[data-series]:visible').evaluateAll((all) => all.map((b) => b.dataset.series)),
      ['studio', 'pixel', 'wind', 'ink'],
    );
    assert.ok(await get('[data-more-series]').isVisible());
    assert.deepEqual((await choices()).sort(), originals.map((s) => s.id).sort());
    assert.equal(await partner(nimbus.id).getAttribute('aria-pressed'), 'true');
    assert.equal(await name.inputValue(), 'Nimbus');
    assert.ok(await get('[data-edit]').isHidden());
    assert.ok(await get('[data-remove]').isHidden());
    const section = get('.yz-studio');
    assert.equal(await section.getAttribute('lang'), 'zh-CN');
    const captions = () => page.locator('.ys-studio-grid [data-partner] small').allTextContents();
    assert.deepEqual(await captions(), originals.map((s) => s.line));
    await waitForArt(page, '.ys-stage canvas, [data-partner] canvas');
    await shot(page, 'adopt');
    await get('[data-language]').click();
    assert.equal(await section.getAttribute('lang'), 'en');
    assert.deepEqual(await captions(), originals.map((s) => s.en));
    await waitForArt(page, '.ys-stage canvas, [data-partner] canvas');
    await shot(page, 'adopt-en');
    await name.fill('耳机 Cloud');
    await get('[data-language]').click();
    assert.equal(await section.getAttribute('lang'), 'zh-CN');
    assert.equal(await name.inputValue(), '耳机 Cloud');
    assert.equal(await partner(nimbus.id).getAttribute('aria-pressed'), 'true');
    const classic = SPECIES.filter((s) => !s.chibi && !s.id.startsWith('anime-')).map((s) => s.id);
    const chibi = SPECIES.filter((s) => s.chibi).map((s) => s.id);
    assert.ok(classic.length >= 12);
    for (const id of ['sakura', 'luna', 'ren', 'sora']) assert.ok(chibi.includes(id), id);
    if (width === 820) await checkCharacterBounds(page);
    const drawings = new Map();
    const shapes = new Map();
    const duplicates = [];
    async function inspectDrawing(id) {
      const data = await preview();
      if (drawings.has(data)) duplicates.push(prefix + id + ' 与 ' + drawings.get(data));
      else drawings.set(data, id);
      // A recolored cloud can have different pixels while remaining a cat.
      // Distinguish the new characters by a small, color-free silhouette.
      if (id.startsWith('studio-') || chibi.includes(id) || id === 'anime-cloud') {
        const shape = await get('.ys-stage canvas').evaluate((c) => {
          const g = new OffscreenCanvas(48, 39).getContext('2d');
          g.drawImage(c, 0, 0, 48, 39);
          const rgba = g.getImageData(0, 0, 48, 39).data;
          let mask = '';
          for (let i = 3; i < rgba.length; i += 4) mask += rgba[i] > 128 ? '#' : '.';
          return mask;
        });
        assert.match(shape, /#{4}/, '空白预览 ' + id);
        if (shapes.has(shape)) duplicates.push(prefix + id + ' 与 ' + shapes.get(shape) + ' 轮廓相同');
        else shapes.set(shape, id);
      }
    }
    for (const { id, name: label } of originals) {
      await partner(id).click();
      assert.equal(await name.inputValue(), label);
      assert.equal(await partner(id).getAttribute('aria-pressed'), 'true');
      await inspectDrawing(id);
    }
    await shot(page, 'preview-studio');
    for (const group of ['pixel', 'wind', 'ink']) {
      await series(group);
      const entries = CATALOG.filter((s) => s.series === group);
      assert.equal(entries.length, 4);
      assert.deepEqual((await choices()).sort(), entries.map((s) => s.id).sort());
      await waitForArt(page, '.ys-stage canvas, [data-partner] canvas');
      assert.ok(await get('[data-edit]').isHidden());
      assert.ok(await get('[data-remove]').isHidden());
      for (const { id } of entries) {
        await partner(id).click();
        await waitForArt(page, '.ys-stage canvas');
        await inspectDrawing(id);
      }
      await shot(page, 'preview-' + group);
    }
    await series('classic');
    assert.ok(await get('[data-series=anime]').isVisible(), '选择经典后保留展开的日漫入口');
    assert.deepEqual((await choices()).sort(), [...classic].sort());
    for (const id of classic) {
      await partner(id).click();
      await inspectDrawing(id);
    }
    await series('anime');
    const anime = await choices();
    assert.deepEqual(anime.slice(0, chibi.length).sort(), [...chibi].sort());
    assert.deepEqual(anime.slice(chibi.length).sort(), classic.map((id) => 'anime-' + id).sort());
    for (const id of anime) {
      await partner(id).click();
      assert.equal(await partner(id).getAttribute('aria-pressed'), 'true');
      await inspectDrawing(id);
      if (chibi.includes(id) || id === 'anime-fox') await shot(page, 'preview-' + id);
    }
    await series('classic');
    await partner('cloud').click();
    assert.equal(state().adopted, false);
    if (initial !== 'pick') {
      await mode(initial);
      if (initial === 'import') await loadImage();
      else {
        await get('#yz-description').fill('薄荷绿的小龙，额头有星星');
        await page.keyboard.press('Enter');
      }
      await refresh(page, 'settings');
      await save();
      const adopted = state().companion;
      assert.equal(state().creations[0].id, adopted.id);
      if (initial === 'import') assert.ok(sprites.has(adopted.design.sprite));
      else assert.equal(adopted.design.species, 'dragon');
      await studio();
      page.once('dialog', (d) => d.accept());
      await get('[data-remove]').click();
      await partner(adopted.id).waitFor({ state: 'detached' });
      assert.equal(state().companion.id, 'cloud');
      assert.equal(state().creations.length, 0);
    }
    const shiba = partner('shiba');
    await shiba.focus();
    await page.keyboard.press('Enter');
    await name.fill('松饼');
    await refresh(page, 'settings');
    assert.equal(await name.inputValue(), '松饼');
    if (initial === 'pick') await get('[data-cmd=adopt]').waitFor();
    await save();
    assert.equal(state().companion.id, 'shiba');
    assert.equal(state().companion.name, '松饼');
    assert.match(await get('[data-cmd=partners]').evaluate((b) => b.parentNode.textContent), /内置 49 款/);
    await shot(page, 'settings');
    const pet = await open('pet');
    const pixels = () => pet.locator('canvas').evaluate((c) => c.toDataURL());
    const original = await pixels();
    await studio();
    await mode('pick');
    if (initial === 'import') await get('[data-edit]').click();
    else await mode('create');
    await page.keyboard.press('Escape');
    assert.equal(await get('[data-mode=pick]').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Escape');
    assert.ok(await get('[data-cmd=partners]').evaluate((b) => document.activeElement === b));
    await studio();
    if (atlas) await series('anime');
    await partner(atlas ? 'sakura' : 'dragon').click();
    await checkPoses('pose-');
    assert.equal(state().companion.id, 'shiba', '预览不修改当前角色');
    await get('[data-cancel]').click();
    assert.equal(state().companion.id, 'shiba');
    await studio();
    const animeId = atlas ? 'sakura' : 'anime-fox';
    await series('anime');
    await partner(animeId).click();
    await save();
    assert.equal(state().companion.id, animeId);
    assert.equal(state().companion.design.species, atlas ? 'sakura' : 'fox');
    assert.equal(state().companion.design.style, 'anime');
    await refresh(pet, 'pet');
    const animePixels = await pixels();
    assert.notEqual(animePixels, original, '日漫伙伴同步到桌面');
    await shot(pet, 'anime-pet');
    await studio();
    assert.equal(await partner(animeId).getAttribute('aria-pressed'), 'true');
    await series('studio');
    await partner(nimbus.id).click();
    await checkPoses('studio-pose-');
    assert.equal(state().companion.id, animeId);
    assert.equal(await pixels(), animePixels, '预览不改变桌面');
    await save();
    assert.deepEqual(state().companion.design, { original: nimbus.id });
    assert.equal(state().creations.length, 0);
    await refresh(pet, 'pet');
    await waitForArt(pet, 'canvas.yz-pet');
    const nimbusPixels = await pixels();
    assert.notEqual(nimbusPixels, animePixels, '原创伙伴同步到桌面');
    await shot(pet, 'studio-pet');
    await studio();
    assert.equal(await partner(nimbus.id).getAttribute('aria-pressed'), 'true');
    await partner('studio-flick').click();
    await save();
    await refresh(pet, 'pet');
    const flickPixels = await pixels();
    assert.notEqual(flickPixels, nimbusPixels, '减少动态效果时同系列切换也应重绘桌宠');
    await studio();
    await series('pixel');
    await partner('pixel-garden').click();
    await series('wind');
    assert.equal(await partner('wind-garden').getAttribute('aria-pressed'), 'true');
    await waitForArt(page, '.ys-stage canvas');
    const idle = await preview();
    await get('[data-pose=working]').click();
    assert.notEqual(await preview(), idle, '原画的工作状态须显示徽章');
    await save();
    assert.deepEqual(state().companion.design, { art: 'wind-garden' });
    assert.equal(state().creations.length, 0);
    await refresh(pet, 'pet');
    await waitForArt(pet, 'canvas.yz-pet');
    assert.notEqual(await pixels(), flickPixels, '原画同步到桌面');
    await shot(pet, 'wind-pet');
    await studio();
    assert.equal(await get('[data-series=wind]').getAttribute('aria-pressed'), 'true');
    assert.equal(await partner('wind-garden').getAttribute('aria-pressed'), 'true');
    await mode('create');
    assert.equal(await page.locator('[data-style]').count(), 2, '本地搭配只用可编辑的系列');
    await mode('pick');
    await series('anime');
    await partner(animeId).click();
    await mode('create');
    await style('classic');
    await get('[data-species="panda"]').click();
    await get('[data-palette]').click();
    await get('[data-mark=heart]').click();
    const description = get('#yz-description');
    await description.fill('薄荷绿的长耳兔，额头有月亮');
    await get('[data-compose]').click();
    if (atlas) await style('anime');
    await name.fill('月饼');
    await refresh(page, 'settings');
    assert.equal(await name.inputValue(), '月饼');
    assert.equal(await description.inputValue(), '薄荷绿的长耳兔，额头有月亮');
    await shot(page, 'create');
    await save();
    const created = state().companion;
    assert.equal(created.name, '月饼');
    assert.equal(created.design.species, 'bunny');
    assert.equal(created.design.mark, 'moon');
    assert.equal(created.design.body, '#a5e5ca');
    assert.equal(created.design.style ?? 'classic', atlas ? 'anime' : 'classic');
    await refresh(pet, 'pet');
    assert.notEqual(await pixels(), animePixels, '自创伙伴同步到桌面');
    await shot(pet, 'custom-pet');
    await studio();
    await mode('import');
    await picker.setInputFiles({ name: '损坏.png', mimeType: 'image/png', buffer: Buffer.from('bad') });
    await page
      .getByText(/请使用完整|图片无法|图片无效/)
      .first()
      .waitFor();
    assert.equal(state().creations.length, 1);
    assert.equal(await get('[data-save]').isEnabled(), false);
    await loadImage();
    await name.fill(atlas ? '星星队长' : '小星星');
    await refresh(page, 'settings');
    await shot(page, 'import');
    await save();
    const imported = state().companion;
    assert.ok(sprites.has(imported.design.sprite));
    await refresh(pet, 'pet');
    await pet.waitForFunction((atlas) => {
      const c = document.querySelector('canvas');
      const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      // Check the fixture's dominant fill, not merely a non-empty fallback.
      const [r, g, b] = atlas ? [170, 209, 248] : [255, 218, 120];
      let n = 0;
      for (let i = 0; i < pixels.length; i += 4)
        if (
          pixels[i + 3] > 88 &&
          Math.abs(pixels[i] - r) + Math.abs(pixels[i + 1] - g) + Math.abs(pixels[i + 2] - b) < 32
        )
          n++;
      return n > c.width * c.height * 0.035;
    }, atlas);
    await shot(pet, 'imported-pet');
    await page.reload();
    await studio();
    await mode('pick');
    await partner(created.id).click();
    await shot(page, 'collection');
    await save();
    assert.deepEqual(state().companion, created);
    await studio();
    await mode('pick');
    await partner(created.id).click();
    await get('[data-edit]').click();
    await name.fill('这是一个非常长的名字abcdefgh');
    await get('[data-mark=leaf]').click();
    await refresh(page, 'settings');
    await shot(page, 'edit');
    await save();
    assert.equal(state().companion.id, created.id);
    assert.equal(state().companion.design.mark, 'leaf');
    assert.equal(state().companion.design.style, created.design.style);
    assert.equal(state().creations.length, 2);
    await studio();
    await mode('pick');
    await partner(imported.id).click();
    await shot(page, 'before-remove');
    page.once('dialog', (d) => d.dismiss());
    await get('[data-remove]').click();
    assert.equal(state().creations.length, 2);
    page.once('dialog', (d) => d.accept());
    await get('[data-remove]').click();
    await page.waitForFunction(async () => (await window.yunzai.get()).creations.length === 1);
    assert.equal(sprites.has(imported.design.sprite), false);
    assert.equal(state().growth.xp, 0);
    assert.deepEqual(errors, []);
    console.log('交互通过', prefix, count, atlas ? 'WebP 精灵图' : '透明 PNG');
    return { count, duplicates };
  } finally {
    await context.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

(async () => {
  if (output) fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const runs = [
      [820, 666, 'light', 1, true],
      [610, 620, 'dark', 2, false, 'create'],
      [430, 460, 'light', 1.25, false, 'import'],
      [430, 460, 'dark', 2, true, 'import'],
    ];
    let total = 0;
    const duplicates = [];
    for (const args of runs) {
      const run = await inspect(browser, ...args);
      total += run.count;
      duplicates.push(...run.duplicates);
    }
    assert.deepEqual(duplicates, [], '每款伙伴应具备各自的外观');
    console.log('PASS 工作室领养、预览、取消与保存、导入、同步、删除', total);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
