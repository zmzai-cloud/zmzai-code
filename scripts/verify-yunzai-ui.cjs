// Opt-in renderer smoke. Fixtures live in this script only, never in the app.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const out = process.env.YUNZAI_SCREENSHOTS;
const root = path.resolve(__dirname, '../electron/yunzai/ui');
const themes = ['mail', 'workshop', 'aurora', 'library', 'cafe', 'forest', 'ocean', 'snow', 'train'];
const forms = [
  'baby',
  'walk',
  'partner',
  'fly',
  'traveler',
  'crafter1',
  'crafter2',
  'crafter3',
  'painter1',
  'painter2',
  'painter3',
  'pilot1',
  'pilot2',
  'pilot3',
];
async function main() {
  const { createHome, homeView, decorate } = await import('../electron/yunzai/home.mjs');
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({
      reducedMotion: 'reduce',
      deviceScaleFactor: Number(process.env.YUNZAI_DPR || 1),
      colorScheme: process.env.YUNZAI_SCHEME || 'light',
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('requestfailed', (r) => {
      if (r.url().endsWith('.svg')) errors.push('缺少下拉图标 ' + r.url());
    });
    const home = createHome();
    const { createGrowth, growthView, interact, settle } = await import('../electron/yunzai/growth.mjs');
    const ledger = createGrowth();
    const end = Date.now();
    settle(ledger, {
      sessionId: 'test',
      roundId: '1',
      completedAt: end,
      valid: true,
      intervals: [[end - 30 * 60000, end]],
    });
    const growth = growthView(ledger);
    const data = {
      adopted: false,
      enabled: false,
      status: 'idle',
      now: Date.now(),
      growth,
      settings: { name: '云崽', size: 190, bubbles: true, reducedMotion: true, mutedProjects: [] },
      projects: [{ name: '工作间', id: 'sample' }],
      tasks: [],
      assistant: { todos: [], reminders: [], inbox: [], memories: [] },
    };
    const read = () => ({ ...data, home: homeView(home, growth) });
    const events = [];
    await page.exposeFunction('bridge', (a) => {
      if (a) {
        events.push(a);
        if (a.type === 'home') decorate(home, a.action, growth);
        if (a.type === 'growth') {
          const { motion, rewards } = interact(ledger, a.action);
          if (motion) data.effect = { id: events.length, action: motion };
          Object.assign(growth, growthView(ledger));
          return { ...read(), rewards };
        }
        if (a.type === 'adopt') {
          data.adopted = data.enabled = true;
          data.settings.name = a.name;
        }
        if (a.type === 'open') data.tab = a.tab;
        if (a.type === 'settings') Object.assign(data.settings, a.patch);
      }
      return read();
    });
    await page.addInitScript(
      () =>
        (window.yunzai = {
          get: () => bridge(),
          onChange: (fn) => (window.emit = fn),
          act: (a) => bridge(a),
          hold() {},
          drag: (phase) => bridge({ type: 'drag', phase }),
          pointer: (hit) => bridge({ type: 'pointer', hit }),
        })
    );
    await page.route('**/*', (route) => {
      const { hostname, pathname } = new URL(route.request().url());
      const file = path.join(root, path.basename(pathname));
      return hostname === 'ui.local' && fs.existsSync(file) ? route.fulfill({ path: file }) : route.abort();
    });
    page.setDefaultTimeout(3000);
    const goto = async (view, width, height, tab = '') => {
      data.tab = tab;
      await page.setViewportSize({ width, height });
      await page.goto('http://ui.local/index.html?view=' + view);
      await page.waitForFunction(() => document.body.innerText.trim() || document.querySelector('canvas'));
      assert.deepEqual(errors, []);
    };
    const shoot = async (name) => {
      assert.equal(
        await page.evaluate(() => document.querySelector('main').scrollWidth > innerWidth + 1),
        false,
        '水平滚动 ' + name
      );
      const defects = await page.evaluate(() => {
        const bad = [];
        const main = document.querySelector('main');
        const top = main.scrollTop;
        main.scrollTop = main.scrollHeight;
        if (main.scrollTop + main.clientHeight + 1 < main.scrollHeight) bad.push('底部不可达');
        main.scrollTop = top;
        for (const b of document.querySelectorAll('select:not([multiple]),button:not(.yz-footprint),summary')) {
          const box = b.getBoundingClientRect();
          if (!box.width || !box.height) continue;
          const css = getComputedStyle(b);
          if (
            b.tagName === 'SELECT' &&
            (css.appearance !== 'none' ||
              parseFloat(css.paddingRight) < 30 ||
              parseFloat(css.paddingLeft) < 10 ||
              box.height < 34 ||
              !css.backgroundImage.includes('chevron.svg'))
          )
            bad.push([b.outerHTML.slice(0, 100), css.appearance, css.padding, box.height]);
          if (b.closest('.yz-life, .yz-home, #bar') && (box.width < 24 || box.height < 24))
            bad.push(['点击范围', b.outerHTML.slice(0, 90), box.width, box.height]);
        }
        return bad;
      });
      assert.deepEqual(defects, [], name + ' 下拉框、点击范围和滚动');
      if (out) {
        if (name !== 'dragging') await page.mouse.move(1, 1);
        fs.mkdirSync(out, { recursive: true });
        await page.screenshot({ path: path.join(out, name + '.png'), omitBackground: true });
      }
    };
    const push = async () => {
      await page.evaluate((s) => window.emit(s), read());
      await page.waitForTimeout(40);
    };
    const button = (name) => page.getByRole('button', { name, exact: true }).first();
    const cancelDialog = async (control, expected) => {
      const count = events.length;
      let prompt;
      page.once('dialog', async (d) => {
        prompt = d.message();
        await d.dismiss();
      });
      await control.click();
      assert.match(prompt, expected);
      assert.equal(events.length, count, '取消不应提交动作');
    };
    await goto('settings', 610, 620);
    await shoot('invitation');
    await page.locator('#yz-name').fill('小云');
    await button('领养').click();
    await button('放大').click();
    assert.equal(data.settings.name, '小云');
    await page.waitForFunction(
      () =>
        document.querySelector('[aria-pressed=true]')?.textContent.includes('放大') ||
        [...document.querySelectorAll('[aria-pressed=true]')].some((b) => b.textContent === '放大')
    );
    assert.equal(data.settings.size, 270);
    await shoot('settings');
    await page.locator('#yz-name').fill('还没保存的昵称');
    data.settings.quietUntil = Date.now() + 60000;
    await push();
    assert.equal(await page.locator('#yz-name').inputValue(), '还没保存的昵称');
    await page.locator('[data-opt=focus]').click();
    await page.waitForFunction(() => document.activeElement?.dataset.opt === 'focus');
    assert.equal(await page.locator('#yz-name').inputValue(), '还没保存的昵称');
    await page.locator('#yz-focus').focus();
    await page.locator('#yz-focus').selectOption('sample');
    await page.waitForFunction(
      () =>
        document.activeElement.id === 'yz-focus' &&
        document.querySelector('#yz-focus option[selected]')?.value === 'sample'
    );
    await page.locator('summary').click();
    await page.locator('[data-mute=sample]').click();
    await page.waitForFunction(() => document.activeElement?.dataset.mute === 'sample');
    await cancelDialog(page.locator('[data-cmd=restore][data-id=work]'), /恢复前/);
    await shoot('settings-backup');
    data.settings.name = 'CloudCompanionLongName';
    data.projects.push({ id: 'long', name: 'LongLocalProject'.repeat(4) });
    data.settings.focusProject = 'long';
    await page.setViewportSize({ width: 430, height: 460 });
    await push();
    await shoot('settings-long-name');
    const keyChooser = page.locator('#yz-key');
    await keyChooser.focus();
    await keyChooser.selectOption('Control+Alt+Shift+W');
    await page.waitForFunction(() => document.activeElement?.value === 'Control+Alt+Shift+W');
    assert.ok(await keyChooser.evaluate((el) => {
      const css = getComputedStyle(el);
      const canvas = document.createElement('canvas').getContext('2d');
      canvas.font = css.font;
      return canvas.measureText(el.selectedOptions[0].textContent).width <=
        el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) + 1;
    }), '最宽的快捷键组合应完整显示');
    await shoot('settings-shortcut');
    await keyChooser.selectOption('');
    data.enabled = false;
    await push();
    await shoot('settings-disabled');
    data.enabled = true;
    data.projects.pop();
    data.settings.focus = false;
    data.settings.focusProject = '';
    data.settings.mutedProjects = [];
    data.settings.quietUntil = 0;
    data.settings.name = '云崽';
    data.settings.size = 190;
    const { createAssistant, assistantView, assistantAction } = await import('../electron/yunzai/assistant.mjs');
    const assistant = createAssistant();
    const ctx = {
      authorized: true,
      projects: data.projects,
      project: 'sample',
      day: new Date().toLocaleDateString('sv-SE'),
      now: data.now,
      tasks: [
        { id: 'test', title: '登录与模型连接复测', project: 'sample', status: 'waiting', at: data.now },
        { id: 'receipt', title: 'Windows 测试包', project: 'sample', status: 'delivered', at: data.now },
      ],
    };
    assistantAction(
      assistant,
      { type: 'add', project: 'sample', title: 'Windows 测试包交接', sourceId: 'receipt' },
      ctx
    );
    data.assistant = assistantView(assistant, ctx);
    await goto('quick', 370, 405, 'tasks');
    await shoot('quick');
    await goto('panel', 860, 625, 'tasks');
    await shoot('tasks');
    await goto('panel', 420, 460, 'tasks');
    await shoot('narrow-tasks');
    await goto('panel', 860, 625, 'growth');
    await button('喂一颗').click();
    await page.waitForTimeout(80);
    assert.equal(growth.fed, 1);
    assert.equal(growth.stars, 2);
    await shoot('growth');
    await button('批量喂').click();
    await page.waitForFunction(() => document.body.innerText.includes('双爪击掌'));
    assert.equal(growth.fed, 3);
    await shoot('reward');
    await button('知道了').click();
    ledger.xp = 900;
    Object.assign(growth, growthView(ledger));
    await goto('panel', 860, 625, 'forms');
    await cancelDialog(page.locator('[data-cmd=evolve]').first(), /进化/);
    await goto('panel', 860, 625, 'cards');
    await cancelDialog(page.locator('[data-cmd=forgetCard]').first(), /纪念卡/);
    Object.assign(ledger, {
      xp: 3300,
      levels: { crafter: 3, painter: 3, pilot: 3 },
      themes,
      fed: 900,
      earned: 903,
    });
    Object.assign(growth, growthView(ledger));
    await goto('panel', 860, 625, 'forms');
    assert.ok((await page.locator('canvas').count()) >= 14);
    await shoot('forms');
    for (const tab of ['forms', 'growth', 'outfit', 'stars', 'personality', 'ledger', 'cards']) {
      await goto('panel', 420, 460, tab);
      await shoot('narrow-' + tab);
    }
    await goto('home', 980, 715);
    for (let stage = 0; stage < 5; stage++) {
      ledger.xp = [0, 60, 140, 300, 600][stage];
      Object.assign(growth, growthView(ledger));
      await push();
      await shoot('stage-' + stage);
    }
    for (const theme of themes) {
      await page.locator('#yz-theme').focus();
      await page.locator('#yz-theme').selectOption(theme);
      await page.waitForFunction(
        (id) =>
          document.activeElement.id === 'yz-theme' &&
          document.activeElement.value === id &&
          document.querySelector('#yz-theme option[selected]')?.value === id,
        theme
      );
      assert.equal(read().home.theme, theme);
      await page.locator('#yz-theme').blur();
      await shoot('theme-' + theme);
    }
    await button('布置小屋').click();
    await page.locator('[data-action=select][data-id=desk]').click();
    await cancelDialog(button('收纳'), /书桌/);
    await page.locator('[data-action=select][data-id=bed]').click();
    await button('收纳').last().click();
    await page.waitForFunction(() => document.body.innerText.includes('放回'));
    assert.ok(read().home.items.some((i) => i.stored));
    await button('撤销').click();
    await page.waitForTimeout(80);
    assert.equal(read().home.canUndo, false);
    await button('地面').click();
    await shoot('edit');
    await page.setViewportSize({ width: 640, height: 530 });
    await shoot('edit-narrow');
    await page.setViewportSize({ width: 980, height: 715 });
    await button('地面').click();
    await page.locator('[data-action=select][data-id=bed]').click();
    const bed = () => read().home.items.find((i) => i.id === 'bed');
    const oldY = bed().y;
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(100);
    assert.equal(bed().y, oldY - 10);
    const start = await page.locator('.yz-footprint.selected').boundingBox();
    const y = start.y + start.height / 2;
    const x = start.x + start.width / 2;
    await page.mouse.move(x, y);
    const foreground = () => page.locator('#yz-objects').evaluate((c) => c.toDataURL());
    const beforeDrag = await foreground();
    await page.mouse.down();
    await page.mouse.move(x + 100, y);
    assert.ok((await foreground()) !== beforeDrag, '拖动时家具应跟随光标');
    await shoot('dragging');
    await page.mouse.up();
    await page.locator('.invalid').waitFor();
    await page.waitForFunction(() => document.querySelector('#toast').innerText.includes('留一条路'));
    assert.equal(bed().x, 300);
    assert.ok((await foreground()) === beforeDrag, '无效摆放后恢复家具');
    await shoot('collision');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement.dataset.action === 'edit');
    await button('布置小屋').waitFor();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 640, height: 530 });
    await shoot('dark-room');
    await page.emulateMedia({ forcedColors: 'active' });
    assert.equal(await page.locator('#yz-theme').evaluate((el) => getComputedStyle(el).appearance), 'auto');
    await page.emulateMedia({ forcedColors: 'none' });
    for (const size of [144, 190, 270]) {
      data.settings.size = size;
      data.bubble = '这里有两项正在等你确认，另有三份交付已放进信箱。';
      await goto('pet', size, Math.round((size * 260) / 320) + 78);
      const box = await page.locator('#say').boundingBox();
      assert.ok(box.y >= 0 && box.width <= size && box.height <= 74);
      await shoot('bubble-' + size);
    }
    data.bubble = '';
    data.settings.size = 190;
    await goto('pet', 190, 232);
    const canvas = page.locator('canvas').first();
    const shapes = new Set();
    for (const id of forms) {
      growth.form = id;
      await push();
      const pixels = await canvas.evaluate(
        (c) =>
          c
            .getContext('2d')
            .getImageData(0, 0, c.width, c.height)
            .data.filter((v, i) => i % 4 === 3 && v > 0).length
      );
      assert.ok(pixels > 200);
      shapes.add(await canvas.evaluate((c) => c.toDataURL()));
    }
    assert.equal(shapes.size, 14);
    growth.form = 'partner';
    for (const status of [
      'idle',
      'delivered',
      'waiting',
      'sleep',
      'review',
      'stopped',
      'failed',
      'working',
      'passed',
      'done',
    ]) {
      data.status = status;
      await push();
      await shoot(status);
    }
    const box = await canvas.boundingBox();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(400);
    assert.equal(events.filter((e) => e.type === 'pet').length, 0);
    assert.equal(events.filter((e) => e.type === 'open' && e.view === 'quick').length, 1);
    await page.mouse.move(2, 2);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 11, box.y + box.height / 2 + 13);
    await page.mouse.up();
    await page.waitForTimeout(360);
    assert.ok(events.some((e) => e.type === 'pointer' && e.hit === false));
    assert.deepEqual(
      events.filter((e) => e.type === 'drag').map((e) => e.phase),
      ['start', 'move', 'end']
    );
    assert.equal(events.filter((e) => e.type === 'pet').length, 0);
    data.status = 'waiting';
    data.leadId = 'request';
    await push();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    data.leadId = '';
    await push();
    await page.waitForTimeout(330);
    assert.ok(!events.some((e) => e.type === 'locate'));
    data.leadId = 'approval-A';
    data.bubble = '这一轮忙完了';
    data.bubbleTarget = 'done-B';
    await push();
    await page.locator('#say').click();
    data.bubble = '有 1 件事到时间啦';
    data.bubbleTarget = '';
    data.bubbleTab = 'calendar';
    await push();
    await page.locator('#say').click();
    await page.waitForTimeout(90);
    assert.deepEqual(events.filter((e) => e.type === 'locate').map(e => e.id), ['done-B']);
    assert.ok(events.some(e => e.type === 'open' && e.tab === 'calendar'));
    console.log('PASS 窄窗快捷键、并行气泡定位、个人提醒跳转');
    assert.deepEqual(errors, []);
    console.log(
      'PASS 云崽设置、喂星、14 形态、5 阶段小屋、9 主题、收纳撤销、10 状态、键盘焦点、取消确认、控件尺寸与双击分流'
    );
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
