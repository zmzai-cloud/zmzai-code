import { illustrate } from './room-art.js';
import { pet, labels, reduced, hit } from './character.js';

const layerNames = { floor: '地面', wall: '墙面', table: '桌面', stored: '已收纳' };
const tabs = { tasks: '清单', calendar: '日历', inbox: '信箱', memory: '记忆本', growth: '喂星' };
const links = {
  list: 'tasks',
  calendar: 'calendar',
  book: 'memory',
  desk: 'memory',
  mail: 'inbox',
  scope: 'stars',
  shelf: 'cards',
};
const styles = { wall: '墙纸', rug: '地毯', light: '灯具', shelf: '书架' };
let main,
  s,
  ui,
  lastKey,
  editing = false,
  selected = 'bed',
  layer = 'floor',
  drag,
  actorX = 450,
  idleJob,
  idleStep = 0;
const pct = (a, total = 900) => (100 * a) / total + '%';
const pos = (i) =>
  `left:${pct(i.x - i.width / 2)};top:${pct(i.y - i.height, 504)};width:${pct(i.width)};height:${pct(i.height, 504)}`;
const btn = (key, label, id = '', attrs = '') =>
  `<button data-action="${key}" data-id="${id}" ${attrs}>${ui.esc(label)}</button>`;
const selectedItem = () => s.home.items.find((i) => i.id === selected);
const controls = () => main.querySelector('.yz-controls');
const visibleItems = () => s.home.items.filter((i) => !i.stored);
function editPanel() {
  const items = s.home.items.filter((i) => (layer === 'stored' ? i.stored : i.layer === layer && !i.stored));
  if (!items.some((i) => i.id === selected)) selected = items[0]?.id;
  const current = selectedItem();
  const store = btn('store', '收纳'),
    restore = btn('restore', '放回');
  return `<nav aria-label="家具位置">${Object.entries(layerNames)
    .map(([id, label]) => btn('layer', label, id, `aria-pressed="${layer === id}"`))
    .join('')}</nav>
   <div class="yz-items">${items.map((i) => btn('select', i.name, i.id, `aria-pressed="${i.id === selected}"`)).join('') || '<small>这里还没有物件</small>'}</div>
   ${
     current
       ? `<h3>${current.name} <small>${ui.esc(current.source)}</small></h3>
   ${
     current.stored
       ? restore
       : `<div class="yz-actions">${[
           ['left', '←', '左移'],
           ['up', '↑', '上移'],
           ['down', '↓', '下移'],
           ['right', '→', '右移'],
         ]
           .map(([id, label, hint]) => btn('nudge', label, id, 'aria-label="' + hint + '"'))
           .join('')}</div>
   <div class="yz-actions">${btn('rotate', '转向', '', current.canRotate ? '' : 'disabled')}${store}</div>
   <small>${current.canRotate ? '拖动或用方向键微调' : '固定朝向，不能转向'}${current.layer === 'table' ? ' · 跟随书桌' : ''}</small>`
   }`
       : ''
   }
   <h3>软装搭配</h3>
   <div class="yz-items">${Object.entries(styles)
     .map(([id, name]) => btn('style', name + ' · ' + (s.home.styles[id] + 1), id))
     .join('')}</div>
   <p>点软装切换款式。每次摆放自动保存，通道留在中间和家具前方。</p>
   ${btn('undo', '撤销', '', s.home.canUndo ? '' : 'disabled')}`;
}
function refreshSelection() {
  for (const el of main.querySelectorAll('.yz-footprint'))
    el.classList.toggle('selected', editing && el.dataset.id === selected);
}
function refreshControls() {
  if (!editing) return;
  const active = document.activeElement;
  const current = controls();
  const restore = current.contains(active);
  current.innerHTML = editPanel();
  refreshSelection();
  if (restore) restoreAction(active, current);
}
function restoreAction(active, scope) {
  if (active?.id === 'yz-theme') {
    scope.querySelector('#yz-theme')?.focus({ preventScroll: true });
    return;
  }
  if (!active?.dataset.action) return;
  const match = [...scope.querySelectorAll('[data-action]')].find(
    (b) => b.dataset.action === active.dataset.action && b.dataset.id === active.dataset.id && !b.disabled
  );
  (match || scope.querySelector('.yz-items [aria-pressed=true], [data-action=edit]'))?.focus({
    preventScroll: true,
  });
}
function choose(item) {
  if (!item) return;
  layer = item.stored ? 'stored' : item.layer;
  selected = item.id;
  refreshControls();
}
function markInvalid() {
  const el = main.querySelector('.yz-footprint.selected');
  if (!el) return;
  el.classList.add('invalid');
  setTimeout(() => el.classList.remove('invalid'), 1200);
}
async function change(type, id = selected, extra = {}) {
  try {
    const reply = await ui.act({ type: 'home', action: { type, id, theme: s.home.theme, ...extra } });
    if (reply?.home && editing && ['store', 'restore'].includes(type)) {
      choose(reply.home.items.find((i) => i.id === id));
      controls()
        .querySelector(type === 'store' ? '[data-action=restore]' : '[data-action=store]')
        ?.focus();
    }
    if (type === 'undo') ui.toast('已撤销上一次布置');
    if (type === 'store') ui.toast('已收纳，仍可在下方打开工作清单');
    if (type === 'restore') ui.toast('已在可用的位置放回');
  } catch {
    if (type === 'theme') {
      const picker = main.querySelector('#yz-theme');
      if (picker) picker.value = s.home.theme;
    }
    markInvalid();
  }
}
const delta = { left: [-10, 0], up: [0, -10], down: [0, 10], right: [10, 0] };
function move(key) {
  const item = selectedItem();
  if (!item || item.stored || !delta[key]) return;
  const [x, y] = delta[key];
  change('move', item.id, { x: item.x + x, y: item.y + y });
}
function switchMode() {
  editing = !editing;
  drag = null;
  ui.toast('');
  renderHome(main, s, ui);
  main.querySelector('[data-action=edit]')?.focus();
  ui.paint(s);
}
export function leaveHome() {
  if (editing) {
    switchMode();
    return true;
  }
  return false;
}

