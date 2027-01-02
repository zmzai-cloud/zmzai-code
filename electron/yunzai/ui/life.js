import { pet, reduced, skipEffect } from './character.js';
import { illustrate } from './room-art.js';
import { mountStudio } from './studio.js';
import { CATALOG } from './species.js';
let studio, requestedPreview;
function openStudio(preview) {
  studio?.dispose();
  studio = mountStudio(
    shell,
    state,
    ui,
    () => {
      studio = undefined;
      lastHTML = '';
      renderLife(shell, state, ui);
      ui.paint(state);
      shell.querySelector('[data-cmd="partners"]')?.focus({ preventScroll: true });
    },
    preview,
  );
}
export function dismissStudio() {
  if (!studio || !state.adopted) return false;
  studio.cancel();
  return true;
}

let state,
  ui,
  shell,
  lastHTML,
  lock = false,
  previousPage;
const checked = (yes) => (yes ? ' checked' : ''),
  disabled = (x) => (x ? ' disabled' : '');
const esc = (v) => ui.esc(v);
const growthNav = {
  growth: '陪伴',
  forms: '形态',
  outfit: '装扮',
  stars: '星图',
  personality: '性格',
  ledger: '日账',
  cards: '纪念册',
};
const button = (cmd, label, id = '', extra = '') =>
  `<button data-cmd="${cmd}" data-id="${esc(id)}" ${extra}>${esc(label)}</button>`;
const named = (name, text) => `<label class="yz-row"><span>${name}</span>${text}</label>`;
const check = (key, title) =>
  named(title, `<input type="checkbox" data-opt="${key}"${checked(state.settings[key])}>`);
const nameInput = (label, value) =>
  `<input id="yz-name" maxlength="24" aria-label="${label}" placeholder="${label}" value="${esc(value)}">`;

function settings() {
  const { enabled, settings: b, now } = state;
  const projects = state.assistant?.projects || state.projects || [];
  const projectsHTML = projects
    .map(
      (p) =>
        `<option value="${esc(p.id)}"${p.id === b.focusProject && b.focusUntil > now ? ' selected' : ''}>${esc(p.name || p.title)}</option>`,
    )
    .join('');
  const modifier = navigator.platform.startsWith('Mac') ? 'Ctrl+Option+Shift' : 'Ctrl+Alt+Shift';
  const shortcuts = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (letter) => {
    const value = 'Control+Alt+Shift+' + letter;
    return `<option value="${value}"${b.shortcut === value && !state.shortcutUnavailable ? ' selected' : ''}>${modifier}+${letter}</option>`;
  }).join('');
  return `<div class="yz-intro">${pet({ width: 106, status: enabled ? '' : 'sleep' })}
    <div><h2>${enabled ? '桌面陪伴' : '已暂停陪伴'}</h2><small>${enabled ? '桌面上可以拖动、摸头，双击打开浮窗。' : '停用期间不观察任务、不补发奖励，存档会保留。'}</small></div>
    ${button('enable', enabled ? '停用云崽' : '继续陪伴', '', enabled ? '' : 'class="primary"')}</div>
    ${
      enabled
        ? `<section class="yz-list">
      <div class="yz-row"><span>伙伴图鉴 <small>内置 ${CATALOG.length} 款 · 自创 ${state.creations?.length || 0} 只</small></span>${button('partners', '更换或创造伙伴', '', 'class="primary"')}</div>
      <div class="yz-row"><span>名字</span><div>${nameInput('名字', b.name)} ${button('rename', '保存')}</div></div>
      <div class="yz-row"><span>桌宠大小</span><div class="yz-group">${[144, 190, 270].map((n, i) => button('size', ['迷你', '标准', '放大'][i], n, 'aria-pressed="' + (n === b.size) + '"')).join('')}</div></div>
      <div class="yz-row"><span>桌面位置</span><div>${button('reset', '回到右下角')} ${button('hide', b.hidden ? '显示桌宠' : '仅隐藏桌宠')}</div></div>
      ${check('bubbles', '偶尔用气泡说话')}
      ${check('focus', '专注模式 · 只更新动作与清单')}
      ${check('reducedMotion', '减少动态效果')}
      <div class="yz-row"><span>临时安静</span>${button('quiet', b.quietUntil > now ? '恢复气泡' : '安静一小时')}</div>
      <div class="yz-row"><span>今天只看这个项目</span><select id="yz-focus" aria-label="今天只看这个项目"><option value="">全部项目</option>${projectsHTML}</select></div>
      ${projects.length ? `<details><summary>按项目静音 · ${b.mutedProjects?.length || 0} 个</summary>${projects.map((p) => named(esc(p.name || p.title), `<input type="checkbox" data-mute="${esc(p.id)}"${checked(b.mutedProjects?.includes(p.id))}>`)).join('')}</details>` : ''}
      <div class="yz-row"><span>面板全局快捷键</span>
        <select id="yz-key" aria-label="面板全局快捷键">
          ${state.shortcutUnavailable ? '<option disabled selected>当前组合不可用</option>' : ''}
          <option value="">关闭</option>${shortcuts}
        </select>
      </div>
    </section>`
        : ''
    }
    <h3>本地备份</h3>
    <p>养成备份包含自创配色，导入的图片请另存原图。工作备份含私有信息，请妥善保管。</p>
    <section class="yz-list">${[
      ['life', '养成、收藏和小屋'],
      ['work', '记忆与待办'],
    ]
      .map(
        ([id, title]) =>
          `<div class="yz-row"><span>${title}</span><div>${button('backup', '备份', id, disabled(!enabled))} ${button('restore', '恢复', id, disabled(!enabled))}</div></div>`,
      )
      .join('')}</section>`;
}

