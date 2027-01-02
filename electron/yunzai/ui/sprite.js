// Shared by the file picker and Electron. Reject unbounded inputs before the
// browser decodes them. An import is a single raster, never a file or URL.
export const maxSpriteBytes = 8 * 1024 * 1024;
const cellWidth = 192,
  cellHeight = 208;
const timings = [
  [280, 110, 110, 140, 140, 320],
  [120, 120, 120, 120, 120, 120, 120, 220],
  [120, 120, 120, 120, 120, 120, 120, 220],
  [140, 140, 140, 280],
  [140, 140, 140, 140, 280],
  [140, 140, 140, 140, 140, 140, 140, 240],
  [150, 150, 150, 150, 150, 260],
  [120, 120, 120, 120, 120, 220],
  [150, 150, 150, 150, 150, 280],
];

function check(ok, message = '请使用完整的 PNG 或 WebP 图片') {
  if (!ok) throw Error(message);
}

// The studio may turn an opaque source into a sticker. Storage and the
// renderer always use spriteInfo, which still enforces the sprite contract.
export function pngWebpInfo(bytes, crc32) {
  check(bytes instanceof Uint8Array && bytes.length >= 24);
  check(bytes.length <= maxSpriteBytes, '请使用 8 MB 以内的图片');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (i) => String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]);
  const le24 = (i) => v.getUint16(i, true) | (bytes[i + 2] << 16);
  let width,
    height,
    mime,
    alpha = false,
    chunks = 0;

  if (v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a) {
    mime = 'image/png';
    let data = false,
      end = false;
    for (let i = 8; i < bytes.length; ) {
      check(i + 12 <= bytes.length && ++chunks <= 8192);
      const length = v.getUint32(i),
        type = tag(i + 4),
        start = i + 8,
        next = start + length + 4;
      check(next <= bytes.length && (i !== 8 || type === 'IHDR'));
      if (crc32) check(crc32(bytes.subarray(i + 4, next - 4)) === v.getUint32(next - 4));
      if (type === 'IHDR') {
        check(i === 8 && length === 13);
        width = v.getUint32(start);
        height = v.getUint32(start + 4);
        alpha = bytes[start + 9] === 4 || bytes[start + 9] === 6;
      } else if (type === 'tRNS') alpha = true;
      else if (type === 'IDAT' && length) data = true;
      else if (type === 'IEND') {
        check(!length && next === bytes.length);
        end = true;
      } else if (['acTL', 'fcTL', 'fdAT'].includes(type)) check(false, '动图请先导出为静态图或动作精灵图');
      i = next;
    }
    check(data && end);
  } else {
    check(tag(0) === 'RIFF' && tag(8) === 'WEBP' && v.getUint32(4, true) + 8 === bytes.length);
    mime = 'image/webp';
    let frameWidth, frameHeight;
    for (let i = 12; i < bytes.length; ) {
      check(i + 8 <= bytes.length && ++chunks <= 8192);
      const key = tag(i),
        length = v.getUint32(i + 4, true),
        start = i + 8,
        next = start + length + (length % 2);
      check(next <= bytes.length);
      if (key === 'VP8X') {
        check(i === 12 && length === 10 && !(bytes[start] & 2));
        width = le24(start + 4) + 1;
        height = le24(start + 7) + 1;
      } else if (key === 'ALPH') alpha = true;
      else if (key === 'VP8L') {
        check(!frameWidth && length >= 5 && bytes[start] === 47);
        const info = v.getUint32(start + 1, true);
        frameWidth = (info & 0x3fff) + 1;
        frameHeight = ((info >>> 14) & 0x3fff) + 1;
        alpha = !!(info & 0x10000000);
      } else if (key === 'VP8 ') {
        check(!frameWidth && length >= 10 && le24(start + 3) === 0x2a019d);
        frameWidth = v.getUint16(start + 6, true) & 0x3fff;
        frameHeight = v.getUint16(start + 8, true) & 0x3fff;
      } else check(key !== 'ANIM' && key !== 'ANMF', '动图请先导出为静态图或动作精灵图');
      i = next;
    }
    check(frameWidth && frameHeight && (!width || (frameWidth === width && frameHeight === height)));
    width = frameWidth;
    height = frameHeight;
  }
  const atlas = width === 8 * cellWidth && [9 * cellHeight, 11 * cellHeight].includes(height);
  check(width && height);
  return { width, height, mime, atlas, alpha };
}

