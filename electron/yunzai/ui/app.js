import { pet, labels, updateCharacters, hit, setDragging } from './character.js';
import { renderHome, leaveHome } from './home.js';
import { renderLife, dismissStudio } from './life.js';
import * as assistant from './assistant.js';

const bridge = window.yunzai;
const main = document.querySelector('#main'),
  bar = document.querySelector('#bar'),
  output = document.querySelector('#toast');
const view = new URLSearchParams(location.search).get('view');
document.body.dataset.view = view;
const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const paths = {
  home: 'M3 11 12 3 21 11M5 10V21H19V10M10 21V15H14V21',
  close: 'M6 6 18 18M6 18 18 6',
  settings: 'M4 6H11M15 6H20M4 12H6M10 12H20M4 18H14M18 18H20M11 4V8H15V4ZM6 10V14H10V10ZM14 16V20H18V16Z',
  quick: 'M3 5H21V19H3ZM14 12H21V19H14Z',
  panel: 'M3 5H21V19H3ZM9 5V19M12 9H17M12 13H15',
  growth: 'M12 2Q14 10 22 12Q14 14 12 22Q10 14 2 12Q10 10 12 2Z',
};
function icon(key) {
  return `<svg width="17" height="17" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;
}
const tabs = {
  tasks: '待办',
  inbox: '信箱',
  calendar: '日历',
  memory: '记忆本',
  review: '回顾',
  ask: '问云崽',
  growth: '成长',
};
const life = ['growth', 'forms', 'outfit', 'stars', 'ledger', 'personality', 'cards'];
let s, tab, lastTab, toastTimer;
function toast(text) {
  clearTimeout(toastTimer);
  output.textContent = text || '';
  if (!text) return;
  toastTimer = setTimeout(() => (output.textContent = ''), 4500);
}
async function act(action) {
  try {
    const reply = await bridge.act(action);
    if (reply?.settings) render(reply);
    return reply;
  } catch (err) {
    toast(err.message?.split('Error: ').at(-1) || '暂时无法完成这个操作');
    throw err;
  }
}
function open(view, tab = '') {
  return act({ type: 'open', view, tab }).catch(() => {});
}
const api = { view, act, open, toast, pet, esc, icon, paint: updateCharacters };
function jump(v, t, label, key, small = false) {
  return `<button class="ghost" data-view="${v}" data-tab="${t}" title="${label}" aria-label="${label}">${icon(key)}${small ? '' : '<span>' + label + '</span>'}</button>`;
}
function header() {
  const name = esc(s.settings.name || '云崽');
  const active = life.includes(tab) ? 'growth' : tab;
  const nav =
    view === 'panel'
      ? `<nav aria-label="助理面板">${Object.entries(tabs)
          .map(
            ([id, title]) =>
              `<button data-view="panel" data-tab="${id}" aria-pressed="${active === id}">${title}</button>`
          )
          .join('')}</nav>`
      : '';
  const actions = [
    view === 'quick' ? jump('panel', 'ask', '问云崽', 'growth') : null,
    view === 'panel'
      ? jump('quick', '', '放回浮窗', 'quick', true)
      : jump('panel', 'tasks', '助理面板', 'panel', view === 'quick'),
    view !== 'home'
      ? jump('home', '', '小屋', 'home', view === 'quick')
      : jump('panel', 'growth', '成长记录', 'growth'),
    view !== 'settings' ? jump('settings', '', '设置', 'settings', true) : null,
  ].join('');
  const html = `<div class="yz-bar"><strong>${icon('growth')}<span>${name}</span></strong>${view === 'panel' ? '<small>个人助理</small>' : view === 'settings' ? '<small>偏好设置</small>' : ''}<div class="yz-tools">${s.enabled && s.adopted ? actions : ''}<button class="ghost" data-quit title="收起" aria-label="收起">${icon('close')}</button></div></div>${nav}`;
  if (bar.dataset.key !== html) {
    const previous = [...bar.querySelectorAll('button')].indexOf(document.activeElement);
    bar.innerHTML = html;
    bar.dataset.key = html;
    if (previous >= 0) bar.querySelectorAll('button')[previous]?.focus({ preventScroll: true });
  }
}
bar.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b?.hasAttribute('data-quit')) act({ type: 'close' }).catch(() => {});
  if (b?.dataset.view) open(b.dataset.view, b.dataset.tab);
});
function render(next) {
  s = next;
  const nextTab = s.tab || 'tasks';
  if (tab !== nextTab) toast('');
  tab = nextTab;
  document.body.classList.toggle('reduced', !!s.settings.reducedMotion);
  if (view === 'pet') {
    renderPet();
    updateCharacters(s);
    return;
  }
  header();
  const isPA = view === 'quick' || (view === 'panel' && !life.includes(tab));
  if (lastTab && !isPA) assistant.leavePA?.();
  lastTab = isPA;
  const options = { ...api, tab };
  if (view === 'home') renderHome(main, s, options);
  else if (isPA) assistant.renderPA(main, s, options);
  else renderLife(main, s, options);
  updateCharacters(s);
}
document.addEventListener('keydown', (event) => {
  if (event.isComposing || event.defaultPrevented) return;
  if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
    if (view === 'settings' && dismissStudio()) return;
    if (view === 'home' && leaveHome()) return;
    act({ type: 'close' }).catch(() => {});
  }
  if (event.key.startsWith('Arrow') && event.target.closest('nav')) {
    const list = [...event.target.closest('nav').querySelectorAll('button')];
    if (!list.length) return;
    const i = list.indexOf(event.target);
    event.preventDefault();
    list[(i + list.length + (['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1)) % list.length].focus();
  }
});

let hover = false,
  drag,
  clickTimer,
  lastHit = false;
function setHover(value) {
  if (hover === value) return;
  hover = value;
  bridge.hold(value || !!main.querySelector(':focus-visible'));
  main.classList.toggle('hovering', value);
}
function point(active) {
  if (lastHit === active) return;
  lastHit = active;
  bridge.pointer(active);
  setHover(active);
}
function hint() {
  const g = s.growth || {};
  const progress = g.nextStage ? ' · 距' + g.nextStage.name + ' ' + (g.nextStage.xp - g.xp) + ' 点' : '';
  return (
    (labels[s.status] || '陪着你') + ' · 今日 +' + (g.today?.xp || 0) + ' 点 · ★ ' + (g.stars || 0) + progress
  );
}
function renderPet() {
  if (!main.querySelector('canvas')) {
    main.innerHTML = `<button id="say" hidden></button><div id="hint"></div><button id="actor">${pet({ width: s.settings.size })}</button>`;
    const actor = document.querySelector('#actor');
    const canvas = actor.querySelector('canvas');
    const say = document.querySelector('#say');
    const activate = (bubble = false) => {
      const lead = bubble ? s.bubbleTarget : s.leadId;
      if (lead && (bubble || ['waiting', 'failed', 'passed', 'delivered', 'review'].includes(s.status))) {
        act({ type: 'locate', id: lead }).catch(() => {});
      } else if (bubble || ['waiting', 'failed', 'delivered', 'passed', 'review'].includes(s.status))
        open('panel', (bubble && s.bubbleTab) || 'tasks');
      else act({ type: 'pet' }).catch(() => {});
    };
    say.onclick = () => activate(true);
    main.onfocusin = (e) => bridge.hold(hover || e.target.matches(':focus-visible'));
    main.onfocusout = () => bridge.hold(hover);
    document.addEventListener('pointermove', (e) => {
      if (drag && e.pointerId === drag.id) {
        if (!drag.moved && Math.hypot(drag.x - e.screenX, drag.y - e.screenY) > 4) {
          drag.moved = true;
          clearTimeout(clickTimer);
          clickTimer = null;
          setDragging(true);
          bridge.drag('start', drag.x, drag.y);
        }
        if (drag.moved) bridge.drag('move', e.screenX, e.screenY);
      } else if (e.pointerType !== 'mouse') point(e.target === say || hit(canvas, e));
    });
    // Electron forwards mouse moves while the transparent window ignores clicks.
    document.addEventListener('mousemove', (e) => {
      if (!drag) point(e.target === say || hit(canvas, e));
    });
    for (const event of ['pointerleave', 'mouseleave'])
      document.addEventListener(event, () => {
        if (!drag) point(false);
      });
    actor.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !hit(canvas, e)) return;
      actor.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.screenX, y: e.screenY, lead: s.leadId };
    });
    function finish(e) {
      if (!drag || drag.id !== e.pointerId) return;
      const previous = drag;
      drag = null;
      if (previous.moved) {
        bridge.drag('end', e.screenX, e.screenY);
        setDragging(false);
      } else if (e.type === 'pointerup') {
        if (clickTimer) {
          clearTimeout(clickTimer);
          clickTimer = null;
          open('quick');
        } else
          clickTimer = setTimeout(() => {
            clickTimer = null;
            if (previous.lead === s.leadId) activate();
            else toast('任务状态已更新');
          }, 300);
      }
    }
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) actor.addEventListener(name, finish);
    actor.onclick = (e) => {
      if (e.detail === 0) activate();
    };
    document.oncontextmenu = (e) => {
      e.preventDefault();
      clearTimeout(clickTimer);
      clickTimer = null;
      act({ type: 'menu' }).catch(() => {});
    };
  }
  const say = document.querySelector('#say');
  if (s.bubble && !say.textContent && hover) bridge.hold(true);
  say.textContent = s.bubble || '';
  say.hidden = !s.bubble;
  document.querySelector('#hint').textContent = hint();
  document.querySelector('#actor').setAttribute('aria-label', hint());
  document.querySelector('#actor canvas').style.width = s.settings.size + 'px';
}

async function start() {
  let first = true;
  bridge.onChange((next) => {
    first = false;
    render(next);
  });
  const initial = await bridge.get();
  if (first) render(initial);
}
start().catch((err) => {
  toast('云崽暂时无法显示');
  console.error(err.name);
});