function handleClick(e) {
  let target = e.target.closest('[data-action]');
  if (target?.dataset.action === 'pet' && e.detail && !hit(target.querySelector('canvas'), e)) {
    target = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.matches('.yz-footprint'));
  }
  if (!target) return;
  const { action, id } = target.dataset;
  if (action === 'edit') {
    switchMode();
    return;
  }
  if (action === 'panel') {
    ui.open('panel', id);
    return;
  }
  if (action === 'pet') {
    ui.act({ type: 'pet' }).catch(() => {});
    return;
  }
  if (action === 'item') {
    const item = s.home.items.find((i) => i.id === id);
    if (editing) {
      choose(item);
      return;
    }
    if (links[id]) ui.open('panel', links[id]);
    else if (item.theme) ui.act({ type: 'growth', action: { type: 'play', id: item.theme } }).catch(() => {});
    else if (['publish', 'delivery', 'tasks', 'days'].includes(id)) ui.open('panel', 'cards');
    else {
      if (s.status === 'idle') walkTo(item.x);
      ui.toast(item.name + ' · ' + item.source);
    }
    return;
  }
  if (action === 'select') {
    selected = id;
    refreshControls();
    main.querySelector('.yz-footprint.selected')?.focus();
    return;
  }
  if (action === 'layer') {
    layer = id;
    refreshControls();
    controls().querySelector('[aria-pressed=true]')?.focus();
    return;
  }
  if (action === 'nudge') {
    move(id);
    return;
  }
  if (action === 'style') {
    change('style', id, { value: (s.home.styles[id] + 1) % 3 });
    return;
  }
  if (action === 'store' && selected === 'desk') {
    const children = visibleItems().filter((i) => i.layer === 'table');
    if (
      children.length &&
      !confirm('收纳书桌时，' + children.map((i) => i.name).join('、') + '也会一起收起。继续吗？')
    )
      return;
    change('store', 'desk', { confirm: true });
    return;
  }
  change(action);
}
function onKey(e) {
  if (!editing || e.isComposing || !e.key.startsWith('Arrow') || e.target.closest('nav,select, input')) return;
  e.preventDefault();
  move(e.key.slice(5).toLowerCase());
}
function startDrag(e) {
  const el = e.target.closest('.yz-footprint');
  if (!editing || !el || e.button !== 0) return;
  const item = s.home.items.find((i) => i.id === el.dataset.id);
  ui.toast('');
  choose(item);
  const rect = el.parentElement.getBoundingClientRect();
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, item, el, w: rect.width, h: rect.height };
  el.setPointerCapture(e.pointerId);
}
function moveDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const { item, el } = drag;
  const x = item.x + Math.round(((e.clientX - drag.x) * 90) / drag.w) * 10;
  const y = item.y + Math.round(((e.clientY - drag.y) * 50.4) / drag.h) * 10;
  if (x === drag.next?.x && y === drag.next?.y) return;
  drag.next = { x, y };
  const items = s.home.items.map((i) => {
    if (i.id === item.id) return { ...i, x, y };
    if (item.id === 'desk' && i.layer === 'table') return { ...i, x: i.x + x - item.x, y: i.y + y - item.y };
    return i;
  });
  illustrate(main.querySelector('#yz-objects'), { ...s.home, items }, roomState(), false);
  el.style.cssText = pos({ ...item, x, y });
  const floor = item.layer === 'floor';
  el.classList.toggle(
    'invalid',
    x < 0 ||
      x > 900 ||
      y < 0 ||
      y > 500 ||
      (floor && (Math.abs(x - 450) < item.width / 2 + 70 || y < 370 || y > 430))
  );
}
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const { next, el, item } = drag;
  drag = null;
  el.style.cssText = pos(item);
  el.classList.remove('invalid');
  if (next) illustrate(main.querySelector('#yz-objects'), s.home, roomState(), false);
  renderHome(main, s, ui);
  if (next && e.type === 'pointerup' && (next.x !== item.x || next.y !== item.y)) change('move', item.id, next);
}
function walkTo(x) {
  const actor = main.querySelector('.yz-resident');
  if (!actor || editing) return;
  const dest = Math.max(95, Math.min(805, x));
  const from = actorX;
  actorX = dest;
  actor.style.left = pct(dest);
  if (from === dest || reduced(s) || document.hidden) return;
  actor.getAnimations().forEach((a) => a.cancel());
  actor.animate(
    [
      { left: pct(from), top: '80%' },
      { left: pct(from), top: '94%', offset: 0.19 },
      { left: pct(dest), top: '94%', offset: 0.81 },
      { left: pct(dest), top: '80%' },
    ],
    { duration: Math.max(450, Math.abs(dest - from) * 2.5), easing: 'ease-in-out' }
  );
}
function placePet() {
  clearTimeout(idleJob);
  if (editing || document.hidden) return;
  const items = visibleItems();
  const preferences = { 爱钻研: 'desk', 念旧: 'bed', 机灵: 'leaf', 爱献宝: 'mail' };
  const waiting = s.assistant?.todos?.some((i) => i.status === 'feedback');
  let id = { working: 'desk', sleep: 'bed', delivered: 'mail', passed: 'mail' }[s.status];
  if (s.status === 'idle' && !reduced(s)) {
    const roam = items.filter((i) => i.layer === 'floor');
    if (idleStep % 2)
      id = waiting
        ? 'mail'
        : preferences[s.growth.personality?.main] || roam[Math.floor(idleStep / 2) % roam.length]?.id;
    idleJob = setTimeout(() => {
      idleStep++;
      placePet();
    }, 32000);
  }
  const item = items.find((i) => i.id === id);
  walkTo(item ? item.x + (item.x < 450 ? 1 : -1) * (item.width / 2 + 22) : 450);
}
document.addEventListener('visibilitychange', () => {
  if (main) placePet();
});
function bind() {
  main.onclick = handleClick;
  main.onkeydown = onKey;
  main.onpointerdown = startDrag;
  main.onpointermove = moveDrag;
  main.onpointerup = main.onpointercancel = main.onlostpointercapture = endDrag;
  main.onchange = (e) => {
    if (e.target.id === 'yz-theme') change('theme', e.target.value);
  };
}

