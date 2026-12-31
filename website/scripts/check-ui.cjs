// 在本地静态服务上检查布局、无脚本回退和页面交互。可用 NODE_PATH 指定 Playwright。
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const release = require('../release.json');
const host = process.env.SITE_URL || 'http://127.0.0.1:47419';
const output = path.resolve(__dirname, '../_archive/checks');
const paths = ['/', '/features.html', '/why.html', '/roadmap.html', '/changelog.html', '/download.html', '/404.html',
  '/en/', '/en/features.html', '/en/why.html', '/en/roadmap.html', '/en/download.html'];

async function check() {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', args: ['--disable-gpu'] });
  try {
    fs.mkdirSync(output, {recursive: true});
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', response => {
      if (response.status() >= 400) errors.push(response.status() + ' ' + response.url());
    });
    // 只在页面上下文记录写入内容，保留用户剪贴板。
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {value:{
        writeText: async text => { window.lastCopied = text; }
      }});
    });
    for (const route of paths) {
      await page.goto(host + route);
      await page.evaluate(() => document.fonts.ready);
      const preview = page.locator('img[src="/diagram-1.3.png"]');
      if (await preview.count()) {
        assert(await preview.isVisible(), route + ' diagram is hidden');
        assert(await preview.evaluate(async img => {
          await img.decode();
          return img.alt.trim() && img.width > 0 && img.naturalWidth === 681 &&
            img.naturalHeight === 218 && img.closest('a')?.href === img.src;
        }), route + ' diagram failed to load or has no description or full-size link');
      }
      for (const width of [320, 390, 768, 841, 1024, 1440]) {
        await page.setViewportSize({width, height: 900});
        const layout = await page.evaluate(() => {
          const root = document.documentElement;
          return { overflow: root.scrollWidth - root.clientWidth,
            navHeight: document.querySelector('header').offsetHeight,
            clipped: [...document.querySelectorAll('.actions .button')].filter(el =>
              el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1).map(el => el.textContent.trim()),
            current: document.querySelectorAll('[aria-current=page]').length };
        });
        assert.equal(layout.overflow, 0, route + ' overflow ' + width);
        assert(layout.navHeight < 90, route + ' wrapped header ' + width);
        assert.deepEqual(layout.clipped, [], route + ' button overflow ' + width);
        assert.equal(layout.current, route === '/404.html' ? 0 : 1);
        if ([390,1440].includes(width)) {
          const name = (route.startsWith('/en/') ? 'en-' : '') +
            (route.endsWith('/') ? 'home' : path.basename(route, '.html'));
          const height = await page.evaluate(() => document.documentElement.scrollHeight);
          await page.setViewportSize({width, height});
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          await page.screenshot({path:path.join(output, name+'-'+width+'.png')});
        }
      }
    }
    await page.goto(host + '/features.html');
    await page.locator('nav a[hreflang="en"]').click();
    await page.waitForURL(host + '/en/features.html');
    await page.locator('nav a[hreflang="zh-CN"]').click();
    await page.waitForURL(host + '/features.html');
    await page.goto(host + '/en/');
    const copy = page.locator('[data-copy="read"]');
    await copy.click();
    assert.equal(await page.evaluate(() => window.lastCopied), await page.locator('#read').textContent());
    assert.match(await copy.textContent(), /Copied/);
    await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw Error('denied'); }; });
    await copy.click();
    assert.match(await copy.textContent(), /manually/);
    assert.equal(await page.evaluate(() => getSelection().toString()), await page.locator('#read').textContent());
    await page.goto(host + '/');
    await page.getByRole('tab', { name:'代码变更' }).press('ArrowRight');
    assert(await page.locator('#tests').isVisible());
    assert.equal(await page.locator('#changes').isVisible(), false);
    await page.getByRole('tab', { name:'代码变更' }).click();
    assert(await page.locator('#changes').isVisible());
    const fixTask = page.getByRole('tab', {name:'修复免邮计算'});
    await fixTask.press('ArrowUp');
    assert(await page.locator('#explore').isVisible());
    assert.equal(await page.locator('#patch').isVisible(), false);
    await page.getByRole('tab', {name:'梳理结算流程'}).press('End');
    assert(await page.locator('#coverage').isVisible());
    await fixTask.click();
    assert(await page.locator('#changes').isVisible());
    await page.getByRole('tab', {name:'测试结果'}).click();
    assert.match(await page.locator('#tests').textContent(), /3 passed · 0 failed/);
    for (const id of ['read','fix','verify']) {
      await page.locator('[data-copy="'+id+'"]').click();
      assert.equal(await page.evaluate(() => window.lastCopied), await page.locator('#'+id).textContent());
    }
    await page.locator('.topbar .small').click();
    await page.waitForURL(host + '/download.html');
    if (release.version) {
        const [direct, windows] = await page.locator('.artifact .primary').evaluateAll(links => links.map(a=>a.href));
        const base = 'ZMZAI-Code-'+release.version+'-Windows-x64';
        const setup = Boolean(release.win_setup_size);
        assert(windows.endsWith('/'+base+(setup ? '-Setup.exe' : '.zip')));
        for (const [id, file] of [['win-command', base+'.zip'], ...(setup ? [['win-setup-command', base+'-Setup.exe']] : [])]) {
          await page.locator('[data-copy="'+id+'"]').click();
          assert.equal(await page.evaluate(() => window.lastCopied), 'Get-FileHash -Algorithm SHA256 "~/Downloads/'+file+'"');
        }
        await page.locator('[data-copy="command"]').click();
        const verify = await page.evaluate(() => window.lastCopied);
        assert.equal(verify, 'shasum -a 256 ~/Downloads/' + direct.split('/').at(-1));
        await page.setViewportSize({width:320,height:800});
        await page.locator('.artifact summary').click();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
        await page.goto(host + '/#download');
        await page.locator('.artifact summary').click();
        await page.locator('[data-copy="checksum"]').click();
        assert.equal(await page.evaluate(() => window.lastCopied), release.sha256);
        await page.locator('[data-copy="win-checksum"]').click();
        assert.equal(await page.evaluate(() => window.lastCopied), release.win_sha256);
        if (setup) {
          await page.locator('[data-copy="win-setup-checksum"]').click();
          assert.equal(await page.evaluate(() => window.lastCopied), release.win_setup_sha256);
          assert(await page.locator('.artifact a[href$=".zip"][href*="Windows-x64"]').isVisible());
        }
        assert.equal(windows, await page.locator('.hero .compat').getAttribute('href'));
        assert.equal(windows, await page.locator('.artifact .primary').last().getAttribute('href'));
        assert.equal(direct, await page.locator('.artifact .primary').first().getAttribute('href'));
        assert.equal(await page.locator('.artifact .primary').first().getAttribute('href'),
          await page.locator('.hero .primary').getAttribute('href'));
    } else {
      assert.equal(await page.locator('h1').textContent(), '即将上线');
      await page.goto(host + '/#download');
      assert(await page.locator('.hero button.primary').isDisabled());
      assert.equal(await page.locator('a[href*="/releases/"]').count(), 0);
    }
    await page.setViewportSize({width:390,height:844});
    await page.locator('.menu').click();
    assert(await page.locator('nav').isVisible());
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('nav').isVisible(),false);
    await page.locator('.menu').click();
    await page.locator('nav').getByText('常见问题').click();
    await page.waitForURL(host + '/roadmap.html');
    await page.locator('summary').first().click();
    assert(await page.locator('details p').first().isVisible());
    const phone = await browser.newPage({hasTouch:true, isMobile:true, viewport:{width:390,height:844}});
    await phone.goto(host + '/');
    for (const id of ['explore','coverage','patch','tests','changes']) {
      await phone.locator('[aria-controls="' + id + '"]').tap();
      assert(await phone.locator('#' + id).isVisible());
    }
    await phone.close();
    const plain = await browser.newPage({ javaScriptEnabled:false, viewport:{width:390,height:844} });
    await plain.goto(host + '/');
    for (const item of ['nav','#explore','#coverage','#changes','#tests','.hero .primary']) {
      assert(await plain.locator(item).isVisible(), item+' unavailable without scripts');
    }
    assert.deepEqual(errors, []);
    console.log('通过 %d 页 × 6 种宽度、语言切换、移动菜单、任务切换、复制、下载锚点、FAQ 和无脚本回退', paths.length);
  } finally {
    await browser.close();
  }
}
check().catch(error => {console.error(error); process.exitCode=1;});