export function spriteInfo(bytes, crc32) {
  const { width, height, mime, atlas, alpha } = pngWebpInfo(bytes, crc32);
  check(
    atlas || Math.max(width, height) <= 2048,
    '普通图片最长边不超过 2048 像素，精灵图请使用 1536 × 2288 或 1536 × 1872',
  );
  check(alpha, '请选择带透明背景的图片');
  return { width, height, mime, atlas };
}

function bounds(data, stride, left, top, width, height, atlas) {
  let x1 = left + width,
    x2 = -1,
    y1 = top + height,
    y2 = -1,
    clear = false;
  for (let y = top; y < top + height; y++) {
    let index = 4 * (y * stride + left) + 3;
    for (let x = left; x < left + width; x++, index += 4) {
      const alpha = data[index];
      if (alpha < 16) clear = true;
      if (alpha <= 88) continue;
      if (x < x1) x1 = x;
      if (x > x2) x2 = x;
      if (y < y1) y1 = y;
      y2 = y;
    }
  }
  check(x2 >= 0, atlas ? '精灵图中有空白动作帧，请补齐后重试' : '图片是空白的，请换一张');
  if (!clear) throw Object.assign(Error('请选择带透明背景的图片'), { code: 'OPAQUE_SPRITE' });
  return [x1, y1, x2 - x1 + 1, y2 - y1 + 1];
}

export async function decodeSprite(bytes, { thumbnail = false } = {}) {
  const info = spriteInfo(bytes);
  const { width, height, mime, atlas } = info;
  // Avoid URL-based loading, even for the preview in the settings window.
  const image = await createImageBitmap(new Blob([bytes], { type: mime })).catch(() => {
    throw Error('图片无法解码，请重新导出 PNG 或 WebP');
  });
  try {
    check(image.width === width && image.height === height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, width, height);
    canvas.width = canvas.height = 0;
    const crop = atlas ? [0, 0, cellWidth, cellHeight] : bounds(data, width, 0, 0, width, height, false);
    if (atlas)
      for (const [row, times] of timings.entries()) {
        for (let col = 0; col < times.length; col++) {
          bounds(data, width, col * cellWidth, row * cellHeight, cellWidth, cellHeight, true);
        }
      }
    if (!thumbnail) return { ...info, image, crop };
    // Explicitly downsample into a separate canvas so a gallery thumbnail
    // cannot retain the decoded atlas as a backing store.
    const scale = Math.min(1, cellHeight / Math.max(crop[2], crop[3]));
    canvas.width = Math.max(1, Math.round(crop[2] * scale));
    canvas.height = Math.max(1, Math.round(crop[3] * scale));
    const target = [0, 0, canvas.width, canvas.height];
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, ...crop, ...target);
    image.close();
    return { ...info, image: await createImageBitmap(canvas), thumbnail: true, crop: target };
  } catch (error) {
    image.close();
    throw error;
  }
}

// Most frames share their source bitmap. Assemble irregular atlas frames once
// at source resolution to avoid a seam during fractional desktop scaling.
export function artworkFrame(image, { crop, tiles }) {
  if (!tiles) return { image, crop };
  const [x, y, width, height] = crop;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  for (const [left, top, w, h] of tiles)
    ctx.drawImage(image, left, top, w, h, left - x, top - y, w, h);
  return { image: canvas, crop: [0, 0, width, height] };
}

function actionRow(status, dragging, effect) {
  if (status === 'waiting') return 6;
  if (status === 'failed') return 5;
  if (dragging) return dragging === 'left' || dragging === -1 ? 2 : 1;
  if (effect === 'pet') return 3;
  if (effect === 'feed') return 4;
  switch (status) {
    case 'working':
      return 7;
    case 'review':
      return 8;
    case 'passed':
    case 'delivered':
      return 4;
    case 'done':
      return 3;
    default:
      return 0;
  }
}
function frameAt(row, time) {
  const frames = timings[row];
  let ms = (time * 1000) % frames.reduce((sum, n) => sum + n, 0);
  for (let i = 0; i < frames.length; i++) {
    if (ms < frames[i]) return i;
    ms -= frames[i];
  }
  return 0;
}