function roomState() {
  const hour = new Date(s.now).getHours();
  return {
    night: hour >= 18 || hour < 7,
    delivery: !!s.assistant?.inbox?.length || s.status === 'delivered',
    reminder: !!s.assistant?.reminders?.length,
    sleep: s.status === 'sleep',
  };
}
export function renderHome(container, snapshot, options) {
  main = container;
  s = snapshot;
  ui = options;
  const h = s.home;
  const scene = roomState();
  const key = JSON.stringify([
    h,
    s.status,
    s.growth.stars,
    scene,
    editing,
    s.running,
    s.minutes,
    s.assistant?.todos?.some((i) => i.status === 'feedback'),
    s.assistant?.todos?.filter((i) => i.status === 'waiting').length,
    s.assistant?.reminders?.length,
    s.assistant?.inbox?.length,
    s.settings.reducedMotion,
    s.growth.personality?.main,
  ]);
  if (key === lastKey || drag) return;
  lastKey = key;
  const active = document.activeElement;
  const title = editing ? '布置小屋' : h.name;
  const places = visibleItems().sort((a, b) => a.y - b.y);
  const description =
    labels[s.status] +
    (s.status === 'working'
      ? '　' + s.minutes + ' 分钟' + (s.running > 1 ? ' · ' + s.running + ' 项并行' : '')
      : '');
  const badges = {
    calendar: s.assistant?.reminders?.length,
    mail: s.assistant?.inbox?.length,
    list: s.assistant?.todos?.filter((t) => t.status === 'waiting').length,
  };
  main.innerHTML = `<section class="yz-home ${editing ? 'editing' : ''}">
    <div class="yz-row"><div><h2>${ui.esc(title)} <small>${ui.esc(s.growth.stageName)} · ★ ${s.growth.stars}</small></h2></div>
      <div class="yz-actions">
        ${!editing && h.themes.length > 1 ? `<select id="yz-theme" aria-label="切换主题">${h.themes.map((t) => `<option value="${t.id}" ${t.id === h.theme ? 'selected' : ''}>${ui.esc(t.name)}</option>`).join('')}</select>` : ''}
        ${btn('panel', '星图', 'stars')}${btn('edit', editing ? '完成布置' : '布置小屋', '', 'class="primary"')}</div></div>
    <div class="yz-room">
      <div class="yz-scene">
        <canvas width="1800" height="1008" aria-hidden="true" id="yz-bg"></canvas>
        <canvas width="1800" height="1008" aria-hidden="true" id="yz-objects"></canvas>
        ${places.map((i) => `<button class="yz-footprint" title="${i.name}" aria-label="${i.name}" data-action="item" data-id="${i.id}" style="${pos(i)}">${!editing && badges[i.id] ? `<span>${badges[i.id]}</span>` : ''}</button>`).join('')}
        ${editing ? '' : `<button class="yz-resident" data-action="pet" aria-label="摸头" style="left:${pct(actorX)}">${pet({ width: 195 })}</button>`}
      </div>
      ${editing ? '<aside class="yz-controls"></aside>' : ''}
    </div>
    <footer class="yz-row"><small>${editing ? '拖动家具，松手后吸附到网格。' : description}</small>
    <div class="yz-actions">${Object.entries(tabs)
      .map(([id, title]) => btn('panel', title, id))
      .join('')}</div></footer>
  </section>`;
  bind();
  illustrate(main.querySelector('#yz-bg'), h, scene, true);
  illustrate(main.querySelector('#yz-objects'), h, scene, false);
  refreshControls();
  placePet();
  restoreAction(active, main);
}
