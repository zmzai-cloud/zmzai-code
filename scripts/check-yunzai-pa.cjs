// Offline renderer inspection. No profile, chat service or system clipboard.
// YUNZAI_SCREENSHOTS=/path/to/screenshots node scripts/check-yunzai-pa.cjs
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const destination = process.env.YUNZAI_SCREENSHOTS;
const root = path.join(__dirname, '..', 'electron', 'yunzai', 'ui');
const fixed = new Date('2026-12-31T09:10:00').getTime();
const day = 86400000;
const failures = [];
let captured = 0;

async function inspect(browser, theme, width, height, long) {
  const { createAssistant, assistantAction, assistantView, tickAssistant } = await import(
    '../electron/yunzai/assistant.mjs'
  );
  const profile = createAssistant();
  const project = '测试工程 · ' + '跨平台兼容性回归与交付验收'.repeat(5);
  const ctx = {
    authorized: true,
    now: fixed,
    day: '2026-12-31',
    project: 'p',
    tasks: [],
    projects: [
      { id: 'p', name: long ? project : 'ZMZAI Code' },
      { id: 'q', name: 'Demo Project' },
      { id: 'u', name: '未分组' },
    ],
    models: [
      { channel: '本地模拟', model: '验收模型', crossChannel: false },
      {
        channel: '其他渠道',
        model: long ? 'Windows-测试模型-'.repeat(14) : '验收模型 B',
        crossChannel: true,
      },
    ],
  };
  const action = (type, data) => assistantAction(profile, { type, ...data }, ctx);
  const tabs = { panel: 'tasks', quick: 'tasks' };
  const prefix = theme + '-' + width + '-';
  const suffix = long ? ' · ' + '对照原生环境确认登录与模型回复的实际表现'.repeat(4) : '';
  const page = await browser.newPage({
    colorScheme: theme,
    reducedMotion: 'reduce',
    viewport: { width, height },
  });
  const errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(new Date(fixed));
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url());
    const file = path.join(root, path.basename(u.pathname));
    if (u.hostname !== 'pa.invalid' || !fs.existsSync(file)) return route.abort();
    return route.fulfill({ path: file });
  });
  await page.exposeFunction('bridge', (view, a) => {
    if (a?.type === 'assistant') action(a.action.type, a.action);
    if (a?.type === 'open' && a.view === view) tabs[view] = a.tab;
    return {
      assistant: assistantView(profile, ctx),
      status: 'idle',
      enabled: true,
      adopted: true,
      tab: tabs[view],
      settings: { name: long ? '雪地里最爱散步的云崽' : '云崽', reducedMotion: true, size: 190 },
      growth: { xp: 132, stars: 8, fed: 7, today: { xp: 22, rounds: 9, stars: 3 }, nextReward: 8 },
    };
  });
  await page.addInitScript(() => {
    const view = new URLSearchParams(location.search).get('view');
    window.yunzai = {
      get: () => window.bridge(view),
      onChange: (fn) => (window.emit = fn),
      act: async (a) => {
        const s = await window.bridge(view, a);
        window.emit(s);
        return s;
      },
      ask: () =>
        new Promise((resolve) => {
          window.answer = resolve;
        }),
      cancelAsk: () => {},
      draft: async (input) => {
        window.inserted = input;
      },
    };
  });
  const goto = async (view) => {
    await page.goto('http://pa.invalid/index.html?view=' + view);
    await page.locator('.pa').waitFor();
  };
  const refresh = () => page.evaluate(async () => window.emit(await window.yunzai.get()));
  const button = (name, parent = '.pa') =>
    page.locator(parent).getByRole('button', { name, exact: true }).first();
  const click = (name, parent) => button(name, parent).click();
  const pa = (name) => page.locator('[data-pa="' + name + '"]').first();
  const field = (name) => page.locator('.pa [name="' + name + '"]').first();
  const tab = async (name, id) => {
    await click(name, '#bar');
    await page.waitForFunction((id) => document.querySelector('.pa')?.dataset.page === 'panel:' + id, id);
  };
  const shot = async (name) => {
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    const issues = await page.evaluate(() => {
      const issues = [];
      const nodes = document.querySelectorAll(
        'main,.pa,.pa-scroll,.pa-note,.pa-edit,.pa-inline,.pa-filters,.pa-split,.pa-tasks,.pa-quick,.pa-detail,.pa button,.pa select',
      );
      for (const el of nodes) {
        if (!el.offsetWidth) continue;
        const label = el.name || el.dataset.pa || el.className || el.tagName;
        if (el.tagName !== 'SELECT' && el.scrollWidth > el.clientWidth + 2)
          issues.push(label + ' overflow ' + el.scrollWidth + '/' + el.clientWidth);
        if (el.tagName === 'SELECT') {
          const style = getComputedStyle(el);
          if (
            style.appearance === 'none' &&
            (style.backgroundImage === 'none' || parseFloat(style.paddingRight) < 30)
          )
            issues.push(label + ' missing dropdown affordance');
        }
        if (el.tagName === 'BUTTON' && !el.hasAttribute('aria-label') && !el.innerText.trim())
          issues.push(label + ' unnamed');
      }
      const search = document.querySelector('.pa [name=search]');
      if (search && search.clientWidth < 110) issues.push('不可用的搜索框宽度 ' + search.clientWidth);
      const count = document.querySelector('.pa-filters small');
      if (count && count.clientHeight > 22) issues.push('计数逐字换行');
      const detail = document.querySelector('.pa-detail');
      const mainButton = detail?.querySelector('button.primary');
      if (
        mainButton &&
        !detail.scrollTop &&
        !detail.querySelector('form.pa-edit') &&
        mainButton.getBoundingClientRect().bottom > detail.getBoundingClientRect().bottom + 5
      )
        issues.push('主操作不可见');
      const title = document.querySelector('.pa .pa-name');
      if (title && parseFloat(getComputedStyle(title).fontSize) < 16) issues.push('长标题字号异常');
      const popup = document.querySelector('.pa [role=alertdialog]');
      if (popup && !popup.matches('dialog[open]')) issues.push('确认时焦点不受限');
      const pending = document.querySelector('.pa [data-form=model] button.primary:disabled');
      if (pending && !document.querySelector('.pa [name=prompt]').disabled)
        issues.push('等待 AI 时问题仍可修改');
      const active = document.activeElement;
      if (
        active?.matches('.pa input,.pa textarea,.pa select,.pa button') &&
        active.matches(':focus-visible') &&
        getComputedStyle(active).outlineStyle === 'none'
      )
        issues.push('invisible focus ' + active.name);
      return issues;
    });
    if (issues.length) failures.push(prefix + name + ': ' + issues.join(', '));
    if (destination) await page.screenshot({ path: path.join(destination, prefix + name + '.png') });
    captured++;
  };
  try {
    await goto('panel');
    await shot('empty-tasks');
    await tab('信箱', 'inbox');
    await shot('empty-inbox');
    await tab('日历', 'calendar');
    await shot('empty-calendar');
    await tab('记忆本', 'memory');
    await shot('empty-memory');
    await tab('待办', 'tasks');
    ctx.tasks = [
      ['approval', 'waiting', '登录和模型 502 排查'],
      ['delivered', 'delivered', '查询性能评测'],
      ['run', 'working', '对照 macOS 结果'],
      ['missing', 'review', '复核来源'],
    ].map(([id, status, title]) => ({
      id,
      project: id === 'delivered' ? 'q' : 'p',
      title: title + suffix,
      at: fixed - 60000,
      status,
    }));
    action('add', { project: 'p', title: '原生 x64 复验' });
    const card = action('add', { project: 'p', title: 'Windows 测试包交接' + suffix, sourceId: 'run' });
    tickAssistant(profile, ctx);
    await refresh();
    await shot('tasks');
    if (long) {
      await pa('full').click();
      await shot('long-title');
      await click('收起全文');
    }
    await click('我已发包');
    await button('收到反馈').waitFor();
    await click('明早 10 点');
    await button('撤销提醒').waitFor();
    await shot('scheduled');
    await click('拟一句');
    await field('draft').fill('先确认两端进度，保留当前草稿。');
    await field('position').selectOption('prepend');
    await shot('draft');
    await click('放入原会话');
    await page.waitForFunction(() => window.inserted?.position === 'prepend');
    await shot('draft-notice');
    await click('丢弃草稿');
    await click('自选时间');
    await field('title').waitFor();
    await shot('edit');
    await click('取消');
    await tab('日历', 'calendar');
    await click('明天下午 3 点');
    await page.waitForFunction(() => document.querySelector('.pa').innerText.includes('15:00'));
    await shot('calendar');
    await tab('待办', 'tasks');
    await click('收到反馈');
    await field('text').fill('登录及模型响应正常，架构待确认。');
    await shot('reply');
    await click('记录回信');
    await page.waitForFunction(() => document.querySelector('.pa').innerText.includes('架构待确认'));
    await tab('信箱', 'inbox');
    await shot('inbox');
    await click('移除待办');
    await shot('remove');
    await page.keyboard.press('Escape');
    await button('移除待办').waitFor();
    await tab('待办', 'tasks');
    await click('＋ 新建待办');
    await field('title').fill('整理回归记录');
    await shot('add');
    await click('取消');
    await field('search').fill('未命中');
    await shot('filter');
    await click('清空筛选');
    await click('项目管家');
    await field('title').fill('每周核对测试包交付情况');
    await field('time').fill('10:30');
    await field('weekly').selectOption('1');
    await field('event').selectOption('delivered');
    await shot('watch');
    await click('保存约定');
    await pa('watch').waitFor();
    await pa('watch').click();
    await button('停止跟进').waitFor();
    await shot('watch-active');
    await click('退回主动助理');
    await shot('unwatch');
    await click('确认');
    await tab('记忆本', 'memory');
    await click('＋ 新偏好');
    await field('text').fill('每次先给图，再按平台汇报结果。');
    await shot('preference');
    await click('保存偏好');
    await button('忘记').waitFor();
    await shot('memory');
    await click('忘记');
    await shot('forget');
    await click('取消');
    await field('scope').selectOption('p');
    await click('清空该项目');
    await shot('forget-project');
    await click('取消');
    await tab('回顾', 'review');
    await shot('review');
    await tab('问云崽', 'ask');
    await shot('ask');
    await click('开启可选 AI');
    await button('关闭可选 AI').waitFor();
    await field('question').fill('登录和模型 502 是同一个原因吗？');
    await click('本地提问');
    await shot('local-answer');
    await click('选择片段交给 AI');
    await field('model').selectOption('1');
    if (long)
      assert.equal(
        await page.locator('.pa-destination').textContent({ timeout: 1000 }),
        ctx.models[1].channel + ' · ' + ctx.models[1].model,
      );
    await field('snippet').fill('用户主动选中的模拟片段。');
    await field('include').check();
    await field('cross').check();
    await field('confirm').check();
    await shot('ai-confirm');
    await click('确认并发送一次');
    await button('等待回答…').waitFor();
    await shot('ai-busy');
    assert.ok(await field('prompt').isDisabled());
    await page.keyboard.press('Escape');
    await button('选择片段交给 AI').waitFor();
    await click('选择片段交给 AI');
    if (await field('cross').count()) await field('cross').check();
    await field('confirm').check();
    await click('确认并发送一次');
    await button('等待回答…').waitFor();
    await page.evaluate(() => window.answer({ text: '仅凭当前资料无法确认。请分别核对两条线索。' }));
    await page.locator('.pa-answer').waitFor();
    await shot('ai-result');
    await click('取消');
    await tab('待办', 'tasks');
    await field('search').focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.name), 'filter');
    await shot('keyboard');
    ctx.authorized = false;
    await refresh();
    await shot('offline');
    ctx.authorized = true;
    action('mark', { id: card.id, status: 'waiting' });
    action('select', { id: card.id });
    await page.setViewportSize(width < 600 ? { width: 335, height: 365 } : { width: 370, height: 405 });
    await goto('quick');
    await shot('quick');
    await click('我已发包');
    await button('收到反馈').waitFor();
    await shot('quick-feedback');
    await click('收到反馈');
    await shot('quick-reply');
    await click('取消');
    await click('换一件');
    await page.waitForFunction(() => !document.querySelector('.pa h2')?.innerText.includes('测试包交接'));
    await shot('quick-switch');
    assert.deepEqual(errors, []);
    console.log('PASS interaction flow', prefix);
  } finally {
    await page.close();
  }
}
(async () => {
  if (destination) fs.mkdirSync(destination, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    await Promise.all(
      [
        ['light', 860, 625, false],
        ['dark', 860, 625, true],
        ['light', 420, 460, true],
        ['dark', 420, 460, true],
        ['light', 520, 550, false],
        ['dark', 520, 550, false],
      ].map((p) => inspect(browser, ...p)),
    );
  } finally {
    await browser.close();
  }
  assert.equal(failures.length, 0, failures.join('\n'));
  console.log('PASS', captured, 'offline PA snapshots');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
