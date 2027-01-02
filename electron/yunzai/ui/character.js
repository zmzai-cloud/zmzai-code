import { drawChibi } from './chibi.js';
import { drawOriginal } from './originals.js';
import { CATALOG, SPECIES } from './species.js';
import { drawYun } from './pet-art.js';
import { artworkFrame, decodeSprite, drawSprite } from './sprite.js';

// Preview objects never enter the state streamed to the other windows.
const chibis = new Set(SPECIES.filter((s) => s.chibi).map((s) => s.id));
const previews = new WeakMap();
const resources = new Map();
const artworks = new Map(CATALOG.filter((s) => s.art).map((s) => [s.id, s]));
export function preview(canvas, design, sprite) {
  previews.set(canvas, { design, sprite });
  cache.delete(canvas);
}
let thumbnails = Promise.resolve();
const lookup = (id, small) => (small ? 'thumb-' + id : id);
// A whole series shares one local image, including the enlarged preview. Never
// construct a URL from a user-supplied ID or go through the uploaded-sprite IPC.
function artwork(item) {
  const key = 'art-' + item.series;
  if (!resources.has(key)) {
    const entry = { frames: new Map() };
    resources.set(key, entry);
    const image = new Image();
    image.onload = () => {
      if (resources.get(key) !== entry) return;
      entry.image = image;
      paintAll();
    };
    image.onerror = () => {
      if (resources.get(key) !== entry) return;
      entry.error = true;
      paintAll();
    };
    image.src = new URL('./travel-' + item.series + '.png', import.meta.url).href;
  }
  const entry = resources.get(key);
  if (!entry.image) return entry;
  if (!entry.frames.has(item.id)) entry.frames.set(item.id, { sprite: artworkFrame(entry.image, item) });
  return entry.frames.get(item.id);
}

function resource(hash, small) {
  const key = lookup(hash, small);
  if (!resources.has(key)) {
    const entry = {};
    resources.set(key, entry);
    const load = async () => {
      if (resources.get(key) !== entry) return;
      try {
        const sprite = await decodeSprite(await window.yunzai.sprite(hash), { thumbnail: small });
        if (resources.get(key) !== entry) return sprite.image.close?.();
        entry.sprite = sprite;
      } catch {
        entry.error = true;
      }
      if (resources.get(key) === entry) paintAll();
    };
    if (small) thumbnails = thumbnails.then(load, load);
    else void load();
  }
  return resources.get(key);
}
function releaseUnused(canvases) {
  if (!resources.size) return;
  const used = new Set(
    [...canvases].map((c) => {
      const design = previews.get(c)?.design || latest.companion?.design;
      const item = artworks.get(design?.art);
      return item ? 'art-' + item.series : lookup(design?.sprite, !!c.dataset.still && previews.has(c));
    }),
  );
  for (const [hash, entry] of resources)
    if (!used.has(hash)) {
      resources.delete(hash);
      entry.sprite?.image.close?.();
    }
}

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
const poses = {
  working: 'work',
  waiting: 'ask',
  failed: 'fix',
  delivered: 'done',
  passed: 'done',
  sleep: 'sleep',
  stopped: 'closed',
  review: 'review',
};
export const labels = {
  working: '正在工作',
  waiting: '等你确认',
  failed: '遇到阻塞',
  delivered: '收到交付',
  passed: '验证通过',
  done: '本轮已结束',
  sleep: '休息中',
  stopped: '已停止',
  review: '等待核对',
  idle: '陪着你',
};
const media = matchMedia('(prefers-reduced-motion: reduce)');
export const reduced = (s) => media.matches || s.settings?.reducedMotion;
const safe = (s) => String(s || '').replace(/[^a-z0-9]/g, '');
export function pet({ width = 90, form = '', outfit = '', status = '', still = false } = {}) {
  return `<canvas aria-hidden="true" class="yz-pet" data-form="${safe(form)}" data-status="${safe(status)}" data-outfit="${safe(outfit)}" data-still="${still ? 'y' : ''}" style="width:${Number(width)}px;aspect-ratio:320/260" width="320" height="260"></canvas>`;
}
let timer,
  latest,
  seen,
  started = -Infinity,
  motion = '',
  dragging = false;
const cache = new WeakMap();
export function skipEffect() {
  started = -Infinity;
  paintAll();
}
export function setDragging(active) {
  dragging = active;
  paintAll();
}