function intro(g) {
  const design = state.companion?.design;
  const art = design?.art;
  return `<section class="yz-growth">
    <button class="yz-portrait" data-cmd="pet" aria-label="摸头">${pet({ width: 175 })}</button>
    <div><small>${esc(g.stageName)} · 相伴 ${g.days} 个使用日</small>
    <h1>${esc(state.settings.name)} <small>${g.xp} 点成长</small></h1>
    <progress max="30" value="${g.today.xp}" aria-label="今日成长"></progress>
    <p>今日 +${g.today.xp} / 30　${g.nextStage ? '距' + esc(g.nextStage.name) + '还差 ' + (g.nextStage.xp - g.xp) + ' 点' : '所有成长阶段都已达成'}</p>
    <div class="yz-actions">${button('tab', '看日账', 'ledger')}${button('tab', art || design?.original ? '成长图鉴' : '换形态', 'forms')}</div></div>
  </section>
  <section class="yz-row yz-box"><div><strong class="yz-gold">★ ${g.stars} 颗星星</strong><p>今天获得 ${g.today.stars} 颗，累计喂过 ${g.fed} 颗。<br>${g.nextReward ? '再喂 ' + g.nextReward + ' 颗解锁' + esc(g.nextRewardName) + '。' : '星星还可以继续喂给云崽。'}</p></div>
  <div class="yz-actions">${button('feed', '喂一颗', 1, 'class="primary"' + disabled(!g.stars))}<input id="yz-count" aria-label="喂食数量" type="number" min="1" max="${g.stars}" value="${Math.min(3, g.stars) || 1}" ${disabled(!g.stars)}>${button('feed', '批量喂', '', '' + disabled(!g.stars))}</div></section>
  <h3>一起玩</h3><div class="yz-actions">${button('pet', '摸摸头')}${
    art
      ? '<small>原画伙伴用徽章回应。已解锁的动作可在经典或日漫伙伴上使用。</small>'
      : g.actions.map((a) => button('play', a.name, a.id)).join('') +
        (!g.actions.length ? '<small>喂 1 颗学会蹭蹭，3 颗学会击掌</small>' : '') +
        (reduced(state) ? '' : button('skipMotion', '跳过动作', '', 'class="ghost"'))
  }</div>
  <h3>自选礼物 <small>还可选 ${g.giftChoices} 份</small></h3>
  <div class="yz-actions">${g.gifts.map((a) => button('gift', (a.owned ? '✓ ' : '') + a.name, a.id, disabled(a.owned || !g.giftChoices))).join('')}</div>
  <p>每累计喂 15 颗可选一份礼物，随时回来挑。喂满 90 颗后，可以命名星座和选择主题。</p>`;
}