// Small status pins stay outside the portrait's face. The same silhouettes
// work when motion is reduced and only one frame from an atlas is visible.
const pins = {
  working: ['#b2d8ff', 'M-14 -10H14V8H-14Z M-19 12H19 M-7 -4L-3 0 -7 4 M1 4H7'],
  waiting: ['#ffdb7a', 'M-8 -7C-8 -18 10 -18 9 -7Q9 -3 4 0Q0 2 0 6 M0 14V15'],
  failed: ['#ff9f87', 'M0 -14V3 M0 12V14'],
  review: ['#d7c8ff', 'M6 6L14 14 M8 -3A11 11 0 1 0 -14 -3A11 11 0 1 0 8 -3'],
  passed: ['#86e0bf', 'M-12 -1L-3 9 13 -10'],
  delivered: ['#a8e6ec', 'M-15 -10H15V10H-15Z M-15 -10L0 2 15 -10'],
  done: ['#ffe0a1', 'M-13 -2H-4L0 -14L4 -2H14L6 5L8 14L0 8L-8 14L-6 5Z'],
  sleep: ['#cad4ff', 'M4 -13A14 14 0 1 0 13 5Q-5 7 4 -13Z'],
  stopped: ['#e0e4ef', 'M-6 -10V10 M6 -10V10'],
  pet: ['#ffa9c0', 'M0 12C-29 -6 -9 -20 0 -9C9 -20 29 -6 0 12Z'],
  feed: ['#ffdd69', 'M0 -15Q3 -3 14 0Q3 3 0 15Q-3 3 -14 0Q-3 -3 0 -15Z'],
};
const paths = new Map();
function badge(c, status, x, y) {
  if (!Object.hasOwn(pins, status)) return;
  const [color, d] = pins[status];
  if (!paths.has(status)) paths.set(status, new Path2D(d));
  c.save();
  c.translate(x, y);
  c.rotate(0.09);
  c.lineJoin = c.lineCap = 'round';
  c.fillStyle = color;
  c.lineWidth = 3;
  c.strokeStyle = '#26365d';
  c.beginPath();
  c.moveTo(-25, -5);
  c.bezierCurveTo(-26, -32, 23, -36, 25, -6);
  c.bezierCurveTo(29, 12, 16, 27, 1, 25);
  c.bezierCurveTo(-20, 27, -28, 12, -25, -5);
  c.fill();
  c.stroke();
  c.lineWidth = status === 'failed' || status === 'waiting' ? 6 : 4;
  c.stroke(paths.get(status));
  c.restore();
}

export function drawSprite(
  c,
  sprite,
  { time = 0, status = 'idle', still = false, progress = 0, effect = '', stage = 0, dragging = false } = {},
) {
  const t = still ? 0 : time;
  const urgent = status === 'failed' || status === 'waiting';
  const activeEffect = still || urgent ? '' : effect;
  const pulse = activeEffect ? Math.sin(Math.PI * progress) : 0;
  const row = actionRow(status, dragging, activeEffect);
  const col = still || status === 'sleep' || status === 'stopped' ? 0 : frameAt(row, t);
  const crop =
    sprite.atlas && !sprite.thumbnail
      ? [col * cellWidth, row * cellHeight, cellWidth, cellHeight]
      : sprite.crop;
  const size = stage >= 2 ? 1 : stage === 1 ? 0.95 : 0.9;
  const scale = Math.min(222 / crop[2], 206 / crop[3]) * size;
  const width = crop[2] * scale,
    height = crop[3] * scale;
  const baseline = 136 + height * 0.45;
  let lift = 0;
  if (!still && !sprite.atlas) {
    if (status === 'passed' || status === 'delivered') lift = Math.max(0, Math.sin(t * 4)) * 11;
    else if (status !== 'stopped') lift = 2.5 * Math.sin(t * (status === 'sleep' ? 1 : 2.4));
    lift += pulse * 9;
  }
  c.save();
  c.fillStyle = '#29326324';
  c.beginPath();
  c.ellipse(160, baseline, Math.min(103, width * 0.46), 8, 0, 0, Math.PI * 2);
  c.fill();
  c.imageSmoothingQuality = 'high';
  c.drawImage(sprite.image, ...crop, 160 - width / 2, baseline - height - lift, width, height);
  const pin = activeEffect === 'feed' || activeEffect === 'pet' ? activeEffect : status;
  badge(
    c,
    pin,
    Math.min(279, 166 + width / 2),
    Math.max(34, baseline - height + 20) + (still ? 0 : Math.sin(t * 3.5) * 3),
  );
  c.restore();
}