function paint(canvas, time, dynamic) {
  const g = latest.growth || {},
    p = g.personality || {};
  const status = canvas.dataset.status || latest.status || 'idle';
  const id = canvas.dataset.form || g.form;
  const outfit = canvas.dataset.outfit || g.outfit;
  const still = !!canvas.dataset.still || !dynamic;
  const index = Math.max(0, forms.indexOf(id));
  const pace = { 机灵: 1.22, 念旧: 0.86, 爱钻研: 0.91, 爱献宝: 1.08 }[p.main] || 1;
  const seconds = still ? 0.48 : (time / 1000) * pace;
  const working = status === 'working',
    urgent = ['waiting', 'failed'].includes(status);
  const progress = still || urgent ? 0 : Math.max(0, Math.min(1, (time - started) / 1600));
  const effect = progress > 0 && progress < 1 ? motion : '';
  const size = canvas.clientWidth;
  if (!size) return;
  const scale = Math.max(0.25, Math.min(2, (size / 320) * window.devicePixelRatio));
  const custom = previews.get(canvas);
  const current = latest.companion?.design;
  const sample = (current?.sprite || current?.art || current?.original) && (canvas.dataset.outfit || canvas.dataset.form);
  const design = custom?.design || (sample ? undefined : current);
  const item = artworks.get(design?.art);
  const loaded = item
    ? artwork(item)
    : design?.sprite && !custom?.sprite
      ? resource(design.sprite, !!canvas.dataset.still && !!custom)
      : undefined;
  const sprite = custom?.sprite || loaded?.sprite;
  const key = [
    design?.species,
    design?.style,
    design?.body,
    design?.accent,
    design?.mark,
    design?.sprite,
    design?.art,
    design?.original,
    !!sprite,
    loaded?.error,
    index,
    outfit,
    status,
    scale,
    p.main,
    p.secondary,
    latest.minutes,
    latest.running,
    g.bond?.anticipate,
  ].join();
  if (still && cache.get(canvas) === key) return;
  cache.set(canvas, still ? key : null);
  if (canvas.width !== Math.round(320 * scale)) {
    canvas.width = Math.round(320 * scale);
    canvas.height = Math.round(260 * scale);
  }
  const c = canvas.getContext('2d');
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.clearRect(0, 0, 320, 260);
  c.save();
  const stage = index === 0 ? 0 : index >= 4 ? 2 : 1;
  if (design?.original) {
    drawOriginal(c, design.original, { time: seconds, status, still, progress, effect, stage, dragging });
    c.restore();
    return;
  }
  if (sprite) {
    drawSprite(c, sprite, { time: seconds, status, still, progress, effect, stage, dragging });
    c.restore();
    return;
  }
  if (loaded && !loaded.error) {
    c.restore();
    return;
  }
  const f = Math.sin(Math.PI * progress);
  if (effect === 'belly' || effect === 'mail') {
    c.translate(160, 135);
    c.rotate(progress * Math.PI * 2);
    c.scale(0.81, 0.81);
    c.translate(-160, -135);
  }
  if (effect === 'rub' || (effect === 'pet' && g.bond?.approach))
    c.translate(Math.sin(progress * Math.PI * 3) * 15, -5 * f);
  if (!still && !urgent && dragging) {
    c.translate(160, 125);
    c.rotate(Math.sin(seconds * 5) * (p.main === '机灵' ? 0.18 : 0.07));
    c.translate(-160, -125);
  }
  if (!still && !urgent && (index === 3 || index >= 5)) c.translate(0, Math.sin(seconds * 2.5) * 3);
  if (effect === 'feed' && p.main === '机灵') c.translate(0, -16 * f);
  if (effect === 'feed' && p.main === '念旧') c.translate(-7 * f, 6 * f);
  const alternative =
    (index === 1 || index === 3 || index >= 5) &&
    status !== 'sleep' &&
    status !== 'review' &&
    status !== 'stopped' &&
    status !== 'done';
  const draw = chibis.has(design?.species) ? drawChibi : drawYun;
  draw(c, stage, poses[status] || 'idle', seconds, {
    design,
    look: alternative ? index : 0,
    noScarf: index <= 1,
    wings: index === 3,
    minutes: working ? latest.minutes : 0,
    running: latest.running,
    primary: p.main,
    secondary: p.secondary,
    outfit,
    motion: effect,
    progress,
    wave: status === 'done',
    anticipate: g.bond?.anticipate && status === 'delivered',
    closed: status === 'stopped',
    review: status === 'review',
    pat: effect === 'pet' ? progress : 0,
    feed: effect === 'feed' ? progress : 0,
  });
  c.restore();
}

// Hidden windows do not schedule any new animation work. Static previews paint once.
function paintAll() {
  clearTimeout(timer);
  if (!latest || document.hidden) return;
  const now = performance.now();
  const dynamic = !reduced(latest);
  const canvases = document.querySelectorAll('canvas.yz-pet');
  releaseUnused(canvases);
  let live = false;
  for (const canvas of canvases) {
    paint(canvas, now, dynamic);
    live ||= !canvas.dataset.still;
  }
  if (live && dynamic) {
    const busy =
      dragging ||
      now - started < 1600 ||
      ['working', 'waiting', 'failed', 'passed', 'delivered'].includes(latest.status);
    timer = setTimeout(paintAll, busy ? 34 : latest.status === 'sleep' ? 400 : 160);
  }
}
export function updateCharacters(s) {
  latest = s;
  if (s.effect?.id && s.effect.id !== seen) {
    seen = s.effect.id;
    motion = s.effect.action;
    started = performance.now();
  }
  paintAll();
}
export function hit(canvas, event) {
  if (!canvas) return false;
  const box = canvas.getBoundingClientRect();
  const x = ((event.clientX - box.x) * canvas.width) / box.width;
  const y = ((event.clientY - box.y) * canvas.height) / box.height;
  return (
    x >= 0 &&
    x < canvas.width &&
    y >= 0 &&
    y < canvas.height &&
    canvas.getContext('2d').getImageData(x, y, 1, 1).data[3] > 88
  );
}
document.addEventListener('visibilitychange', paintAll);
window.addEventListener('resize', paintAll);
media.addEventListener('change', paintAll);