function forms(g) {
  const row = (items) =>
    `<div class="yz-forms">${items
      .map(
        (
          f,
        ) => `<button data-cmd="form" data-id="${f.id}" aria-pressed="${f.id === g.form}" ${disabled(!f.unlocked)}>${pet({ form: f.id, status: 'idle', width: 110, still: true })}
    <strong>${esc(f.name)}</strong><small>${f.unlocked ? (f.id === g.form ? '使用中' : '切换') : f.xp ? '成长 ' + f.xp : '待进化'}</small></button>`,
      )
      .join('')}</div>`;
  return `<h2>成长图鉴 <small>${g.forms.filter((f) => f.unlocked).length} / 14</small></h2>
   ${row(g.forms.slice(0, 5))}
   <h3>星旅家的三条路 <small>可选 ${g.evolutions} 次</small></h3>
   <p>从 900 点起，每 300 点可任选一条路线进化一次。切换外形不会改变等级或缩小小屋。</p>
   ${g.routes.map((r) => `<section class="yz-route"><div><strong>${r.name} · ${r.level}/3</strong>${button('evolve', r.level === 3 ? '已集齐' : '沿此路线进化', r.id, disabled(!g.evolutions || r.level === 3))}</div>${row(g.forms.filter((f) => f.id.startsWith(r.id)))}</section>`).join('')}`;
}
function outfit(g) {
  return `<div class="yz-intro">${pet({ width: 165, status: 'idle' })}<div><h2>装扮</h2><p>当前 · ${esc(g.outfits.find((o) => o.id === g.outfit)?.name || '原始装扮')}</p>
   ${button('outfit', '卸下装扮', '', disabled(!g.outfit))} ${button('tab', '查看星图', 'stars')}</div></div>
   <div class="yz-forms">${g.outfits.map((o) => `<button data-cmd="outfit" data-id="${o.id}" aria-pressed="${o.id === g.outfit}">${pet({ outfit: o.id, width: 130, status: 'idle', still: true })}${o.name}</button>`).join('')}</div>
   <p>自选礼物有星星睡帽和围巾换色，每套主题喂满 45 颗会解锁专属装扮。</p>`;
}

function stars(g) {
  return `<div class="yz-row"><h2>星图旅行</h2><small>累计喂星 ${g.fed} 颗</small></div>
  <p>满 90 颗后，自选一套主题。每套再喂 15 / 45 / 90 颗，解锁动作、装扮和小屋。未选时的星星会保留。</p>
  ${g.fed >= 90 ? `<div class="yz-row"><span>专属星座</span><div>${nameInput('给星座命名', g.constellation)} ${button('nameStar', '保存')}</div></div>` : ''}
  <div class="yz-stars">${g.themes
    .map(
      (
        t,
      ) => `<article><canvas width="1800" height="1008" aria-hidden="true" data-sky="${t.id}"></canvas><div><strong>${t.name}</strong><p>${t.action} · ${t.outfit}</p>
  ${t.complete ? button('travel', '去小屋', t.id) : t.canSelect ? button('theme', '选择这套主题', t.id) : `<small>${t.selected ? '建设中 · ' + t.progress + ' / 90' : '预览'}</small>`}</div></article>`,
    )
    .join('')}</div>`;
}
function personality(g) {
  const p = g.personality;
  const clues = {
    爱钻研: '同一会话至少 3 轮，或 1 轮里有 8 步成功的工具结果',
    念旧: '回到以前工作过的会话',
    机灵: '连续三轮在两个会话间来回切换',
    爱献宝: '有明确的文件交付',
  };
  return `<div class="yz-intro">${pet({ width: 164, status: 'idle' })}<div><h2>${esc(p.main || '还在探索')}${p.secondary ? ' × ' + esc(p.secondary) : ''}</h2>
  <p>第 7 和第 14 个使用日开始寻找主、副性格。休假不会影响养成。</p></div></div>
  <h3>最近 ${p.days} 个使用日</h3><section class="yz-list">${Object.entries(clues)
    .map(
      ([id, reason]) =>
        `<div class="yz-row"><div><strong>${id}</strong><p>${reason}</p></div><strong>${p.scores[id] || 0} 天</strong></div>`,
    )
    .join('')}</section>
  <p>同一习惯每天最多记一次。满 28 个使用日后每 7 天评估一次，连续两次领先至少 2 天才会更换。</p>`;
}
const mins = (n) =>
  Number(n || 0)
    .toFixed(1)
    .replace(/\.0$/, '');
