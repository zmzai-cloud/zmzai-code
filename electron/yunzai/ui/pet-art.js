// Hand-drawn vector paths from the approved 云崽 character and evolution boards.

const PI = Math.PI,
  TAU = 2 * PI,
  { sin, cos, abs, pow, sqrt, min, max } = Math;
const shadow = '#6675ad',
  cream = '#fffdf5',
  gold = '#d38723',
  pink = '#f79480',
  cool = '#584fc7';
const clamp = (n) => max(0, min(1, n)),
  ease = (x) => x * x * (3 - 2 * x);
// Keep the original cloud intact when opening a pre-gallery save. Trim extreme
// values only on the planes behind the eyes so custom colors stay recognizable.
const species = new Set([
  'cloud',
  'shiba',
  'bunny',
  'panda',
  'fox',
  'otter',
  'penguin',
  'dragon',
  'axolotl',
  'owl',
  'robot',
  'frog',
]);
const pigment = (value, fallback) =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;
function tint(color, target, amount) {
  const a = parseInt(color.slice(1), 16),
    b = parseInt(target.slice(1), 16);
  let result = 0;
  for (let shift = 16; shift >= 0; shift -= 8) {
    const u = (a >> shift) & 255,
      v = (b >> shift) & 255;
    result = (result << 8) | Math.round(u + (v - u) * amount);
  }
  return '#' + result.toString(16).padStart(6, '0');
}
function brightnessOf(color) {
  const v = parseInt(color.slice(1), 16);
  return ((v >> 16) * 0.21 + ((v >> 8) & 255) * 0.72 + (v & 255) * 0.07) / 255;
}
const paths = new Map();
function getPath(d) {
  if (typeof d !== 'string') return d;
  if (!paths.has(d)) paths.set(d, new Path2D(d));
  return paths.get(d);
}
let film;
function makePencil() {
  const a = document.createElement('canvas');
  a.width = a.height = 384;
  const c = a.getContext('2d');
  let s = 731260;
  const r = () => (s = (Math.imul(1664525, s) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 20000; i++) {
    let x = r() * 393 - 5,
      y = r() * 393 - 5,
      h = r() * 7;
    c.strokeStyle = r() < 0.48 ? 'rgba(255,255,249,.35)' : 'rgba(39,50,118,.074)';
    c.lineWidth = r() * 1.65;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + h, y - h * (0.45 + r() * 0.45));
    c.stroke();
  }
  return a;
}
const patterns = new WeakMap();
export function drawYun(ctx, stage, state, seconds, fx = {}) {
  const { outfit, primary, secondary, motion, minutes = 0, running = 1 } = fx;
  const design = fx.design;
  const anime = design?.style === 'anime';
  const ink = anime ? '#362444' : '#253564';
  const kind = species.has(design?.species) ? design.species : 'cloud';
  const coat = pigment(design?.body, cream);
  const trim = pigment(design?.accent, '#445591');
  const original = kind === 'cloud' && coat === cream && trim === '#445591';
  const brightness = brightnessOf(coat);
  const light = tint(coat, cream, 0.34);
  const shade = tint(coat, ink, 0.24);
  const faceColor = brightness < 0.62 ? tint(coat, cream, (0.62 - brightness) / (1 - brightness)) : coat;
  const accent = tint(trim, ink, 0.12);
  const patch = tint(trim, ink, 0.33);
  // A hard terminator between two soft color ramps gives the anime coat
  // a clean cel shadow, including when users pick a very light body color.
  function cel(color, radius = 54) {
    const q = c.createLinearGradient(-radius * 0.4, -radius, radius * 0.2, radius);
    q.addColorStop(0, tint(color, '#fff4dc', 0.37));
    q.addColorStop(0.77, color);
    q.addColorStop(0.771, tint(color, '#8366cf', 0.24));
    q.addColorStop(1, tint(color, '#7066bf', 0.38));
    return q;
  }
  const fur = () => (anime ? cel(coat) : grad(-18, -54, 0, 52, light, coat, shade));
  const cheek = () =>
    anime
      ? cel(faceColor)
      : grad(0, -30, 0, 55, tint(faceColor, cream, 0.26), faceColor, tint(faceColor, ink, 0.115));
  const contrast = brightnessOf(trim) < 0.54 ? '#fff9e7' : ink;
  const bird = kind === 'penguin' || kind === 'owl';
  const machine = kind === 'robot';
  const dog = kind === 'shiba' || kind === 'fox';
  const t = seconds || 0,
    c = ctx,
    baby = stage === 0,
    pro = stage === 2,
    work = state === 'work',
    ask = state === 'ask',
    done = state === 'done',
    fix = state === 'fix',
    sleep = state === 'sleep',
    idle = state === 'idle';
  const pat = clamp(fx.pat || 0),
    feed = clamp(fx.feed || 0),
    love = sin(PI * pat),
    yum = sin(PI * feed);
  const wave = sin(t * 2.9),
    slow = sin(t * 2.1),
    beat = sin(t * 11.7),
    breath = sin(t * 2.35);
  if (!anime && !patterns.has(c)) patterns.set(c, c.createPattern(film || (film = makePencil()), 'repeat'));
  const grain = patterns.get(c);
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  function local(x, y, r, sx, sy, f) {
    c.save();
    c.translate(x, y);
    if (r) c.rotate(r);
    if (sx !== 1 || sy !== 1) c.scale(sx, sy);
    f();
    c.restore();
  }
  function at(x, y, r, f) {
    local(x, y, r, 1, 1, f);
  }
  function fade(a, f) {
    c.save();
    c.globalAlpha *= clamp(a);
    f();
    c.restore();
  }
  function grad(x, y, xx, yy, ...cols) {
    const q = c.createLinearGradient(x, y, xx, yy);
    cols.forEach((col, i) => q.addColorStop(i / (cols.length - 1), col));
    return q;
  }
  function shape(d, fill = null, w = 3.9, color = ink, tex = true) {
    const q = getPath(d);
    if (fill) {
      c.fillStyle = fill;
      c.fill(q);
      if (tex && !anime) {
        const alpha = c.globalAlpha;
        if (!original) c.globalAlpha *= 0.55;
        c.fillStyle = grain;
        c.fill(q);
        c.globalAlpha = alpha;
      }
    }
    if (w > 0) {
      c.strokeStyle = color;
      c.lineWidth = anime ? w * 0.82 : w;
      c.stroke(q);
      if (!anime && w >= 3.4) {
        c.save();
        c.translate(-0.65, 0.72);
        c.lineWidth = w * 0.62;
        c.globalAlpha *= 0.49;
        c.stroke(q);
        c.restore();
        c.strokeStyle = grain;
        c.lineWidth = w + 0.5;
        c.stroke(q);
      }
    }
  }
  function line(d, col = ink, w = 3) {
    shape(d, null, w, col);
  }
  function el(x, y, a, b, fill, w = 0, col = ink, r = 0, tex = false) {
    const p = new Path2D();
    p.ellipse(x, y, a, b, r, 0, TAU);
    shape(p, fill, w, col, tex);
  }
  function seg(x, y, u, v, col, w) {
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(u, v);
    c.strokeStyle = col;
    c.lineWidth = w;
    c.stroke();
  }
  function star(x, y, size, ang = 0, hot = false) {
    if (size < 0.5) return;
    local(x, y, ang, size / 20, size / 20, () => {
      if (hot) {
        c.shadowColor = '#ffbd38';
        c.shadowBlur = 8;
      }
      shape(
        'M-2 -18 Q0 -23 2 -18 Q5 -6 9 -5 L18 -2 Q23 0 18 2 Q6 5 5 9 L2 18 Q0 23 -2 18 Q-5 6 -9 5 L-18 2 Q-23 0 -18 -2 Q-6 -5 -5 -9Z',
        grad(0, -15, 3, 18, '#fffbb1', '#ffdf64', '#ffb633'),
        size < 8 ? 4.1 : 2.9,
        gold
      );
      c.shadowBlur = 0;
      line('M-8 -2 Q-3 -3 -2 -9', '#ffffe9', 3);
    });
  }
  function heart(x, y, a, r) {
    local(x, y, r, a / 10, a / 10, () => {
      shape('M0 9 C-3 7 -13 0 -10 -6 Q-6 -13 0 -6 Q7 -13 10 -6 C13 0 4 6 0 9Z', '#ff8b88', 1.9, '#b24b61');
      line('M-7 -4 Q-6 -7 -4 -6', '#ffe3be', 1.8);
    });
  }
  const white = () =>
    anime ? cel(coat) : original ? grad(-24, -53, 4, 54, '#fffef6', '#fffefb', '#fffdf8', '#e4ebff') : fur();
  function ambient(x, y, scale) {
    local(x, y, 0, scale, scale, () => {
      [
        [-92, -21, 6],
        [88, -56, 8],
        [100, -32, 4],
      ].forEach(([xx, yy, s], i) => {
        const k = 0.55 + 0.43 * sin(4 * t + i * 2.1);
        fade(0.5 + k * 0.6, () => star(xx, yy - 3 * sin(t + i), s * (0.5 + 0.7 * k), i * 0.28));
      });
    });
  }
  function tail() {
    if (kind === 'fox') {
      shape('M6 17C-69 31 -93 -20 -63 -68Q-53 -39 -26 -32Q-3 -25 6 17Z', fur(), 4.1);
      shape(
        'M-63 -65Q-58 -48 -44 -42L-57 -39L-48 -28L-62 -30L-63 -19L-72 -27Q-73 -50 -63 -65Z',
        cream,
        2,
        patch
      );
      line('M-60 -14Q-49 1 -28 2', light, 4);
    } else if (kind === 'otter') {
      shape('M3 20Q-49 33 -77 -15Q-84 -29 -68 -26Q-17 -6 9 -11Z', grad(0, -19, 0, 20, coat, trim), 4);
      line('M-65 -18Q-47 -4 -26 -2', light, 3);
    } else if (kind === 'panda' || kind === 'bunny') {
      const color = kind === 'panda' ? accent : light;
      shape(
        'M-16 11 Q-34 25 -45 7 Q-63 -2 -51 -16 Q-50 -30 -32 -26 Q-19 -35 -8 -22 Q5 -26 6 -11Z',
        color,
        3.4
      );
      line('M-45 -7 Q-47 -17 -36 -17', cream, 3.4);
    } else if (kind === 'dragon') {
      shape('M-68 -32L-76 -49L-52 -42L-39 -61L-28 -34L-16 -46L-10 -13Z', trim, 3.3);
      shape('M4 28 C-44 32 -94 -9 -66 -35 Q-50 -48 -39 -31Q-35 -20 -43 -17 Q-36 -7 -2 -9Z', fur(), 4);
      line('M-58 -21Q-53 8 -21 12', '#fff5b4', 6);
      star(-62, -52, 12, 0.1, true);
    } else if (kind === 'axolotl') {
      shape('M4 27 Q-43 24 -57 4 Q-84 -23 -64 -51 Q-48 -33 -32 -35 Q-4 -26 4 27Z', trim, 4);
      shape('M-60 -25 Q-52 -11 -42 -13 Q-22 -12 8 1 L10 17 Q-55 21 -60 -25Z', light, 0);
    } else if (machine) {
      line('M1 11C-36 23 -63 11 -56 -27', ink, 7);
      at(-54, -30, 0.18 - 0.15 * wave, () => {
        shape('M-9 0V-24M8 0V-24', null, 5);
        shape('M-17 -10H17V2Q17 18 0 18Q-17 19 -17 2Z', trim, 3.6);
        line('M-11 -3H11', contrast, 4);
      });
    } else if (bird) {
      shape('M8 10Q-50 33 -65 -9Q-70 -24 -53 -15Q-60 -39 -21 -20Z', trim, 4);
      line('M-52 -9 Q-46 0 -34 2', light, 3);
    } else if (kind === 'frog') {
      shape('M-41 18 C-71 9 -61 -36 -16 -28 Q-9 -22 17 -29 Q33 8 -41 18Z', accent, 3.9);
      line('M-30 -9L-52 3 M-32 -9L-35 13', light, 2.2);
      at(-44, -24, 0.1 * wave, () => {
        shape('M-16 -3Q-24 -22 -5 -12Q0 -31 6 -12Q22 -21 17 -4Q0 10 -16 -3Z', '#ff9bac', 3.2);
        el(0, -6, 5, 5, '#ffda52');
      });
    }
  }
  function comet(x, y, q) {
    at(x, y, q, () => {
      if (kind !== 'cloud' && kind !== 'shiba') return tail();
      shape(
        'M4 18 C-26 25 -43 5 -64 -8 C-79 -21 -75 -47 -57 -56 C-40 -65 -16 -57 -11 -40 C-5 -21 -23 -9 -35 -15 Q-23 1 6 -2Z',
        original
          ? grad(-26, -58, -58, 10, '#d2daff', '#94a5ff', '#6a7be9')
          : grad(-26, -58, -58, 10, light, kind === 'cloud' ? trim : coat, shade),
        4
      );
      line('M-35 -15 C-47 -18 -44 -37 -34 -39 Q-28 -41 -25 -35', ink, 3.4);
      line('M-63 -31 Q-60 -50 -42 -49', '#f1efff', 4.8);
      line('M-55 -12 Q-47 -6 -40 -3', '#cbd6ff', 3);
      star(-54, -55, 13 + sin(t * 4) * 1.5, -0.28 + sin(t * 2) * 0.08, true);
    });
  }
  function limb() {
    if (anime) return cel(kind === 'panda' || bird ? trim : dog || kind === 'otter' ? cream : coat, 16);
    if (kind === 'panda' || bird) return grad(0, -15, 4, 14, trim, patch);
    if (dog || kind === 'otter') return grad(0, -16, 0, 14, light, cream);
    return grad(0, -15, 0, 15, light, coat, shade);
  }
  function paw(x, y, r = 0, a = 1, pads = false) {
    local(x, y, r, a, a, () => {
      el(
        0,
        0,
        16,
        14,
        original && !anime ? grad(0, -13, 0, 17, '#fffef6', '#fffef7', '#d3dffb') : limb(),
        3.4,
        ink,
        0,
        true
      );
      if (machine) {
        el(0, 0, 7, 7, accent, 2, ink);
        el(0, 0, 3.8, 3.8, '#a7f5ff');
      } else if (pads) {
        el(0, 3, 6, 4.5, pink);
        for (let i = -1; i <= 1; i++) el(i * 6, -4 + abs(i) * 2.2, 2.1, 2.6, '#ffac9e');
      } else {
        line('M3 10 Q3 7 5 6 M9 8 Q9 6 11 5', '#929aca', 1.8);
      }
    });
  }
  function foot(x, y, rot) {
    at(x, y, rot, () => {
      if (bird) {
        shape('M-14 -9 Q-4 -19 13 -8 Q29 16 9 12 Q-1 24 -9 13 Q-30 15 -14 -9Z', '#ffbb5e', 3.5);
        return;
      }
      if (machine) {
        shape('M-19 -6 Q-21 -18 -8 -18H10Q18 -18 18 -9V12 Q19 20 11 20H-9Q-19 20 -19 12Z', limb(), 3.6);
        line('M-10 -4H10M-10 7H10', trim, 4);
        return;
      }
      el(
        0,
        0,
        19,
        22,
        original && !anime ? grad(0, -17, 0, 18, cream, '#fdfcff', '#dce4ff') : limb(),
        3.8,
        ink,
        0,
        true
      );
      el(0, 5, 8, 6.8, '#ffa59c');
      for (let j = -1; j <= 1; j++) el(9 * j, -8 + abs(j) * 3, 3.4, 4.3, '#ffb0a0', 0, ink, j * 0.24);
    });
  }
  function cloud() {
    shape(
      'M61 216 Q47 203 64 195 Q60 180 84 181 C91 164 118 168 126 183 Q145 172 160 191 Q176 177 194 189 Q203 167 222 182 Q243 177 248 196 Q266 199 258 212 Q253 223 231 221 Q218 234 203 225 Q186 236 164 225 Q141 235 124 225 Q104 237 85 224 Q64 229 61 216Z',
      grad(128, 182, 128, 230, '#fffef5', '#eff6ff', '#acc6ff'),
      3.5,
      '#7697ce'
    );
    line('M72 210 Q69 197 83 197 Q87 187 97 189 M197 208 Q199 193 214 198 Q220 191 230 195', '#fff', 5);
  }
  function pillow() {
    shape(
      'M42 207 Q28 195 44 183 Q65 165 135 166 Q210 163 249 182 Q274 191 262 208 C248 231 195 228 150 232 Q64 233 42 207Z',
      grad(130, 174, 133, 229, '#9baeff', '#7d8cf2', '#5364cc'),
      4
    );
    line('M43 195 Q65 212 114 215 M203 213 Q239 208 253 198', '#bdcaff', 3);
    line('M69 210 Q80 211 89 218 M218 210 L210 218', '#3f52b9', 2.3);
    star(92, 214, 7, 0.26);
    star(205, 219, 6, -0.15);
  }
  function constell() {
    const dots = [
      [56, 68, 7],
      [89, 47, 8],
      [130, 52, 6],
      [168, 28, 10],
      [207, 44, 7],
      [239, 33, 6],
      [266, 60, 7],
    ];
    for (let i = 0; i < dots.length; i++) {
      let [x, y, a] = dots[i];
      y += sin(t * 1.75 + i * 0.74) * 2.5;
      if (i) {
        let [l, h] = dots[i - 1];
        h += sin(t * 1.75 + (i - 1) * 0.74) * 2.5;
        seg(l, h, x, y, '#e5a84e', 1.6);
      }
    }
    dots.forEach(([x, y, a], i) =>
      star(x, y + sin(t * 1.75 + i * 0.74) * 2.5, a * (1 + 0.22 * sin(3.8 * t + i)), sin(i) * 0.23, true)
    );
  }
  function scarf(cx, cy) {
    at(cx, cy, 0, () => {
      at(-31, 1, -0.17 * wave, () => {
        shape(
          'M4 0 Q-23 -14 -36 -6 L-27 1 L-36 11 Q-17 15 -3 7 L-3 5 Q-16 15 -15 27 Q-2 24 7 6 Z',
          grad(-13, -10, -15, 19, '#738dff', '#465cd9'),
          3.3
        );
        line('M-25 -2 Q-16 -4 -8 1', '#a7c2ff', 2.6);
      });
      shape(
        'M-42 -10 Q-9 3 41 -10 Q47 2 36 9 Q19 16 6 28 Q2 31 -2 27 Q-24 13 -41 7 Q-47 -1 -42 -10Z',
        grad(-20, 0, 39, 13, '#475bd6', '#708cff', '#4055c4'),
        3.6
      );
      line('M-31 2 Q-19 7 -11 7', '#adbeff', 2.8);
      star(6, 12, 9, 0, true);
      if (pro) {
        el(34, 10, 7, 8, '#ffcf58', 2.2, '#82522b');
        line('M30 11 L38 11 M34 12 L34 16', '#805333', 1.7);
      }
    });
  }
  function helmet() {
    shape(
      'M-58 -31 C-58 -59 -41 -74 -7 -75 Q37 -81 55 -38 L57 -25 L-54 -22Z',
      grad(0, -75, 2, -23, '#ffe994', '#ffcb52', '#f4a529'),
      3.8
    );
    shape('M-15 -56 L-14 -74 Q-4 -81 7 -77 L9 -56', '#ffda5b', 3);
    line('M-42 -47 Q-38 -57 -29 -60', '#fff5bf', 5.5);
    shape(
      'M-58 -37 Q-11 -44 59 -35 Q71 -34 68 -24 Q67 -19 56 -20 Q-3 -25 -57 -21 C-70 -19 -74 -34 -58 -37Z',
      '#ffd561',
      3.7
    );
    shape('M-13 -47 L0 -53 L14 -47 L13 -31 Q2 -19 -11 -31Z', '#556de0', 2.9);
    star(1, -38, 8, 0);
  }
  // Origin at the center of the head. The same anchor carries the glasses,
  // work helmet and costume through every posture and evolution.
  function pair(draw) {
    for (const j of [-1, 1]) local(0, 0, 0, j, 1, () => draw(j));
  }
  function head() {
    if (kind === 'cloud') return cloudHead();
    const w = 4.4;
    const flick = sleep ? 0 : 0.06 * wave + 0.19 * love;
    const rim = '#fffdf092';
    const snow = '#fffae9';
    if (kind === 'shiba') {
      pair((j) =>
        at(46, -33, flick * j, () => {
          shape('M-30 -2 Q-18 -29 0 -41 C6 -45 11 -43 14 -35 Q23 -11 15 12 Z', fur(), 4);
          shape('M-13 -5 Q-6 -22 5 -28 Q12 -15 8 2Z', trim, 2.2, patch);
        })
      );
      shape(
        'M-61 -19 Q-54 -49 -28 -52 Q11 -61 44 -44 Q58 -37 63 -15 Q89 11 68 32 Q46 54 1 55 Q-44 56 -67 34 Q-90 12 -61 -19Z',
        cheek(),
        w
      );
      shape('M-72 4 Q-48 19 -28 13 Q0 -5 28 13 Q48 19 72 4 Q73 46 1 51 Q-73 47 -72 4Z', snow, 0);
      pair(() => {
        el(32, -17, 10, 5, snow, 0, ink, 0.21);
        line('M55 -3L62 -7M57 4L66 0', accent, 2.8);
      });
      line('M-49 -31 Q-40 -45 -19 -45', rim, 4);
    } else if (kind === 'bunny') {
      const fold = !baby && done ? 0.24 : fx.look ? 0.13 : 0;
      pair((j) =>
        local(28, -34, (j === 1 ? 0.36 + flick : -0.08 - flick) + fold, 1, 1 - fold, () => {
          shape('M-18 10 C-29 -38 -5 -80 11 -63 C27 -47 24 -16 14 10Z', cheek(), 4);
          shape('M-7 1 Q-11 -39 5 -51 Q17 -33 6 -3Z', trim, 0);
          line('M1 -38L6 -44', rim, 3);
        })
      );
      shape(
        'M-60 -6 Q-56 -50 -13 -50 Q-8 -60 0 -51 Q13 -57 13 -50 Q58 -48 60 -6 C88 20 60 54 22 51 Q0 57 -22 51 C-65 55 -87 19 -60 -6Z',
        cheek(),
        w
      );
      pair(() => line('M52 34 Q56 29 56 25 M47 32 L50 26', accent, 2.3));
      line('M-48 -19Q-44 -30 -33 -34', rim, 4.2);
    } else if (kind === 'panda') {
      pair((j) =>
        at(52, -43, j * flick, () => {
          el(0, 0, 25, 23, accent, 4, ink, 0.23, true);
          el(1, 2, 14, 13, patch);
          line('M0 -16Q9 -17 15 -8', rim, 2.7);
        })
      );
      shape('M-70 -4 C-64 -46 -35 -58 0 -58 C38 -58 66 -43 71 -4 Q82 50 1 55 Q-82 51 -70 -4Z', cheek(), w);
      pair(() => el(30, 9, 21, 26, accent, 2.8, patch, -0.68, true));
      el(0, 23, 20, 14, tint(faceColor, cream, 0.76));
      line('M-47 -30 Q-34 -44 -18 -45', rim, 4);
    } else if (kind === 'fox') {
      pair((j) =>
        at(48, -29, 0.11 + j * flick, () => {
          shape('M-35 -2 Q-12 -40 26 -51 Q35 -52 34 -43 Q34 -8 11 20Z', fur(), w);
          shape('M-10 -26 Q9 -44 27 -48 Q34 -51 31 -30 L22 -14 L19 -26 L6 -15 L9 -27Z', patch, 0);
          shape('M-8 -9 Q6 -20 20 -29 Q19 -11 7 6Z', snow, 2.2, accent);
        })
      );
      shape(
        'M-59 -19 Q-46 -48 -14 -48 L-21 -59 Q-9 -59 1 -50 L13 -57 L12 -48 Q47 -46 59 -19 L77 0 L68 1 L85 14 L72 18 L76 28 Q53 28 24 48 Q-1 65 -26 47 Q-55 27 -78 28 L-73 17 L-85 14 L-68 1 L-77 0Z',
        cheek(),
        w
      );
      shape(
        'M-67 5 Q-35 23 -16 13 Q0 0 16 13 Q35 23 67 5 L61 13 L76 14 L60 20 L67 24 Q52 22 23 44 Q0 61 -24 43 Q-52 24 -67 24 L-60 20 L-76 14 L-61 13Z',
        snow,
        0
      );
      pair(() => line('M25 -12L38 -20 M43 -4L50 -8', snow, 4.3));
    } else if (kind === 'otter') {
      pair((j) =>
        at(60, -23, j * flick, () => {
          el(0, 0, 17, 17, coat, 4, ink, 0.2, true);
          el(0, 0, 10, 10, trim);
        })
      );
      shape(
        'M-71 0 C-66 -39 -36 -50 -6 -50 L-14 -59 L5 -51 Q24 -58 21 -47 Q63 -40 71 1 C81 68 -79 71 -71 0Z',
        cheek(),
        w
      );
      shape('M-63 15Q-38 28 -25 13Q-7 -2 0 7 Q10 0 26 13 Q35 25 63 16 Q53 48 0 48 Q-56 48 -63 15Z', snow, 0);
      pair(() => {
        line('M47 14L81 5 M45 20 L78 23 M44 25L67 35', patch, 2.7);
        el(29, 17, 2, 2, patch);
        el(33, 22, 1.6, 1.6, patch);
      });
      line('M-48 -22 Q-37 -38 -20 -37', rim, 4);
    } else if (kind === 'penguin') {
      shape(
        'M-68 13 C-66 -31 -45 -55 -10 -55 Q-16 -68 -31 -66 Q-15 -77 0 -60 Q11 -76 25 -70 Q15 -65 14 -55 Q67 -43 68 14 C67 69 -66 70 -68 13Z',
        fur(),
        w
      );
      shape(
        'M-56 17 C-59 -22 -22 -44 0 -18 C24 -45 61 -18 56 17 Q53 50 1 53 Q-49 51 -56 17Z',
        snow,
        3,
        accent
      );
      pair(() => line('M44 -29Q54 -19 56 -9', accent, 4.6));
      line('M-49 -20 Q-40 -40 -20 -42', rim, 4);
    } else if (kind === 'dragon') {
      pair((j) => {
        at(50, -33, 0.15 + j * flick, () => {
          shape(
            'M-15 1 Q-26 -25 -12 -36 L-8 -48 Q-2 -57 2 -42 L3 -31 Q20 -42 22 -34 Q23 -26 8 -19 Q2 -11 11 2Z',
            '#ffd47a',
            3.8
          );
          line('M-14 -24L4 -17 M-15 -13 L5 -6', '#b27a45', 2.4);
        });
        at(59, -9, -0.4 + flick, () => {
          shape('M-9 -16 Q16 -32 36 -22 Q20 -16 32 0 Q18 -3 18 14 Q6 10 -8 22Z', trim, 3.8);
          line('M-5 -7L22 -17 M-6 -4L20 -5', light, 2.4);
        });
      });
      shape(
        'M-66 -2 Q-57 -50 -17 -48 L-13 -55 Q0 -77 10 -53 L12 -47 C53 -47 65 -19 68 2 C80 74 -87 71 -66 -2Z',
        cheek(),
        w
      );
      shape('M-13 -47 Q0 -79 11 -46 Q0 -38 -13 -47Z', trim, 2.8, patch);
      pair(() => {
        el(32, -20, 8, 4.5, accent, 0, ink, 0.36);
        el(44, -14, 4.3, 3, trim, 0, ink, 0.56);
      });
      shape('M-37 22 C-37 -3 37 -2 37 21 Q36 46 1 46 Q-35 47 -37 22Z', '#fff2c9', 2.4, shade);
      pair(() => el(10, 13, 2.5, 2.1, patch));
    } else if (kind === 'axolotl') {
      pair((j) => {
        for (const n of [-1, 0, 1])
          at(51, 2, n * 0.79 - 0.26 + 0.09 * sin(t * 3 + n + j), () => {
            shape('M-6 -13 C10 -8 26 -19 42 -13 Q57 -3 43 9 Q31 16 17 9 Q7 7 -5 13Z', trim, 3.9);
            line('M8 0Q20 -4 38 -1 M29 -1L33 -7 M22 -1L28 6', light, 3.1);
          });
      });
      shape('M-63 2 Q-58 -50 1 -47 C59 -49 80 6 54 31 Q40 49 0 49 Q-68 48 -63 2Z', cheek(), w);
      pair(() => {
        el(30, -21, 4.5, 3.3, trim);
        el(43, -14, 3, 2.7, trim);
      });
      line('M-47 -17 Q-40 -29 -24 -32', rim, 4.4);
    } else if (kind === 'owl') {
      shape(
        'M-68 -2 Q-58 -22 -77 -62 Q-54 -60 -33 -47 Q-8 -57 11 -50 Q25 -62 37 -48 L78 -64 Q58 -36 68 -5 Q86 48 0 57 Q-78 54 -68 -2Z',
        fur(),
        w
      );
      pair(() => {
        shape('M11 -24 Q28 -47 68 -55 Q55 -41 57 -20 L33 -7Z', trim, 2.5, accent);
        line('M22 -22L58 -45', light, 3.4);
      });
      shape(
        'M0 -13 C-24 -42 -63 -24 -61 8 Q-60 43 0 52 Q60 43 61 8 C63 -24 23 -42 0 -13Z',
        snow,
        3.4,
        accent
      );
      pair(() => el(29, 5, 22, 23, tint(coat, cream, 0.75), 3.5, accent, 0, true));
    } else if (machine) {
      const bob = sleep ? 0 : 0.08 * wave;
      at(0, -47, bob, () => {
        seg(0, 0, 0, -23, ink, 5);
        el(0, -25, 9, 9, trim, 3.6);
        el(-2, -28, 2.5, 2.5, cream);
      });
      pair(() => {
        shape('M56 -19 H76 Q87 -19 87 -7V21 Q87 34 76 34H56Z', trim, w);
        line('M77 -7V17', contrast, 3.4);
      });
      shape('M-72 -18 Q-72 -52 -40 -52H39 Q72 -52 72 -20V25 Q72 53 37 53H-36 Q-72 53 -72 25Z', fur(), w);
      shape(
        'M-58 -3 Q-58 -23 -36 -23 H35 Q58 -23 58 -3V17 Q58 37 38 37 H-37 Q-58 37 -58 16Z',
        '#202e54',
        3.8,
        accent
      );
      line('M-60 -23Q-56 -40 -35 -40', rim, 4.4);
      line('M-40 -13H-16 M19 -13H31', '#485b88', 3.5);
      pair(() => line('M40 44H48', accent, 3));
    } else if (kind === 'frog') {
      shape(
        'M-64 -5 C-76 -40 -52 -66 -22 -51 L-13 -45 L13 -45 Q33 -61 55 -48 Q75 -36 65 -4 C100 54 17 54 0 54 Q-98 53 -64 -5Z',
        cheek(),
        w
      );
      pair(() => {
        el(34, -13, 22, 25, snow, 3.4, patch, 0, true);
        el(55, 26, 4, 3, trim);
        el(45, 31, 3.5, 2.5, accent);
      });
      shape('M-57 33 Q3 17 56 33 Q39 51 0 50 Q-37 51 -57 33Z', tint(coat, cream, 0.71), 0);
      line('M-54 -35 Q-48 -44 -42 -43', rim, 4);
    }
  }
  function emblem() {
    if (!design?.mark || design.mark === 'none') return;
    const y = kind === 'frog' ? -22 : bird ? -32 : machine ? -36 : -29;
    at(0, y, 0, () => {
      switch (design.mark) {
        case 'moon':
          shape('M-1 -11C-5 -3 1 4 10 2 C7 13 -7 12 -10 3 Q-13 -7 -1 -11Z', '#ffe27b', 2.3, '#ad6737');
          break;
        case 'leaf':
          shape('M-4 9 Q-15 -10 10 -11 Q11 9 -4 9Z', '#9fe7aa', 2.5, '#245b53');
          line('M-7 10L4 -3', '#245b53', 2.5);
          break;
        case 'star':
          star(0, 0, 14);
          break;
        case 'heart':
          heart(0, 0, 11, 0.06);
          break;
        case 'dots':
          for (const i of [-1, 0, 1])
            el(i * 12, i === 0 ? -3 : 2, i === 0 ? 5.5 : 3.5, i === 0 ? 5.5 : 3.5, trim, 2, contrast);
          break;
      }
    });
  }
  function smile(shut) {
    if (bird) {
      shape('M-10 4 Q0 -3 10 4 Q8 10 0 15 Q-8 10 -10 4Z', '#ffb84e', 2.8, ink);
      if (shut) line('M-6 6Q0 9 6 6', ink, 2.5);
    } else if (dog || kind === 'otter' || kind === 'panda') {
      el(0, 4, kind === 'otter' ? 11 : 8, 5.8, ink);
      el(-2, 2, 3.5, 1.4, '#8798c3');
      if (shut && !sleep) shape('M-6 14 L6 14 Q8 28 0 28 Q-7 28 -6 14Z', '#fc8485', 2.6);
      line('M-13 11 Q-6 20 0 10 Q6 20 13 11', ink, 3.5);
    } else if (kind === 'bunny') {
      el(0, 5, 4.2, 3.2, pink, 1.8);
      if (!sleep) shape('M-5 13L4 13L3 20L-4 20Z', cream, 2.1);
      line('M-9 11 Q-6 16 0 8 Q6 16 9 11', ink, 3.1);
    } else if (kind === 'dragon') {
      if (!sleep) shape('M-16 15L-6 17L-11 24Z M15 15L6 17L11 24Z', cream, 1.8);
      line('M-19 12 Q0 22 19 12', ink, 3.6);
    } else if (machine) {
      line('M-9 9 Q0 19 9 9', '#afecff', 3.6);
    } else if (kind === 'axolotl' || kind === 'frog') {
      line('M-18 8Q0 24 18 8', ink, 3.8);
    }
  }
  function cloudHead() {
    for (let j of [-1, 1]) {
      local(
        j * 46,
        -34,
        j * (0.05 + pow(max(0, sin(2.75 * t + 1.4 * j)), 14) * 0.19) + 0.1 * love,
        j,
        1,
        () => {
          shape(
            'M-26 -4 Q-17 -28 0 -36 C9 -42 12 -36 15 -29 Q23 -9 19 12Z',
            original
              ? grad(0, -33, 5, 4, '#38487b', '#445591', '#28355e')
              : grad(0, -33, 5, 4, accent, trim, patch),
            4.1
          );
          shape('M-13 -6 Q-3 -23 5 -26 Q11 -18 11 -2Z', '#ffb6a1', 2.1, ink);
          line('M-7 -20 L0 -27', '#8899c8', 2.7);
        }
      );
    }
    shape(
      'M-64 -13 C-70 -31 -53 -47 -36 -44 C-30 -55 -14 -60 -2 -54 C12 -64 32 -54 36 -43 C53 -48 70 -30 65 -13 C82 -8 86 12 76 22 C81 39 62 52 45 49 C35 60 11 58 1 55 Q-23 62 -43 49 C-64 54 -83 39 -77 23 C-90 13 -82 -8 -64 -13 Z',
      original ? white() : cheek(),
      4.4
    );
    shape(
      'M-73 23 Q-65 39 -47 38 Q-32 51 -10 47 Q5 53 21 46 Q40 49 46 41 Q68 43 74 23 Q70 48 46 46 Q34 56 9 53 Q-24 59 -42 46 Q-69 51 -73 23Z',
      '#c8d6fc99',
      0
    );
    line('M-65 -11 Q-56 -18 -50 -16 M65 -13 Q61 -18 55 -16 M-36 -42 Q-31 -40 -30 -37', '#9baddc', 2.3);
    line('M-56 -24 Q-54 -35 -43 -36 M-77 10 Q-77 2 -70 0', '#fff', 3.6);
  }
  function animeFringe() {
    if (['cap', 'train', 'aurora'].includes(outfit)) return;
    if (!machine && kind !== 'penguin' && kind !== 'dragon') {
      // Keep the short front locks above the user's forehead decoration.
      const y = kind === 'axolotl' ? -43 : -48;
      const width = kind === 'frog' ? 0.64 : design.mark && design.mark !== 'none' ? 0.78 : 1;
      local(1, y, 0, width, width, () => {
        const hair = tint(faceColor, trim, 0.13);
        at(0, -4, 0.13 * wave + 0.08 * love, () => {
          shape('M-6 4C-7 -21 13 -35 27 -20C11 -27 7 -8 4 5Z', hair, 2.9);
          line('M0 -9Q3 -16 10 -20', '#ffffffd9', 2.6);
        });
        shape(
          'M-34 7Q-8 -15 20 -1Q29 2 35 20L16 13L21 24Q8 22 0 12Q-9 27 -32 22L-21 15L-37 18Z',
          '#7763a44a',
          0
        );
        shape(
          'M-37 8Q-8 -19 18 -6Q32 1 35 13Q25 11 16 6L20 17Q5 15 -1 5Q-9 19 -29 18L-20 8L-37 12',
          hair,
          2.8
        );
        shape('M-20 -1L-8 -4L-11 1L-23 4Z M-5 -5L2 -5L-1 0L-8 1Z', '#ffffffcf', 0);
      });
    }
    if (primary === '念旧' || secondary === '念旧') return;
    // Attach ornaments to the same anchor on the moving head. Leave room for
    // the original personality badges and the user's chosen forehead mark.
    at(50, kind === 'frog' ? -45 : -37, 0.48 + wave * 0.045, () => {
      if (kind === 'frog' || kind === 'axolotl' || kind === 'shiba') {
        for (let i = 0; i < 5; i++) {
          at(0, 0, (i * TAU) / 5, () => {
            const petal = grad(0, -20, 0, -2, '#ffe4ef', '#ff6798');
            shape('M0 2Q-15 -14 -6 -21L0 -17L5 -21Q15 -15 0 2Z', petal, 2.7, '#862e57');
            line('M0 -4L-1 -10', '#e62d69', 2);
          });
        }
        el(0, 0, 6, 6, '#ffcd4c', 2.4, '#a44a29');
        el(-2, -2, 2, 2, '#fff');
        return;
      }
      if (kind === 'panda') {
        shape('M-5 5Q-30 -1 -24 -25Q-3 -21 -5 5Z', '#80e47d', 3, '#1c5341');
        shape('M-3 4Q-5 -19 19 -25Q20 -2 -3 4Z', '#c2ef72', 3, '#1c5341');
        shape('M-5 5Q9 -10 31 1Q19 16 -5 5Z', '#47ce8e', 3, '#1c5341');
        line('M-16 -14L-3 5L10 -14 M-2 5L18 2', '#297358', 2.2);
        el(-5, 6, 6.5, 6.5, '#ffcc51', 2.6, '#7d492a');
        el(-7, 4, 2, 2, '#fff');
        return;
      }
      if (kind === 'fox') {
        shape('M0 -9Q-25 -2 -25 -20Q-17 -31 0 -15Q11 -36 24 -24Q26 -9 0 -9Z', '#f4494c', 3);
        line('M-16 -18L0 -11L17 -21', '#a52644', 2.6);
        el(0, -12, 6, 6, '#e53f46', 2.6);
        at(1, 3, -0.2 + 0.18 * wave, () => {
          el(0, 0, 16, 16, grad(0, -15, 0, 16, '#fffb96', '#ffce46', '#ef8630'), 3);
          line('M-15 -3Q1 0 15 -3', '#bf632b', 2.7);
          el(0, 5, 3.7, 3.5, ink);
          seg(0, 6, 0, 15, ink, 2.8);
          line('M-9 -7Q-7 -11 -3 -11', '#fffef6', 3.3);
        });
        return;
      }
      if (kind === 'dragon' || kind === 'owl' || machine) {
        shape(
          'M-2 -21Q2 -28 5 -15L8 -8L20 -6Q25 -4 18 2L12 7L14 20Q13 23 8 20L0 15L-11 21Q-17 23 -14 13L-12 6L-22 -3Q-24 -8 -14 -8L-6 -9Z',
          grad(0, -16, 0, 19, '#fffca5', '#ffd262', '#ed8f43'),
          3
        );
        line('M-14 -4L-4 -6L0 -15', '#fffef5', 3.5);
        el(0, 3, 5.5, 5.5, machine ? '#2ae5dd' : '#fa6279', 2.3);
        el(-1, 1, 1.7, 1.7, '#fff');
        return;
      }

      shape('M-7 -3L-17 20L-8 17L-4 24L3 2L15 20L17 13L25 13L7 -5Z', '#e85078', 2.6);
      pair(() => {
        shape('M0 -5Q17 -18 23 -13Q28 -1 21 11Q12 15 1 5Z', '#ff7798', 3);
        shape('M4 2Q14 -3 19 3L15 8L4 5Z', '#d63c63', 0);
        line('M12 -7L18 -9', '#ffdfe6', 2.9);
      });
      el(0, 0, 8, 8, '#ffefad', 2.3);
      star(0, 0, 8, -0.16);
    });
  }
  function animeEye(j, y, x, lid, shut, blink) {
    const frog = kind === 'frog';
    const panda = kind === 'panda';
    const blush = machine ? 7.2 : bird || kind === 'otter' ? 9.6 : 12;
    local(j * (machine ? 40 : x - 1), frog ? 6 : machine ? 15 : 16, -0.09 * j, j, 1, () => {
      el(0, 0, blush * 1.25, 7.3, '#ff89a356');
      el(0, 0, blush, 5.4, '#ff8195b5');
      for (let i = -1; i <= 1; i++)
        seg(i * 5 - 1.5, 2.6, i * 5 + 1.5, -2.6, machine ? '#ffb0d2' : '#ed526d', 1.7);
      el(-5, -3, 2.5, 1.3, '#fff7ef');
    });
    const faceScale = panda ? 0.83 : frog || machine || kind === 'dragon' ? 0.91 : baby ? 1.06 : 1;
    local(j * (frog ? 34 : 29), y, 0, j * faceScale, faceScale, () => {
      if (shut || blink < 0.23) {
        const closed = shut && (!sleep || love > 0.02 || feed);
        line(closed ? 'M-12 2Q0 -16 13 2L17 0' : 'M-12 0Q0 10 13 -2L17 -4', lid, 5.1);
        line(closed ? 'M10 -1L14 -5' : 'M9 1L13 5', lid, 2.6);
        return;
      }
      const lash = machine ? '#8cf7ff' : '#311f40';
      const warm = dog || kind === 'owl';
      const iris = machine ? '#37d9eb' : tint(trim, warm ? '#b34472' : '#7659f9', 0.53);
      const reflection = machine ? '#d0fffd' : tint(trim, warm ? '#ffc458' : '#86edff', 0.8);
      const scaleY = blink * (work ? 0.88 : fix ? 0.83 : 1);
      local(0, work ? 1.9 : 0, 0, 1, scaleY, () => {
        el(0, 0, 15.5, 17.4, '#fff', 1.9, tint(iris, ink, 0.18));
        el(-0.6, -0.4, 13.6, 17.1, grad(0, -10, 0, 15, '#261542', iris, reflection), 2.3);
        el(-1, -2, 8.8, 12.9, '#24153d');
        shape('M-11 6Q-2 13 10 6Q5 17 -1 16Q-9 15 -11 6Z', reflection, 0);
        shape('M-16 -5Q-12 -21 2 -20Q10 -20 18 -15L23 -18L19 -11L16 -9L15 2Q10 -22 -16 -5Z', lash, 1.5, lash);
        line('M13 -14L16 -20', lash, 2.7);
        // Mirror the lash, keep specular highlights facing the same light.
        local(0, 0, 0, j, 1, () => {
          el(-6, -8, 5.3, 5.1, '#fff');
          el(6, -5, 2.1, 2.1, '#fff');
          shape('M4 0L6 5L11 7L6 9L4 14L2 9L-3 7L2 5Z', '#fff5aa', 0);
          el(-6, 10, 2.6, 1.6, '#fff');
        });
      });
      if (ask || fix) line(ask ? 'M-10 -27Q-5 -22 4 -23' : 'M-11 -20L5 -26', panda ? ink : lid, 3.3);
    });
  }
  function face(cx, cy, r, sc) {
    local(cx, cy, r, sc, sc, () => {
      head();
      if (anime && !fix) animeFringe();
      emblem();
      if (pro && !fix) {
        at(-39, -38, -0.42 + wave * 0.06, () => {
          shape('M0 3 Q-20 -4 -18 -20 Q-8 -19 0 -10 Q2 -23 11 -25 Q18 -8 5 -2Z', '#8595f7', 2.6);
          star(0, 0, 12, -0.2, true);
        });
      }
      if (fix) helmet();
      if (!fix) adorn();
      const shut =
        sleep ||
        love > 0.23 ||
        (feed > 0.49 && feed < 0.95) ||
        done ||
        (!anime && kind === 'cloud' && baby && idle && !feed);
      const gaze =
        primary === '机灵' ? 9 * sin(t * 5) : work ? 9 : ask ? 6 : fix ? 7 : sleep ? -4 : 3 * sin(t * 1.26);
      const blink = 1 - max(0, 1 - abs(((t + 0.89) % 3.45) - 0.19) / 0.105);
      const faceY = fx.anticipate ? 0 : work ? 13 : ask ? 2 : fix ? 13 : 8;
      const eyeY = kind === 'frog' ? -20 : 0;
      const eyeColor = machine ? '#affbff' : kind === 'panda' && brightnessOf(accent) < 0.58 ? cream : ink;
      const cheekX = kind === 'bunny' || kind === 'axolotl' ? 43 : bird || machine ? 41 : 47;
      at(anime ? gaze * 0.4 : gaze, faceY, 0, () => {
        for (let j of [-1, 1]) {
          if (anime) {
            animeEye(j, eyeY, cheekX, eyeColor, shut, blink);
            continue;
          }
          local(cheekX * j, machine ? 12 : 9, j * 0.1, j, 1, () => {
            el(0, 0, bird || machine ? 9 : 12.8, machine ? 4.2 : 8.4, '#ffc1ad', 0, ink, 0, true);
            for (let i = 0; i < 3; i++) seg(-8 + i * 6, 3, -5 + i * 6, -3, '#fa8c78', 2);
          });
          local(j * (kind === 'frog' ? 34 : 29), eyeY, 0, j, 1, () => {
            if (sleep && love < 0.02 && !feed) line('M-9 0 Q0 8 9 -1', eyeColor, 4.1);
            else if (shut) line('M-8 1 Q0 -10 8 1', eyeColor, 4.6);
            else if (blink < 0.25) line('M-7 1 Q0 4 7 1', eyeColor, 3.4);
            else {
              el(0, 2, kind === 'owl' ? 10 : 6.2, (kind === 'owl' ? 12 : baby ? 9 : 7.8) * blink, eyeColor);
              el(
                -1.5,
                -1,
                kind === 'owl' ? 3 : 1.9,
                (kind === 'owl' ? 3 : 2) * blink,
                eyeColor === ink ? '#fff' : ink
              );
              if (ask) line('M-7 -13 Q-4 -14 -1 -17', eyeColor, 2.9);
              if (fix) line('M-8 -9 L1 -13', eyeColor, 3);
            }
          });
        }
        if (feed > 0.2 && feed < 0.59) {
          el(0, 11, 6, 8, '#ad555f', 2.8, ink);
          el(-1, 14, 4, 3, '#ffa592');
        } else if (ask && !pat && !feed) el(0, 11, 4.2, 5.1, '#ffa494', 2.8);
        else if (kind !== 'cloud') smile(shut);
        else if ((done || (baby && idle) || love > 0.25) && !sleep) {
          shape('M-10 6 Q-3 10 0 5 Q5 11 11 6 C10 23 -8 25 -10 6Z', '#bf6167', 2.7);
          line('M-4 15 Q0 12 5 15', '#ffa48c', 3);
        } else line('M-10 8 Q-6 16 0 8 Q6 16 10 8', ink, 3.25);
        if (outfit === 'library' || outfit === 'ocean' || primary === '爱钻研' || (work && minutes >= 5)) {
          at(0, eyeY, 0, () => {
            const rim = machine ? '#91deff' : outfit === 'ocean' ? '#3a96a0' : ink;
            line('M-10 0 Q0 -6 10 0 M-49 -4 L-64 -9 M49 -4 L64 -9', rim, 3.4);
            for (let s of [-1, 1]) {
              el(30 * s, 0, 19, 17, '#91d2ff29', 3.8, rim);
              line(s === 1 ? 'M36 -11 L41 -6' : 'M-36 -11 L-41 -6', cream, 3);
            }
          });
        }
        if (sleep && love < 0.02) line('M-14 17 Q-15 21 -12 22', '#89aae5', 2.8);
      });
    });
  }
  function adorn() {
    if (primary === '念旧' || secondary === '念旧') {
      at(46, -40, 0.13 + wave * 0.055, () => {
        shape('M-9 -1 L-12 26 L0 17 L10 26 L7 2Z', '#ff897c', 2.7);
        heart(0, -3, 13, 0.04);
      });
    }
    if (primary === '爱献宝' || secondary === '爱献宝') {
      star(-45, -35, 10, 0.22, true);
      star(-59, -23, 7, 0.2);
    }
    if (secondary === '爱钻研') {
      line('M-75 4L-55 -14', '#ffb44d', 5);
      line('M-55 -14L-50 -19', ink, 3);
    }
    if (primary === '机灵' || secondary === '机灵') {
      shape('M-41 -41 L-30 -58 L-19 -54 L-29 -46 L-19 -44 L-39 -25 L-35 -40Z', '#ffcf44', 2.4);
    }
    if (outfit === 'cap' || outfit === 'train' || outfit === 'aurora') {
      at(-12, -48, -0.15, () => {
        if (outfit === 'cap') {
          shape('M-48 6Q-37 -40 7 -37Q36 -33 55 -10L35 -14L31 6Z', '#9aa2f4', 3);
          el(55, -10, 10, 10, cream, 3);
        } else if (outfit === 'train') {
          shape('M-40 0L-51 -23L-2 -35L44 -21L34 0Z', '#6478b1', 3);
          el(-3, 0, 44, 8, ink);
        } else
          shape(
            'M-46 0 Q-63 -19 -33 -33 Q-16 -40 2 -35 L2 -47 Q13 -51 14 -41 L14 -34 Q61 -34 53 -3 Q33 19 -46 0Z',
            '#ff8081',
            4
          );
        star(-9, -13, 12, 0.16);
      });
    }
    if (outfit === 'snow' || outfit === 'scarf') {
      shape('M-43 45Q-1 57 44 44L36 66Q17 71 -36 65Z', outfit === 'snow' ? '#e1f9ff' : '#fc8e79', 3.4);
    }
    if (['mail', 'workshop', 'cafe', 'forest'].includes(outfit)) {
      const color = { mail: '#ffbd57', workshop: '#7597d5', cafe: '#ac7454', forest: '#70a387' }[outfit];
      if (outfit === 'mail' || outfit === 'forest') {
        line('M-31 51L39 77', color, 7);
        shape('M24 64H62V97H24Z', color, 3.3);
        star(43, 78, 9);
      } else {
        shape('M-21 55H21L34 95H-35Z', color, 3.5);
        line('M-14 76H14', cream, 3);
      }
    }
  }
  function computer() {
    shape('M98 212 L105 205 L185 205 L222 169 L275 210 L267 222 L118 221 Q103 221 98 212Z', '#808edc', 3.2);
    shape('M99 211 L124 197 L231 198 L235 214 L100 215Z', '#b6c2ff', 3);
    for (let j = 0; j < 5; j++) seg(117 + j * 11, 208, 121 + j * 11, 204, '#6475ba', 3.7);
    for (let j = 0; j < 2; j++) {
      let lift = pow((1 + (j ? -1 : 1) * sin(t * 13.5)) / 2, 1.5) * 12;
      const x = 130 + j * 37 + 4 * cos(t * 5 + j),
        y = 192 - lift + wave;
      at(x, y, j ? 0.44 : 0.1, () => {
        shape(
          'M-10 -10 Q-18 1 -8 9 Q1 16 14 12 Q22 9 16 -2 Q12 -11 4 -15',
          original ? grad(0, -10, 0, 14, cream, '#e0e6ff') : limb(),
          3.4
        );
        line('M5 12 L5 8 M12 10 L11 7', '#959dcb', 1.8);
      });
      if (lift > 8) {
        seg(x + 1, 204, x - 1, 208, '#f8c457', 2.3);
        seg(x + 10, 201, x + 12, 204, '#f8c457', 2.7);
      }
    }
    at(181, 213, 0.007 * beat, () => {
      shape(
        'M-4 -2 L19 -65 Q20 -71 28 -71 L103 -71 Q110 -71 107 -63 L87 -4 Q86 1 80 1 L0 1Z',
        grad(56, -71, 79, 0, '#f4f8ff', '#c5d7ff', '#9caef6'),
        4.1
      );
      line('M5 -7 L25 -64 L99 -64', '#fdfdff', 3.1);
      line('M43 -43 L30 -34 L39 -25 M50 -22 L63 -48 M72 -44 L80 -35 L66 -26', '#425193', 4.1);
      line('M13 7 L39 7', '#c9dcff', 2.8);
      el(51, 6, 2.4, 1.6, '#96ffd5');
    });
  }
  function arm(x, y, high = 0) {
    at(x, y, high, () =>
      shape(
        'M-41 -9 Q-27 -8 -14 -11 Q-4 -15 5 -7 Q12 2 4 10 Q-22 17 -38 10',
        original ? grad(0, -10, 0, 14, cream, '#e6edff') : limb(),
        3.6
      )
    );
  }
  function sign() {
    at(228, 169, 0.12 + sin(t * 4) * 0.09, () => {
      shape('M-5 37 L-5 -46 L5 -46 L5 37 Q0 42 -5 37Z', '#db8e53', 3);
      shape(
        'M-32 -96 Q-32 -104 -23 -104 L26 -104 Q35 -104 35 -95 L35 -43 Q35 -35 25 -35 L-25 -35 Q-34 -35 -34 -43Z',
        grad(5, -105, 4, -36, '#fff8c0', '#ffd064'),
        4.2
      );
      line('M-26 -82 L-26 -94 Q-26 -98 -20 -98 L12 -98', '#fffef4', 3);
      line('M-10 -79 C-8 -96 18 -91 13 -77 C10 -69 1 -73 1 -63', ink, 7);
      el(1, -52, 4.7, 4.7, ink);
      const pulse = 0.65 + 0.35 * sin(t * 6);
      fade(pulse, () => {
        seg(19, -117, 25, -126, gold, 4);
        seg(40, -111, 49, -120, gold, 4);
        seg(49, -98, 60, -99, gold, 4);
      });
    });
    paw(226, 174 + slow * 2, 0.11, 1.03);
  }
  function letter() {
    at(155, 182 + 2 * slow, 0.04 + 0.09 * wave, () => {
      shape(
        'M-51 -26 Q-52 -31 -45 -31 L44 -31 Q51 -31 51 -24 L51 24 Q51 30 44 30 L-45 30 Q-52 30 -52 24Z',
        grad(1, -30, 2, 33, '#ffffed', '#fff0d0', '#fbce92'),
        4.2
      );
      line('M-47 25 L-13 -3 M48 26 L15 -1', '#bb8148', 2.7);
      shape('M-49 -28 L-5 5 Q0 10 5 6 L49 -28 Q47 -31 41 -31 L-42 -31 Q-47 -31 -49 -28Z', '#fffef5', 3);
      heart(0, 4, 13, 0.02);
    });
    paw(103, 179 - wave * 4, 0.2, 0.89);
    paw(204, 183 + wave * 4, -0.38, 0.92);
  }
  function spanner() {
    const k = sin(t * 6.4),
      angle = 0.42 + 0.47 * k;
    at(225 - 26 * sin(angle), 175 + 26 * cos(angle), angle, () => {
      shape(
        'M-7 -55 Q-23 -60 -19 -77 Q-17 -84 -12 -86 L-9 -70 L3 -66 L12 -75 L8 -88 Q25 -82 21 -66 Q19 -57 8 -52 L9 0 Q7 14 -5 9 Q-11 5 -9 -4Z',
        grad(-15, -80, 12, 0, '#f1f7ff', '#b7ccf1', '#91a7dd'),
        3.4
      );
      line('M-2 -48 L-2 -12', '#f7fcff', 2.8);
      el(0, 0, 4, 4, '#5d74b7', 2.1);
      paw(-1, -26, -angle, 0.91);
    });
    if (k > 0.35) {
      fade((k - 0.35) * 1.5, () => {
        star(286, 160, 10, 0.08, true);
        star(300, 147, 6, 0.33);
        seg(282, 173, 288, 179, gold, 3);
      });
    }
  }
  function lamp() {
    at(270, 207, 0, () => {
      const g = c.createRadialGradient(-9, -66, 4, -9, -66, 54);
      g.addColorStop(0, '#ffd991ad');
      g.addColorStop(1, '#ffe68b00');
      el(-9, -66, 54, 54, g);
      shape('M-8 -76 Q21 -83 20 -49 L20 -4 L13 -4 L13 -50 Q12 -73 -6 -69Z', '#f3a151', 2.8);
      el(-14, -58, 7, 8, '#fffbbd', 2.3, gold);
      shape('M-33 -62 Q-21 -95 1 -82 Q10 -73 5 -52Z', '#ffc754', 3.2);
      line('M-23 -66 Q-15 -77 -9 -77', '#fff4b4', 3.4);
      el(14, -4, 15, 5, '#dfa155', 3);
      shape('M-26 4 L26 4 L26 16 L-26 16 Q-32 9 -26 4Z', '#7087e5', 3);
      shape('M-22 -8 L14 -8 L12 3 L-21 3 Q-27 -2 -22 -8Z', '#ffc564', 3);
      seg(-18, -3, 10, -3, cream, 3);
      seg(-5, 10, 21, 10, cream, 4);
    });
  }
  function reaction() {
    const f = sin(PI * clamp(fx.progress || 0));
    if (!f || ask || fix) return;
    if (motion === 'feed' && primary === '爱献宝') star(228, 160 - 65 * f, 18 * f, 0.18, true);
    if (motion === 'pet' && primary === '爱献宝') {
      at(166, 176, 0.13 * wave, () => {
        line('M0 -5 L1 35', '#218c7c', 6);
        for (let n = 0; n < 6; n++) at(0, -12, (n * PI) / 3, () => el(0, -17, 11, 15, '#ff979c', 3, ink));
        el(0, -12, 14, 14, '#ffda6f', 3.4, ink);
        star(1, -14, 8);
      });
    }
    if (motion === 'highfive') {
      for (let j of [-1, 1]) paw(155 + 55 * j, 173 - 59 * f, j * 0.22, 1.45, true);
    }
    if (motion === 'shy') {
      at(0, -25 * f, 0, cloud);
      heart(162, 48, 14, 0.2);
    }
    if (motion === 'rub' || motion === 'pet') {
      heart(95, 52 - 27 * f, 11, 0.2 * wave);
    }
    if (motion === 'light') star(152 + 121 * cos(t * 5), 107 + 84 * sin(t * 4), 21, 0.25, true);
    if (motion === 'workshop' || motion === 'aurora' || motion === 'ocean') {
      for (let i = 0; i < 6; i++) {
        const x = 37 + i * 46,
          y = 209 - (i % 2) * 27 - 110 * f * (motion === 'ocean' ? 1 : 0);
        if (motion === 'ocean') el(x, y, 8, 8, '#74dff977', 2, '#2195ac');
        else if (motion === 'aurora') el(x, y, 9, 6, ['#ef708a', '#60dfbb', '#5c6dce'][i % 3], 2);
        else star(x, y - 43 * f, 5 + f * 5, 0.31 * i, true);
      }
    }
    if (motion === 'mail') letter();
    if (motion === 'library') {
      shape('M92 163 Q115 148 159 165Q192 148 221 163V211Q187 199 159 215Q112 205 92 211Z', cream, 4);
      line('M159 165V215');
      star(188, 187, 12);
    }
    if (motion === 'snow') {
      shape('M69 177Q122 190 239 177L223 224H92Z', '#d9856a', 4);
      el(154, 179, 83, 10, '#9fe7f6', 3);
    }
    if (motion === 'forest' || motion === 'train')
      at(212, 186, 0.35 * wave, () => {
        line('M0 20V-90', '#975329', 5);
        shape('M0 -91H41L38 -53H0Z', motion === 'train' ? '#ed7964' : cream, 3);
        paw(2, 0);
      });
    if (motion === 'cafe') {
      shape('M102 168H202L184 213H120Z', '#fbb880', 4);
      el(152, 168, 50, 13, '#ac7967', 3);
      heart(151, 168, 13, 0.13);
    }
  }
  if (fx.look) {
    const k = fx.look,
      blue = '#627ce7',
      mist = '#c5deff',
      apricot = '#ffc24f',
      coral = '#ff8a83',
      mint = '#7be0cb',
      aqua = '#50bacc';
    const art = (x, y, s, f, r = 0) => local(x, y, r, s, s, f);
    const panel = (d, a, b, w = 3.9) => shape(d, grad(0, -42, 14, 42, a, b), w);
    function cloudbody() {
      shape(
        'M-54 -51 Q-72 -28 -57 2 Q-49 16 -29 14 Q2 28 25 16 Q64 18 61 -16 Q61 -39 40 -54Z',
        anime ? cel(coat, 22) : original ? grad(0, -34, 8, 25, cream, '#bbcfff') : fur(),
        4
      );
      foot(-39, 4, -0.58);
      foot(41, 4, 0.51);
    }
    function kitten(x, y, s, r = 0, hold = '') {
      art(x, y, s, () => {
        cloudbody();
        scarf(0, -41);
        face(0, -92, r, 1);
        if (hold === 'paper') {
          at(3, -7, 0.08, () => {
            panel(
              'M-43 -26 Q-11 -18 1 -25 Q21 -32 42 -25 L42 19 Q19 12 1 18 Q-15 22 -43 14 Z',
              '#fff9cc',
              '#ffdb82'
            );
            line('M0 -22 L0 16 M-36 -12 L-20 -5 L-11 -11 M10 6 L20 -6 L34 0', '#b97949', 2.5);
            star(26, -10, 9);
          });
        } else if (hold === 'paint') {
          at(0, -4, -0.14, () => {
            shape(
              'M-45 7 C-59 -23 -8 -42 24 -27 Q44 -23 43 -5 C40 7 24 -4 24 10 Q18 29 -14 24 Q-40 23 -45 7Z',
              '#ffe0a1',
              3.9
            );
            for (const [n, m, col] of [
              [-29, -4, coral],
              [-15, -17, apricot],
              [4, -20, mint],
              [23, -15, blue],
            ])
              el(n, m, 6, 6, col, 1.7, ink);
            el(6, 7, 5, 4, cream, 2);
          });
        } else if (hold === 'wheel') {
          el(0, -10, 28, 27, blue, 4, ink, 0, true);
          el(0, -10, 19, 18, mist, 2.5);
          star(0, -10, 13, 0, true);
        }
        if (hold) {
          paw(-42, -8, 0.3, 0.87);
          paw(41, -8, -0.5, 0.84);
        } else {
          paw(-27, -16, -0.3, 0.88);
          paw(63, -61, 0.31, 1, true);
        }
      });
    }
    function fly(sky) {
      for (const dir of [-1, 1])
        local(160 + dir * 44, 143, -dir * 0.19, dir, 1, () => {
          if (sky) {
            panel('M4 -10 Q59 -92 106 -91 Q126 -56 89 -31 Q120 -2 84 18 Q40 33 8 15Z', '#ffb08f', '#ffdb81');
            panel('M13 4 Q96 -67 103 -21 Q103 28 49 28 Q23 25 8 12Z', '#9ae6c5', '#65cef3');
            panel('M0 8 Q105 -7 85 36 Q52 66 11 25Z', '#9ab4ff', '#ae82f2');
            line('M36 -21 Q74 -71 93 -70 M18 11 Q63 -13 79 -10', '#fff9ca', 4);
            star(79, -52, 10, 0.19, true);
            star(62, 23, 7);
          } else {
            panel(
              'M6 12 Q55 27 81 -1 Q101 -26 81 -23 Q111 -58 93 -66 Q103 -111 83 -89 Q54 -57 9 -53 Q-6 -43 6 12Z',
              '#f8fcff',
              '#87bcff'
            );
            line('M93 -66 Q78 -44 53 -37 M81 -23 L57 -14', '#547ec5', 3.6);
          }
        });
    }
    function goggles() {
      shape('M-56 -4 Q-11 -32 56 -3 L58 10 Q9 -10 -57 12Z', '#a76849', 3);
      for (let j of [-1, 1])
        at(j * 24, 0, j * 0.13, () => {
          el(0, 0, 22, 18, apricot, 4);
          el(0, 0, 16, 13, '#48bcd1', 3);
          line('M-10 -3 Q-7 -9 2 -8', '#ebfcff', 3);
        });
    }
    function gear(x, y, s) {
      art(x, y, s, () => {
        for (let j = 0; j < 9; j++)
          at(0, 0, (j * TAU) / 9, () => shape('M-8 -24 L-8 -36 L8 -36 L8 -24Z', apricot, 3.5));
        el(0, 0, 29, 29, '#ffc555', 4, ink, 0, true);
        el(0, 0, 16, 16, blue, 3);
        star(0, 0, 10);
      });
    }
    function mechArm(j, full) {
      local(160 + j * (full ? 84 : 76), 167, j * 0.04, j, 1, () => {
        shape('M-12 5 L17 -49 L40 -42 L17 15Z', '#8ca9df', 5);
        el(17, -12, 16, 16, '#f8bf59', 4);
        el(17, -12, 6, 6, '#477383', 2);
        at(31, -61, 0.31, () => {
          if (full) {
            panel('M-29 -37 Q-2 -48 29 -34 L35 31 Q10 49 -32 30Z', '#fff3b5', '#ff9f41', 5);
            line('M-22 0 L27 1 M-20 14 L26 15', ink, 4);
            star(0, -18, 12);
          } else {
            panel(
              'M-9 23 L-15 -3 Q-40 -17 -24 -51 L-10 -61 L-13 -33 L1 -26 L14 -34 L12 -60 Q48 -27 15 -5 L10 23Z',
              '#d3e5ff',
              '#80abdf',
              5
            );
            el(1, 7, 9, 9, apricot, 3);
          }
        });
      });
    }
    function beret() {
      shape(
        'M-46 0 Q-63 -19 -33 -33 Q-16 -40 2 -35 L2 -47 Q13 -51 14 -41 L14 -34 Q61 -34 53 -3 Q33 19 -46 0Z',
        grad(0, -38, 0, 8, '#ffb698', '#f65b79'),
        4
      );
      line('M-34 -20 Q-21 -29 -8 -25', '#fff2cd', 4);
      star(31, -11, 9, 0.22);
    }
    function whale() {
      shape(
        'M215 179 Q238 160 230 123 Q216 92 231 81 Q261 80 271 109 Q289 82 313 94 Q320 136 275 145 Q255 201 229 212Z',
        grad(263, 90, 259, 193, '#939bec', '#5970cc'),
        4
      );
      shape(
        'M25 173 C30 124 80 119 135 141 Q210 164 255 146 C262 205 213 245 123 244 C55 245 16 221 25 173Z',
        grad(119, 122, 124, 235, '#96e6ff', '#80acff', '#6573e2'),
        5
      );
      shape('M29 197 Q79 235 196 222 Q156 249 87 238 Q34 231 29 197Z', cream, 3.3);
      el(70, 181, 6, 8, ink);
      el(69, 178, 2.6, 2.6, cream);
      el(85, 191, 10, 5, '#ffc2b3');
      line('M26 188 Q37 198 53 185', ink, 3);
      shape('M147 183 Q182 169 208 200 Q164 224 147 183Z', '#7797e0', 3.8);
      star(111, 172, 9);
      star(134, 192, 6);
      star(227, 166, 9, 0.22);
      star(294, 65, 11, 0.1, true);
      line('M55 151 Q63 144 84 145', '#d1f4ff', 4.6);
    }
    function drops() {
      for (const [x, y, r, a] of [
        [23, 111, 7, blue],
        [293, 126, 8, coral],
        [268, 44, 8, apricot],
        [53, 33, 6, mint],
      ])
        el(x, y, r, r * 1.4, a, 2.6, ink, x * 0.15);
    }
    el(157, 230, 109, 9, '#5f78ba28');
    if (k === 1) {
      for (let j = 0; j < 2; j++) art(57 + j * 38, 218 - j * 13, 0.55, () => paw(0, 0, 0, 1, true), -0.3);
      art(154, 184, 0.83, () => {
        comet(-45, -20, -0.16);
        shape('M-44 -58 Q-65 -17 -41 18 Q0 42 42 13 Q69 -7 38 -66Z', white(), 4);
        foot(-24, 33, 0.09);
        foot(38, 18, 0.41);
        face(5, -100, 0.11, 1.12);
        paw(-42, -30, -0.21, 1.13);
        paw(65, -46, 0.2, 1.05, true);
      });
      star(252, 80, 15, 0.1, true);
      star(271, 56, 6);
      star(70, 137, 11);
    } else if (k === 3) {
      fly(false);
      kitten(157, 169, 0.86, -0.07);
      star(54, 184, 11);
      star(244, 197, 14, 0.13, true);
      star(124, 210, 7);
      line('M99 206 L95 224 M175 219 L173 236 M207 194 L206 207', '#83a7ea', 3);
    } else if (k >= 5 && k <= 7) {
      if (k === 5) {
        comet(105, 183, -0.18);
        gear(43, 141, 0.76);
        kitten(164, 195, 0.94, 0.045);
        gear(164, 196, 0.61);
        art(162, 52, 0.96, goggles, 0.055);
        star(269, 89, 11, 0.2, true);
      }
      if (k === 6) {
        shape('M52 140 L271 140 L248 164 Q151 179 68 167Z', '#7186c5', 4);
        for (let j of [-1, 1]) mechArm(j, false);
        kitten(160, 195, 0.99, -0.035, 'wheel');
        art(161, 47, 1, goggles, -0.02);
        gear(42, 183, 0.75);
        star(270, 202, 12);
      }
      if (k === 7) {
        for (let j of [-1, 1]) {
          local(160 + j * 63, 209, 0, j, 1, () => {
            panel('M-22 -22 L19 -22 L34 21 Q1 31 -33 22Z', '#879ced', '#445098');
            line('M-22 12 L21 12', '#c2cdff', 5);
          });
          mechArm(j, true);
        }
        at(160, 128, 0, () => {
          panel('M-87 -3 L-95 -63 L-49 -31 L57 -36 L93 -64 L94 31 L76 74 L-72 74Z', '#8da7f0', '#5261af', 5);
          el(0, -37, 79, 77, '#88d6eb', 5);
          el(0, -37, 68, 63, '#e4fbf9', 3);
          face(0, -29, 0.02, 0.72);
          panel(
            'M-89 -2 L-35 21 L3 10 L35 19 L91 -4 L78 57 L47 79 L-48 79 L-83 56Z',
            '#838fec',
            '#363e87',
            5
          );
          line('M-60 26 L-43 33 M39 33 L60 25 M-61 40 L-45 46 M42 46 L61 40', mist, 4);
          gear(0, 44, 0.9);
        });
        star(283, 42, 10, 0.22, true);
      }
    } else if (k >= 8 && k <= 10) {
      drops();
      if (k === 8) {
        shape('M125 205 C49 215 29 172 44 114 L60 112 Q46 176 128 182Z', apricot, 4);
        shape('M38 131 Q21 98 53 75 Q46 95 68 106 L63 134Z', '#65ccc4', 4);
        line('M37 134 L62 139', ink, 4);
      }
      if (k === 9) {
        for (const [x, y, r, d] of [
          [110, 167, 0.37, coral],
          [224, 180, -0.5, mint],
          [113, 199, -0.24, '#aa8bf3'],
        ])
          local(x, y, r, x > 200 ? -1 : 1, 1, () => {
            panel('M9 17 Q-83 20 -72 -78 Q-71 -91 -49 -97 Q-20 -90 -31 -57 Q-51 -18 8 -9Z', d, cream);
            line('M-65 -61 Q-63 -85 -48 -85', cream, 5);
            star(-58, -60, 9);
          });
      }
      if (k === 10) fly(true);
      const yy = k === 10 ? 182 : 199;
      kitten(160, yy, 0.87, -0.06, 'paint');
      art(162, yy - 128, 0.97, beret, -0.18);
      if (k === 10) {
        star(73, 202, 9, 0.3, true);
        star(258, 218, 11);
      }
    } else if (k === 11) {
      comet(108, 178, -0.12);
      kitten(157, 196, 0.96, 0.07, 'paper');
      at(159, 110, -0.35, () => {
        el(0, 0, 154, 55, null, 4, '#ae81da');
        el(0, 0, 146, 49, null, 2, '#f4b149');
        el(145, 14, 18, 18, '#ffbf69', 3);
        el(-129, -25, 12, 12, mint, 3);
        star(-46, 47, 13, 0.22, true);
        star(44, 50, 8, 0.12);
      });
      star(249, 29, 10);
      star(42, 105, 7);
    } else if (k === 12) {
      shape(
        'M24 122 Q35 219 145 229 Q278 244 287 66 Q235 213 24 122Z',
        grad(90, 130, 142, 230, '#fff1a2', '#ffbe4f'),
        4
      );
      kitten(146, 164, 0.76, 0.07, 'paper');
      shape(
        'M24 122 Q154 230 287 66 Q266 209 181 225 Q76 253 24 122Z',
        grad(90, 130, 142, 230, '#fff7be', '#ffc34e'),
        4
      );
      line('M73 176 Q116 208 168 201', '#fff8dc', 5);
      star(274, 75, 16, 0.1, true);
      star(48, 67, 11);
      star(79, 31, 6);
      star(251, 180, 8);
    } else if (k === 13) {
      kitten(142, 137, 0.67, -0.085, 'paper');
      whale();
      star(34, 80, 13, 0.3, true);
      star(209, 32, 9);
      star(61, 44, 5);
    }
    if (work) computer();
    if (ask) sign();
    if (fix) spanner();
    if (done) letter();
    reaction();
    if (pat > 0) heart(233, 77 - 37 * love, 18 * love, 0.25);
    if (feed > 0) star(265 - 100 * feed, 50 + 75 * feed, 23 * yum, 0.24, true);
    c.restore();
    return;
  }

  const jumpPhase = ((t + 0.09) % 2.25) / 2.25;
  // Long ears, antlers and the antenna need headroom at the jump apex.
  const tall =
    anime ||
    kind === 'dragon' ||
    kind === 'fox' ||
    machine ||
    kind === 'shiba' ||
    kind === 'bunny' ||
    ['cap', 'train', 'aurora'].includes(outfit);
  const jumpHeight = !baby && tall ? 13 : 28;
  const hop = done
    ? jumpPhase < 0.45
      ? sin((PI * jumpPhase) / 0.45) * jumpHeight
      : jumpPhase < 0.73
        ? sin((PI * (jumpPhase - 0.45)) / 0.28) * 10
        : 0
    : 0;
  const scl = baby ? 0.74 : pro ? 0.98 : 0.9;
  const center = work ? 147 : ask ? 142 : fix ? 144 : 154;
  local(160, 226, 0, scl, scl, () => {
    c.translate(-160, -226);
    const shade = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    shade.addColorStop(0, '#20336266');
    shade.addColorStop(0.64, '#23386a32');
    shade.addColorStop(1, '#15285200');
    local(156, 222, 0, 134 - hop * 0.92, 14 - hop * 0.13, () => el(0, 0, 1, 1, shade));
    if (pro && sleep) {
      constell();
      lamp();
    }
    if (sleep && !baby) pillow();
    if (sleep && baby) cloud();
    if (pro && !sleep && !fix) {
      for (let j = 0; j < 4; j++) {
        let x = 53 + j * 37;
        let y = [63, 38, 28, 43][j] + sin(t * 2 + j) * 3;
        if (j < 3) seg(x, y, x + 37, [38, 28, 43][j] + sin(t * 2 + j + 1) * 3, '#efbd57', 1.6);
        star(x, y, 6 + 2 * sin(t * 3 + j * 1.4), 0.12, true);
      }
    }
    if (sleep) {
      const x = 119,
        y = 144 + breath * 2.9;
      at(172, 169, 0, () =>
        shape('M-40 -15 C-17 -74 59 -62 61 -29 Q87 -18 60 8 C36 30 -38 28 -52 12Z', white(), 4)
      );
      if (!baby) at(176, 147, -1.12, () => scarf(0, 0));
      face(x, y, -0.15 + 0.016 * wave, 0.92 + breath * 0.009);
      paw(119, 195, 0.06, 0.9);
      paw(159, 192, -0.07, 0.89);
      local(174, 183, 0.15 * sin(t * 1.9), -0.93, 0.83, () => comet(0, 0, -0.04));
      for (let j = 0; j < 3; j++) {
        const q = (t * 0.36 + j / 3) % 1;
        fade(sin(PI * q), () =>
          local(
            189 + 45 * q + sin(q * 8) * 5,
            100 - q * 65,
            0.12 - 0.4 * q,
            0.55 + q * 0.62,
            0.55 + q * 0.62,
            () => line('M-6 -5 L5 -5 L-6 6 L6 6', '#4658a2', 3.1)
          )
        );
      }
    } else {
      const dx = done
        ? -10 * cos(TAU * jumpPhase)
        : ask
          ? 4 * slow
          : fix
            ? sin(6.4 * t) * 3
            : work
              ? 1.3 * beat
              : 2.4 * slow;
      const dy = -hop - (done ? 1 : 9) * love + wave * 1.7;
      at(dx, dy, 0, () => {
        const x = center;
        if (fx.wings)
          for (const j of [-1, 1])
            local(x + 45 * j, 145, -j * (0.3 + 0.12 * wave), j, 0.85, () => {
              shape(
                'M6 12 Q55 27 81 -1 Q101 -26 81 -23 Q111 -58 93 -66 Q103 -111 83 -89 Q54 -57 9 -53 Q-6 -43 6 12Z',
                grad(0, -77, 20, 10, '#fff', '#8bbcff'),
                4
              );
              line('M93 -66 Q78 -44 53 -37 M81 -23 L57 -14', '#537ac4', 3.2);
            });
        if (work && minutes >= 60) lamp();
        if (work && running > 1) {
          for (let i = min(3, running) - 1; i > 0; i--)
            at(196 + 17 * i, 123 - 19 * i, 0, () => {
              shape('M0 0H78V51H0Z', '#8c9ede', 3.7);
              line('M10 15H60 M10 26H40 M10 37H53', '#fff', 3.3);
            });
        }
        comet(x - 53, 183 + 0.6 * wave, -0.08 + 0.19 * sin(t * 2.55) + 0.16 * love);
        if (pro)
          at(x, 170, 0, () => {
            shape(
              'M-33 -31 C-46 -21 -53 15 -81 24 Q-59 42 -26 34 L23 33 Q48 30 58 19 L34 -26Z',
              grad(-50, -28, -68, 30, '#536cdf', '#9fb7ff'),
              3.8
            );
            line('M-71 22 Q-55 32 -39 28', '#ffdd7a', 3);
          });
        at(x, 177, 0, () => {
          shape(
            'M-43 -34 C-58 -18 -63 13 -45 32 Q-37 44 -20 40 Q2 49 20 40 Q40 45 50 25 C71 -11 39 -52 27 -52Z',
            white(),
            4.1
          );
          el(1, 12, 31, 22, '#fffdf4');
        });
        if (!baby || !idle) {
          foot(x - 40, 200 + sin(t * 6) * min(1, hop / 8) * 8, -0.47 + 0.09 * wave);
          if (!work) foot(x + 40, 200 - sin(t * 6) * min(1, hop / 8) * 8, 0.49 - 0.07 * wave);
        }
        const hx = x + (work ? 9 : ask ? -7 : fix ? 3 : 0),
          hy =
            (pro ? 107 : 110) +
            3.1 * breath +
            (work ? abs(beat) * 3 : ask ? -4 * abs(wave) : fix ? sin(t * 6.4) * 4 : 0) +
            5 * love;
        if (fix || ask) arm(219, 174, 0.12);
        if (!baby && !fx.noScarf) scarf(x, 153 + breath * 2);
        const tilt =
          (ask
            ? -0.09 + 0.112 * slow
            : fix
              ? 0.075 * sin(t * 6.4) + 0.095
              : work
                ? 0.083 + 0.018 * beat
                : done
                  ? 0.075 * wave
                  : slow * 0.048) -
          love * 0.1 +
          sin(t * 18) * yum * 0.032;
        face(hx, hy - (!baby ? 4 : 1), tilt, (baby ? 1.1 : pro ? 0.95 : 0.98) + 0.009 * breath);
        if (work) {
          if (minutes >= 30 && t % 18 < 1.7) {
            paw(x - 78, 72 + 8 * wave, -0.3, 1, true);
            paw(x + 79, 79 - 7 * wave, 0.4, 1, true);
          } else computer();
          if (minutes >= 15) {
            const sip = max(0, sin(0.34 * t)) ** 20;
            at(69 + 50 * sip, 208 - 71 * sip, 0.2 * sip, () => {
              shape('M-18 -26H18L13 4H-13Z', '#ffc18a', 3.6);
              line('M18 -22C33 -22 31 -5 16 -7');
              el(0, -26, 18, 5, '#7a4541', 3);
              line('M-6 -36Q-13 -47 -5 -51M6 -39Q0 -49 6 -57', '#fff8e6', 3);
            });
          }
          if (pro || baby) star(266, 114 + 5 * wave, 8 + 2 * slow, 0.23, true);
        }
        if (ask) {
          paw(x - 22, 178, -0.44, 0.91);
          sign();
        }
        if (fix) {
          paw(x - 22, 179 + 2 * wave, -0.45, 0.86);
          spanner();
        }
        if (done) letter();
        if (fx.closed) {
          shape('M88 199 L223 199 L251 215 L102 216 Q87 213 88 199Z', '#adc0f5', 4);
          paw(111, 196);
          paw(180, 194);
        }
        if (fx.review) {
          shape('M134 163H182V225L159 210L134 225Z', '#ff897c', 3.4);
          star(158, 184, 11);
        }
        if (idle) {
          if (baby && !fx.wave) {
            cloud();
            star(x + 3, 182, 33, 0.17 * wave, true);
            paw(x - 22, 183, -0.37, 1.02);
            paw(x + 26, 181, 0.38, 1.02);
          } else {
            paw(x - 23, 177, -0.33, 0.9);
            const lift = fx.wave ? 0.91 + 0.09 * wave : pow(max(0, sin(1.58 * t + 0.48)), 0.58);
            at(x + 25 + 42 * lift, 183 - lift * 49, -0.32 + 0.56 * lift + 0.25 * lift * sin(14 * t), () =>
              paw(0, 0, 0, 1.01, lift > 0.5)
            );
            if (lift > 0.7)
              fade((lift - 0.7) * 3, () => {
                seg(x + 81, 120, x + 89, 110, gold, 3.8);
                seg(x + 87, 129, x + 100, 125, gold, 3.8);
              });
          }
          ambient(x - 3, 124, 1.09);
        }
      });
      if (done) {
        for (let j = 0; j < 11; j++) {
          const q = (jumpPhase + ((j * 17) % 8) * 0.021) % 1;
          let angle = -2.8 + j * 0.249;
          const x = 156 + cos(angle) * (71 + q * 79),
            y = 138 + sin(angle) * (53 + q * 138) + 90 * q * q;
          fade(min(1, (1 - q) * 3) * min(1, q * 8), () => {
            if (j % 3 === 1) star(x, y, 8 + 4 * sin(3 * q), q * 3, true);
            else
              local(x, y, q * 8 + j, 1, 1, () =>
                seg(-1, -3, 2, 4, ['#ffd36d', '#6974df', '#fe9395', '#4fc1bf'][j % 4], 4.6)
              );
          });
        }
      }
    }
    reaction();
    if (pat > 0 && pat < 1) {
      for (let j = 0; j < 3; j++) {
        let q = clamp((pat - j * 0.085) * 1.23);
        fade(sin(q * PI), () =>
          heart(99 + 40 * j + sin(5 * q) * 13, 85 - 66 * q, 8 + 4 * sin(q * PI), 0.32 * sin(j * 3 + q * 5))
        );
      }
    }
    if (feed > 0 && feed < 1) {
      const z = ease(clamp(feed * 2)),
        x = 264 + ((sleep ? 118 : center) - 264) * z,
        y = 73 + z * (sleep ? 90 : 54 - hop * 0.8) - 54 * sin(PI * z);
      if (feed < 0.55) star(x, y, 22 * min(1, feed * 10) * clamp((0.55 - feed) * 9), feed * 5, true);
      for (let j = 0; j < 9; j++) {
        const q = clamp((feed - 0.46) * 2),
          a = (j * TAU) / 9;
        let xx = (sleep ? 119 : center) + (31 + q * 70) * cos(a),
          yy = (sleep ? 148 : 119) + (26 + q * 59) * sin(a);
        fade(sin(PI * q), () => star(xx, yy, 8 + 2 * sin(j), q * 4, true));
      }
    }
  });
  c.restore();
}