function ledger(g) {
  const t = g.today;
  return `<h2>今天 +${t.xp} 点 · ★ +${t.stars}</h2>
    <p>${t.rounds} 轮 · ${mins(t.minutes)} 有效分钟<br>对话 ${t.base} ＋ 工作量 ${t.work} ＋ 成果 ${t.bonus} ＝ ${t.raw || 0} 点，日上限 30 点。</p>
    <p>成长达到 8、14、20、30 点各得一星。封顶后又工作了 ${mins(t.extraMinutes)} 分钟，每满 30 分钟再得一星，每天最多 8 星。</p>
    <div class="yz-list">${(t.entries || []).map((r, i) => `<div class="yz-row"><div><strong>第 ${i + 1} 轮 · ${new Date(r.completedAt).toLocaleTimeString()}</strong><p>实际 ${mins(r.activeMinutes)} 分钟，${r.steps} 步，计 ${mins(r.minutes)} 分钟</p><small>对话 +${r.base} / 工作量 +${r.work} / 成果 +${r.bonus}</small></div><strong>+${r.xp} 点 · ★ +${r.stars}</strong></div>`).join('') || '<p>今天还没有完成的对话。完成工作后会在这里结算。</p>'}</div>
    <h3>最近的使用日</h3>${g.history.map((d) => `<div class="yz-row"><strong>${esc(d.day)}</strong><span>${d.rounds} 轮 · ${mins(d.minutes)} 分钟</span><strong>+${d.xp} 点 · ★ +${d.stars}</strong></div>`).join('')}`;
}
function cards(g) {
  return `<h2>纪念册</h2><p>移除纪念卡不会收回摆件，也不会重复发放。</p><div class="yz-list">${g.cards.map((c) => `<div class="yz-row">${pet({ width: 80, form: c.form, outfit: c.outfit, status: 'idle', still: true })}<div><strong>${esc(c.name)}</strong><p>${esc(c.day)}</p></div>${button('forgetCard', '移除', c.id)}</div>`).join('') || '<p>下一次值得纪念的相遇，会在这里留下一张照片。</p>'}</div>`;
}

function patch(patch) {
  return ui.act({ type: 'settings', patch });
}
function send(action) {
  return ui.act({ type: 'growth', action });
}
function closeDay() {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}
async function change(e) {
  const n = e.target,
    k = n.dataset.opt,
    id = n.dataset.mute,
    b = state.settings;
  if (k) return patch({ [k]: n.checked });
  if (id !== undefined) {
    const list = new Set(b.mutedProjects || []);
    if (n.checked) list.add(id);
    else list.delete(id);
    return patch({ mutedProjects: [...list] });
  }
  if (n.id === 'yz-focus') return patch({ focusProject: n.value, focusUntil: n.value ? closeDay() : 0 });
  if (n.id === 'yz-key') return patch({ shortcut: n.value });
}
async function run(b) {
  const { cmd, id } = b.dataset;
  const g = state.growth,
    before = state.settings;
  const name = shell.querySelector('#yz-name')?.value.trim();
  const now = Date.now();
  if (cmd === 'partners') return openStudio();
  if (cmd === 'tab') return ui.open('panel', id);
  if (cmd === 'skip' || cmd === 'pet' || cmd === 'reset') return ui.act({ type: cmd });
  if (cmd === 'enable') return ui.act({ type: 'enable', enabled: !state.enabled });
  if (cmd === 'rename') {
    await patch({ name });
    ui.toast('名字已保存');
    return;
  }
  if (cmd === 'size') return patch({ size: Number(id) });
  if (cmd === 'hide') return patch({ hidden: !before.hidden });
  if (cmd === 'quiet') return patch({ quietUntil: before.quietUntil > now ? 0 : now + 3600000 });
  if (cmd === 'backup' || cmd === 'restore') {
    if (cmd === 'restore' && !confirm('恢复前请先备份当前资料。继续选择存档吗？')) return;
    return ui.act({ type: cmd, section: id });
  }
  if (cmd === 'skipMotion') return skipEffect();
  if (cmd === 'travel') {
    await ui.act({ type: 'home', action: { type: 'theme', id } });
    return ui.open('home');
  }
  if (cmd === 'forgetCard' && !confirm('移除这张纪念卡？已获得的摆件会保留。')) return;
  if (cmd === 'nameStar') {
    await send({ type: cmd, name });
    ui.toast('星座名已保存');
    return;
  }
  if (cmd === 'evolve') {
    const route = g.routes.find((r) => r.id === id);
    if (!confirm('使用一次进化机会，沿' + route.name + '路线进化？')) return;
    return send({ type: cmd, id, expectedLevel: route.level });
  }
  if (cmd === 'feed') {
    const count = Number(id || shell.querySelector('#yz-count').value);
    if (!Number.isSafeInteger(count) || count < 1 || count > g.stars)
      return ui.toast('请选择 1 到 ' + g.stars + ' 颗星');
    const reply = await send({ type: 'feed', count, expectedFed: g.fed });
    const rewards = reply?.rewards || reply?.effect?.rewards;
    if (rewards?.length) showRewards(rewards);
    else if (reply?.growth?.fed > g.fed) ui.toast('喂了 ' + count + ' 颗星');
    return;
  }
  const reply = await send({ type: cmd, id });
  if (reply?.rewards?.length) showRewards(reply.rewards);
}
function showRewards(rewards) {
  const anchor = shell.querySelector('.yz-box') || shell.querySelector('.yz-stars');
  if (!anchor) return;
  shell.querySelector('.yz-rewards')?.remove();
  const banner = document.createElement('section');
  banner.className = 'yz-rewards';
  banner.setAttribute('role', 'status');
  banner.innerHTML = `<div><strong>新的收藏</strong> ${rewards.map((r) => '<span>★ ' + esc(r) + '</span>').join(' ')}</div><button>知道了</button>`;
  banner.querySelector('button').onclick = () => banner.remove();
  anchor.before(banner);
}
const screens = { growth: intro, forms, outfit, stars, personality, ledger, cards };
export function renderLife(container, s, api) {
  state = s;
  ui = api;
  shell = container;
  const isSettings = api.view === 'settings';
  if (isSettings && s.previewId && s.previewId !== requestedPreview) {
    requestedPreview = s.previewId;
    window.yunzai
      .takePetDraft(s.previewId)
      .then((draft) => {
        if (requestedPreview !== s.previewId || (state.adopted && !state.enabled)) return;
        if (studio) return studio.preview(draft);
        openStudio(draft);
      })
      .catch((err) => ui.toast(err.message));
  }
  if (isSettings && studio) {
    if (s.adopted && !s.enabled) {
      studio.dispose();
      studio = undefined;
    } else {
      studio.update(s);
      return;
    }
  }
  if (isSettings && !s.adopted) return openStudio();
  const html = `<div class="yz-life">${
    isSettings
      ? settings()
      : `<nav aria-label="成长记录">${Object.entries(growthNav)
          .map(([id, name]) => button('tab', name, id, 'aria-pressed="' + (api.tab === id) + '"'))
          .join(
            '',
          )}</nav>${(s.companion?.design.sprite || s.companion?.design.art || s.companion?.design.original) && ['forms', 'outfit', 'cards'].includes(api.tab) ? '<p>当前伙伴的外观固定。下方用云崽示范，切换到「更多」里的经典或日漫伙伴后可显示形态和装扮。</p>' : ''}${screens[api.tab](s.growth)}`
  }</div>`;
  if (lastHTML === html && container.querySelector('.yz-life')) return;
  const samePage = previousPage === api.tab && container.querySelector('.yz-life');
  const oldScroll = samePage ? container.scrollTop : 0;
  previousPage = api.tab;
  const active = document.activeElement;
  const drafts = samePage
    ? [...container.querySelectorAll('input[id]')].filter((el) => el.value !== el.defaultValue)
    : [];
  const expanded = container.querySelector('details[open]');
  const selector =
    active.closest('.yz-life') &&
    (active.id
      ? '#' + active.id
      : active.matches('summary')
        ? 'summary'
        : active.dataset.opt
          ? '[data-opt="' + CSS.escape(active.dataset.opt) + '"]'
          : active.dataset.mute
            ? '[data-mute="' + CSS.escape(active.dataset.mute) + '"]'
            : active.dataset.cmd
              ? '[data-cmd="' +
                CSS.escape(active.dataset.cmd) +
                '"][data-id="' +
                CSS.escape(active.dataset.id || '') +
                '"]'
              : '');
  lastHTML = html;
  container.innerHTML = html;
  const panel = container.firstElementChild;
  if (expanded) panel.querySelector('details')?.setAttribute('open', '');
  for (const draft of drafts) {
    const fresh = panel.querySelector('#' + draft.id);
    if (fresh && draft.defaultValue === fresh.defaultValue) fresh.value = draft.value;
  }
  if (selector) {
    const fresh = panel.querySelector(selector);
    const target =
      fresh && !fresh.disabled ? fresh : panel.querySelector('nav [aria-pressed=true], .yz-intro button');
    target?.focus({ preventScroll: true });
    if (fresh?.tagName === 'INPUT' && active.selectionStart != null)
      fresh.setSelectionRange(active.selectionStart, active.selectionEnd);
  }
  container.scrollTop = oldScroll;
  panel.onclick = async (e) => {
    const b = e.target.closest('button[data-cmd]');
    if (!b || lock) return;
    lock = true;
    try {
      await run(b);
    } catch {
    } finally {
      lock = false;
    }
  };
  panel.onchange = (e) =>
    change(e).catch(() => {
      lastHTML = '';
      renderLife(container, state, ui);
    });
  for (const sky of panel.querySelectorAll('[data-sky]')) {
    illustrate(sky, { theme: sky.dataset.sky, items: [], styles: {} }, { night: true });
  }
}
