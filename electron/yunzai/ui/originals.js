// The studio collection lives on a 48 × 48 pixel grid. Leave an overscan
// margin for moving parts and paint at native resolution before scaling once.
const W = 60,
  H = 52;
const ink = 0x15162d,
  white = 0xfffdfa,
  gold = 0xffb831,
  sun = 0xffed82;
let surface;

function grid() {
  const pixels = new Uint32Array(W * H);
  function box(x, y, w, h, color) {
    const start = Math.max(0, x + 6),
      end = Math.min(W, x + 6 + w);
    for (let i = Math.max(y + 2, 0); i < Math.min(H, y + h + 2); i++)
      pixels.fill(color, i * W + start, i * W + end);
  }
  function oval(x, y, rx, ry, color) {
    for (let i = -ry; i <= ry; i++) {
      const half = Math.floor((rx + 0.42) * Math.sqrt(1 - (i / (ry + 0.42)) ** 2));
      box(x - half, y + i, 2 * half + 1, 1, color);
    }
  }
  function rect(x, y, w, h, color, r = 1) {
    box(x, y + r, w, h - 2 * r, color);
    for (let i = 0; i < r; i++) {
      box(x + r - i, y + i, w - 2 * (r - i), 1, color);
      box(x + r - i, y + h - 1 - i, w - 2 * (r - i), 1, color);
    }
  }
  function line(points, color) {
    for (let i = 2; i < points.length; i += 2) {
      const x = points[i - 2],
        y = points[i - 1],
        dx = points[i] - x,
        dy = points[i + 1] - y;
      const n = Math.max(1, Math.abs(dx), Math.abs(dy));
      for (let j = 0; j <= n; j++) box(x + Math.round((dx * j) / n), y + Math.round((dy * j) / n), 1, 1, color);
    }
  }
  // Inclusive vertices let a single-pixel tip survive even at a steep angle.
  function shape(points, color) {
    const ring = points.concat(points[0], points[1]);
    const ys = points.filter((_, i) => i % 2);
    const max = Math.max(...ys);
    for (let row = Math.min(...ys); row < max; row++) {
      const xs = [];
      for (let i = 2; i < ring.length; i += 2) {
        const x = ring[i - 2],
          y = ring[i - 1],
          bottom = ring[i + 1];
        if (row < y !== row < bottom) xs.push(Math.round(x + ((row - y) * (ring[i] - x)) / (bottom - y)));
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i < xs.length; i += 2) box(xs[i], row, xs[i + 1] - xs[i] + 1, 1, color);
    }
    line(ring, color);
  }
  function stamp(x, y, rows, palette) {
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) if (palette[row[i]]) box(x + i, y + j, 1, 1, palette[row[i]]);
    });
  }
  function star(x, y, color, r = 2) {
    box(x - r, y, 2 * r + 1, 1, color);
    box(x, y - r, 1, 2 * r + 1, color);
    if (r > 2) box(x - 1, y - 1, 3, 3, color);
    box(x, y, 1, 1, white);
  }
  // Only stroke the outside of the combined layers. Internal lines, highlights
  // and contact shadows are authored separately for each material.
  function finish(outline) {
    if (!surface) {
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');
      surface = { canvas, ctx, frame: ctx.createImageData(W, H) };
    }
    const { canvas, ctx, frame } = surface;
    const dst = frame.data;
    for (let i = 0; i < pixels.length; i++) {
      const neighbor = pixels[i - W] || pixels[i + W] || pixels[i - 1] || pixels[i + 1];
      const rgb = pixels[i] || (neighbor ? outline : 0);
      dst[4 * i] = rgb >> 16;
      dst[4 * i + 1] = (rgb >> 8) & 255;
      dst[4 * i + 2] = rgb & 255;
      dst[4 * i + 3] = rgb ? 255 : 0;
    }
    ctx.putImageData(frame, 0, 0);
    return canvas;
  }
  return { box, oval, rect, line, shape, stamp, star, finish };
}

function eyes(p, mood, x, y, gap, color = ink) {
  for (const left of [x, x + gap]) {
    if (mood.closed) p.box(left - 1, y + 2, 4, 1, color);
    else if (mood.happy) p.line([left - 1, y + 2, left, y + 1, left + 1, y + 1, left + 2, y + 2], color);
    else {
      p.box(left + mood.look, y, 2, 4, color);
      p.box(left + mood.look, y, 1, 1, white);
    }
  }
}

// Nimbus — a pair of closed-back headphones around a small storm cloud.
// The equalizer in the left earcup follows the work beat.
function nimbus(p, m) {
  const { oval, rect, box, line, stamp } = p;
  const blue = 0x4288ee,
    sky = 0x77bcff,
    ice = 0xb6e5ff,
    snow = 0xe7fbff;
  const navy = 0x242960,
    violet = 0x5752c3,
    cyan = 0x38edfa;
  oval(23, 19, 15, 15, navy);
  oval(23, 19, 14, 14, 0x737bdf);
  oval(23, 20, 14, 13, 0x373890);
  oval(23, 19, 12, 12, ink);
  line([12, 11, 16, 7, 20, 6, 24, 6], ice);
  for (const x of [15, 27]) {
    const y = 36 + (x === 15 ? m.step : -m.step);
    rect(x + 1, y - 4, 5, 7, navy);
    rect(x, y, 7, 5, navy);
    rect(x + 1, y, 5, 3, blue);
    box(x + 2, y, 3, 1, ice);
  }
  // Stepped cumulus silhouette. Each band recedes toward the light.
  for (const [x, y, r, s] of [
    [17, 25, 9, 10],
    [30, 25, 9, 10],
    [24, 29, 9, 7],
    [29, 19, 8, 8],
    [20, 17, 9, 9],
  ]) {
    oval(x, y, r, s, blue);
  }
  for (const [x, y, r, s] of [
    [16, 24, 8, 9],
    [30, 24, 8, 9],
    [24, 28, 8, 6],
    [29, 19, 8, 7],
    [20, 17, 9, 9],
  ]) {
    oval(x, y, r, s, sky);
  }
  oval(30, 18, 6, 6, ice);
  oval(19, 17, 8, 9, ice);
  oval(22, 23, 11, 8, ice);
  oval(30, 23, 6, 6, ice);
  oval(20, 16, 8, 7, snow);
  oval(29, 18, 6, 5, snow);
  oval(24, 22, 10, 6, snow);
  oval(20, 14, 6, 5, white);
  oval(17, 16, 4, 4, white);
  oval(29, 16, 3, 2, white);
  line([26, 12, 27, 14, 27, 16], ice);
  box(15, 12, 4, 1, white);
  // A detached curl and bright, rounded lobes lit from above.
  oval(18, 30, 6, 5, sky);
  oval(29, 30, 5, 5, sky);
  oval(28, 29, 5, 4, ice);
  oval(17, 29, 5, 4, ice);
  oval(17, 29, 4, 3, snow);
  oval(28, 29, 4, 2, snow);
  oval(15, 18, 4, 5, white);
  line([17, 11, 19, 10, 22, 10, 24, 12], ice);
  line([27, 12, 30, 12, 33, 15], sky);
  line([35, 29, 34, 31, 32, 32], blue);
  // Ear pads and an independent spectrum display.
  const lift = m.busy ? m.beat : 0;
  rect(35, 18 - lift, 7, 12, ink, 2);
  rect(36, 19 - lift, 5, 9, violet, 2);
  box(39, 21 - lift, 2, 5, cyan);
  rect(7, 16 - lift, 7, 14, navy, 2);
  rect(5, 18 - lift, 8, 11, ink, 2);
  rect(6, 19 - lift, 6, 9, violet, 2);
  rect(7, 19 - lift, 5, 8, 0x888dff);
  box(9, 19 - lift, 2, 1, white);
  rect(5, 20 - lift, 6, 7, navy);
  for (let i = 0; i < 3; i++) {
    const h = m.busy ? 1 + ((i + m.tick) % 4) : [2, 4, 2][i];
    box(6 + i * 2, 25 - lift - h, 1, h, cyan);
  }
  eyes(p, m, 18, 21, 11);
  line([23, 25, 24, 26, 25, 26, 26, 25], navy);
  stamp(
    20,
    29,
    ['...kkkk.', '..kwyyk.', '.kwyyk..', 'kyyyyyyk', 'kkkkyrk.', '..kyrk..', '.kyrk...', '.kkk....'],
    { k: 0x7a412a, y: gold, w: sun, r: 0xf18427 },
  );
  return 0x171a42;
}

// Flick — the tip of the plume moves before the rest of the tail.
function flick(p, m) {
  const { shape, line, box, oval, rect } = p;
  const rust = 0x9d3523,
    red = 0xe95721,
    orange = 0xff872b,
    light = 0xffbc57;
  const brown = 0x431e28,
    cream = 0xfff2cd,
    shade = 0xebad75,
    teal = 0x187b8a;
  const t = m.swing;
  shape(
    [24, 31, 31, 25, 33, 20 + t, 38, 16 + t, 44, 14 + t, 43, 20 + t, 45, 24, 43, 31, 39, 36, 33, 39, 23, 38],
    rust,
  );
  shape([27, 32, 34, 20 + t, 43, 16 + t, 42, 24, 43, 27, 40, 32, 35, 35, 26, 36], orange);
  shape(
    [35, 19 + t, 38, 16 + t, 44, 14 + t, 43, 20 + t, 45, 24, 43, 28, 40, 24, 39, 26, 37, 22, 35, 23],
    cream,
  );
  line([32, 25, 36, 20 + t, 40, 17 + t], light);
  line([30, 33, 34, 32, 37, 29], red);
  line([31, 29, 34, 24, 36, 23], light);
  line([38, 36, 34, 38, 30, 38], brown);
  line([40, 22, 42, 24, 43, 24], shade);
  box(42, 19 + t, 1, 2, white);
  oval(21, 33, 10, 7, brown);
  oval(21, 32, 9, 7, red);
  oval(21, 32, 6, 6, shade);
  oval(21, 31, 5, 6, cream);
  for (const x of [13, 23]) {
    const y = 37 + (x === 13 ? m.step : -m.step);
    rect(x, y, 6, 5, brown);
    box(x + 1, y + 1, 4, 2, 0x804332);
    box(x + 1, y + 1, 2, 1, shade);
  }
  box(19, 38, 4, 3, 0);
  // Diagonal leather strap, teal mail pouch and brass clasp.
  line([14, 28, 25, 36], brown);
  line([14, 29, 24, 36], rust);
  rect(24, 31, 9, 8, brown);
  rect(25, 32, 7, 6, 0x165069);
  box(25, 32, 7, 3, teal);
  box(26, 32, 5, 1, 0x58d8bf);
  box(28, 34, 2, 2, gold);
  for (const side of [-1, 1]) {
    const tip = 19 + 12 * side,
      y = 5 + (side > 0 ? m.beat : 1);
    shape([tip, y, tip - 8 * side, 13, tip, 23, tip + 2 * side, 14], red);
    shape([tip, y, tip - 4 * side, 9, tip + side, 11], brown);
    shape([tip, 10, tip - 5 * side, 16, tip, 19, tip + side, 14], rust);
    shape([tip, 11, tip - 4 * side, 16, tip, 16], 0xff966f);
  }
  shape(
    [
      5, 20, 10, 15, 14, 12, 22, 11, 26, 12, 31, 17, 34, 20, 32, 21, 34, 23, 29, 27, 21, 30, 14, 29, 9, 27, 4,
      23, 6, 22,
    ],
    red,
  );
  oval(19, 20, 11, 8, orange);
  shape([10, 16, 14, 12, 19, 12, 23, 13, 16, 14], light);
  line([12, 16, 15, 14, 17, 14], cream);
  shape(
    [
      5, 21, 10, 22, 14, 23, 19, 26, 25, 23, 32, 21, 31, 23, 34, 23, 29, 27, 21, 30, 15, 30, 9, 27, 5, 24, 8,
      24,
    ],
    shade,
  );
  shape(
    [5, 21, 11, 22, 14, 23, 19, 25, 24, 23, 32, 21, 30, 23, 33, 23, 27, 27, 20, 29, 13, 28, 7, 24, 10, 24],
    cream,
  );
  eyes(p, m, 12, 19, 12, brown);
  box(17, 24, 4, 1, brown);
  box(18, 25, 2, 1, brown);
  box(12, 17, 3, 1, cream);
  box(24, 17, 3, 1, cream);
  line([6, 23, 10, 24, 8, 24], shade);
  line([28, 24, 30, 23, 32, 23], shade);
  box(14, 15, 2, 1, light);
  box(23, 15, 2, 1, light);
  box(17, 29, 4, 1, white);
  return 0x391926;
}

// Orbit — draw the ring in two passes, with a moving satellite between them.
function orbit(p, m) {
  const { oval, box, line, star } = p;
  const purple = 0x6741c2,
    iris = 0x9662fb,
    lilac = 0xd7b1ff,
    plum = 0x371d66;
  const offset = m.swing;
  function ring(front) {
    for (let x = 2; x <= 46; x++) {
      const d = (x - 24) / 22;
      const depth = Math.sqrt(1 - d * d);
      const y = Math.round(24 - (9 + offset) * d + (front ? 5 : -5) * depth);
      const h = 1 + Math.round(1.5 * depth);
      box(x, y - h, 1, 2 * h + 1, plum);
      box(x, y - h + 1, 1, 2 * h - 1, front ? 0xee883c : 0xca6a46);
      if (h > 1) box(x, y - h + 1, 1, h, front ? gold : lightGold);
      if (front && x < 27 && h > 1) box(x, y - h + 1, 1, 1, sun);
    }
  }
  const lightGold = 0xf9ae42;
  ring(false);
  oval(24, 23, 15, 15, plum);
  oval(24, 23, 14, 14, purple);
  oval(23, 21, 13, 12, iris);
  oval(21, 18, 10, 8, 0xb882ff);
  oval(20, 15, 7, 4, lilac);
  line([12, 17, 16, 13, 20, 11, 24, 11], 0xffdaff);
  box(15, 14, 3, 2, white);
  box(19, 12, 3, 1, white);
  box(12, 18, 2, 2, white);
  line([10, 26, 13, 28, 19, 30], purple);
  line([28, 13, 31, 13, 35, 16], lilac);
  oval(30, 16, 2, 1, iris);
  oval(33, 18, 1, 1, purple);
  line([25, 35, 29, 34, 34, 30], 0xa06aff);
  eyes(p, m, 15, 21, 11, ink);
  box(20, 25, 3, 1, plum);
  ring(true);
  star(11, 32, white);
  const a = 3.7 + m.turn;
  const sx = 24 + Math.round(20 * Math.cos(a)),
    sy = 23 + Math.round(20 * Math.sin(a));
  oval(sx, sy, 2, 2, 0xd77334);
  oval(sx, sy - 1, 2, 1, gold);
  box(sx - 1, sy - 2, 2, 1, white);
  star(36, 6 + m.beat, sun);
  star(9, 39 - m.beat, lilac, 1);
  return 0x231943;
}

// Scout — two paws hooked over the lip of an open project folder.
function scout(p, m) {
  const { box, rect, line, shape, oval } = p;
  const night = 0x242338,
    fur = 0x33334b,
    rim = 0x686b8c,
    edge = 0xa35624;
  const t = m.swing;
  // A hook-shaped tail behind the folder.
  rect(38, 16 + t, 6, 20 - t, ink, 2);
  rect(36, 14 + t, 8, 8, ink, 3);
  rect(39, 17 + t, 4, 16 - t, fur);
  rect(37, 15 + t, 6, 6, fur, 2);
  line([38, 16 + t, 40, 16 + t, 42, 18 + t], rim);
  rect(6, 21, 30, 17, edge, 2);
  rect(6, 18, 12, 6, edge, 2);
  rect(7, 19, 10, 5, gold);
  rect(7, 22, 28, 14, 0xe79b37);
  const y = m.busy ? m.swing : m.beat;
  // Angular ear tufts, pink inner ears, blue-black reflected light.
  for (const side of [-1, 1]) {
    const x = 22 + 11 * side;
    const h = 7 + y + (side < 0 ? m.beat : 0);
    shape([x, h, x + side, 17 + y, x - 8 * side, 13 + y], ink);
    shape([x - side, h + 1, x, 16 + y, x - 7 * side, 13 + y], rim);
    shape([x - side, h + 3, x, 16 + y, x - 5 * side, 15 + y], 0xdb7979);
  }
  oval(22, 21 + y, 13, 10, ink);
  oval(22, 20 + y, 12, 9, fur);
  oval(22, 22 + y, 12, 7, night);
  line([13, 16 + y, 17, 13 + y, 22, 12 + y, 26, 13 + y], rim);
  box(16, 14 + y, 3, 1, 0x777a96);
  for (const x of [14, 26]) {
    if (m.closed || m.happy) line([x, 22 + y, x + 2, 21 + y, x + 4, 22 + y], sun);
    else {
      rect(x, 18 + y, 5, 6, 0xff931a, 2);
      rect(x, 18 + y, 5, 5, 0xffd34d);
      box(x + 2 + m.look, 18 + y, 1, 4, ink);
      box(x + 1, 19 + y, 1, 1, white);
    }
  }
  box(21, 23 + y, 3, 1, 0xffac9c);
  box(22, 24 + y, 1, 1, 0xf58189);
  for (const side of [-1, 1]) {
    line([22 + 11 * side, 22 + y, 22 + 16 * side, 21 + y], rim);
    line([22 + 11 * side, 23 + y, 22 + 15 * side, 24 + y], rim);
  }
  line([11, 15 + y, 11, 7 + y, 14, 10 + y], rim);
  line([29, 11 + y, 33, 7 + y, 33, 14 + y], rim);
  line([40, 16 + t, 42, 18 + t, 42, 22 + t], rim);
  line([37, 19 + t, 37, 17 + t, 39, 16 + t], 0x898ea8);
  rect(5, 27, 33, 14, 0x6f3622, 2);
  rect(6, 28, 31, 12, 0xef8d23);
  rect(6, 28, 30, 10, 0xffbf30);
  rect(7, 28, 29, 6, 0xffda59);
  box(7, 28, 29, 1, 0xfff5bf);
  line([7, 35, 7, 37, 9, 39, 30, 39], gold);
  // The label echoes a terminal prompt.
  rect(16, 31, 12, 7, 0xf29f28);
  rect(16, 31, 12, 6, 0xfff4ce);
  line([18, 32, 20, 34, 18, 36], 0x6d412d);
  box(22, 35, 4, 1, 0x6d412d);
  for (const x of [10, 28]) {
    const foot = 26 + (x === 10 ? m.step : -m.step);
    rect(x, foot, 6, 6, ink, 2);
    rect(x + 1, foot, 4, 5, fur);
    box(x + 2, foot, 2, 1, rim);
    box(x + 3, foot + 3, 1, 2, ink);
  }
  return 0x1a1425;
}

// Moss — a tiny windswept pine on a travelling outcrop.
function moss(p, m) {
  const { oval, box, line, shape, rect } = p;
  const pine = 0x124840,
    green = 0x238454,
    jade = 0x55b64c,
    lime = 0xb1db4c;
  const foot = 0x418577,
    shell = 0x224846,
    mint = 0x71cf93;
  const t = m.beat;
  for (const x of [15, 29]) {
    const y = 34 + (x === 15 ? m.step : -m.step);
    rect(x, y, 7, 7, shell, 2);
    rect(x + 1, y, 5, 6, foot);
    box(x + 1, y + 4, 3, 1, mint);
  }
  shape([35, 31, 44, 30, 40, 34, 34, 35], green);
  oval(26, 29, 14, 8, shell);
  oval(26, 30, 13, 6, 0xb7773e);
  oval(26, 30, 13, 5, 0xffd572);
  oval(26, 28, 14, 6, shell);
  oval(26, 27, 13, 6, foot);
  oval(27, 25, 11, 6, green);
  shape([17, 27, 17, 22, 23, 17, 31, 17, 37, 23, 39, 29, 32, 31, 31, 25, 25, 24, 22, 30], pine);
  shape([21, 21, 26, 17, 31, 18, 33, 21, 31, 24, 26, 23], jade);
  shape([33, 24, 34, 22, 37, 25, 38, 29, 33, 30], green);
  shape([24, 30, 26, 25, 30, 26, 31, 31, 26, 32], green);
  box(26, 26, 4, 1, jade);
  box(34, 25, 2, 1, jade);
  // Exposed roots and two separate shelves of foliage.
  shape([22, 21, 25, 18, 25, 15, 22, 11, 24, 10, 28, 13, 33, 11, 33, 14, 29, 16, 29, 19, 34, 21], 0x56392f);
  line([24, 20, 27, 18, 27, 14, 24, 11], 0xc38552);
  line([20, 21, 24, 20, 30, 21, 34, 21], lime);
  function canopy(x, y, r) {
    oval(x, y, r, 4, pine);
    oval(x - 1, y - 1, r - 1, 3, green);
    oval(x - 2, y - 2, r - 3, 2, jade);
    oval(x + 2, y - 2, 3, 2, jade);
    box(x - 4, y - 4, 4, 2, lime);
    box(x - 5, y - 3, 2, 2, lime);
    box(x + 1, y - 3, 2, 1, lime);
    box(x + 4, y + 1, 2, 1, jade);
  }
  canopy(33 + t, 12, 7);
  canopy(18 - t, 14, 7);
  canopy(23 + t, 9, 9);
  oval(13, 29, 9, 9, shell);
  oval(13, 29, 8, 8, foot);
  oval(12, 28, 8, 7, mint);
  oval(12, 26, 7, 5, 0x9be6a1);
  oval(12, 33, 6, 3, 0xffedb0);
  box(9, 23, 4, 1, 0xe8ffb3);
  box(7, 24, 2, 1, 0xe8ffb3);
  box(26, 28, 2, 1, jade);
  box(23, 35, 5, 1, 0xffeba0);
  box(30, 34, 2, 1, 0xffeba0);
  box(20 + t, 7, 3, 1, 0xe1f37f);
  box(28 + t, 9, 2, 1, lime);
  line([30, 13, 33, 12, 36, 12], green);
  eyes(p, m, 7, 27, 8);
  line([10, 32, 11, 33, 12, 33, 13, 32], shell);
  return 0x152e31;
}

// Echo — flukes pivot independently of the rising spray.
function echo(p, m) {
  const { oval, box, rect, line, shape } = p;
  const deep = 0x1263ae,
    shade = 0x058dc9,
    sea = 0x11bedb,
    sky = 0x52ebec,
    pale = 0xc4fbff;
  const t = m.swing;
  shape([28, 26, 36, 27, 40, 22 + t, 43, 23 + t, 42, 31, 37, 36, 26, 38], deep);
  shape([30, 26, 36, 27, 40, 21 + t, 43, 22 + t, 40, 30, 36, 33, 31, 34], sea);
  shape(
    [
      40,
      24 + t,
      35,
      22 + t,
      32,
      16 + t,
      37,
      16 + t,
      41,
      19 + t,
      44,
      15 + t,
      47,
      14 + t,
      46,
      21 + t,
      42,
      24 + t,
    ],
    deep,
  );
  shape(
    [
      40,
      22 + t,
      35,
      20 + t,
      32,
      16 + t,
      37,
      16 + t,
      41,
      19 + t,
      44,
      15 + t,
      47,
      14 + t,
      45,
      20 + t,
      42,
      22 + t,
    ],
    sea,
  );
  line([34, 17 + t, 37, 17 + t, 40, 19 + t], sky);
  line([42, 19 + t, 45, 16 + t, 46, 16 + t], sky);
  oval(19, 27, 16, 13, deep);
  oval(18, 26, 15, 12, shade);
  oval(18, 24, 14, 10, sea);
  oval(17, 21, 11, 7, sky);
  oval(18, 24, 12, 7, sea);
  line([6, 23, 8, 20, 13, 17, 18, 16], pale);
  box(10, 19, 3, 2, white);
  box(15, 17, 3, 1, white);
  box(7, 22, 2, 2, white);
  oval(17, 35, 11, 4, 0x7ccae8);
  oval(16, 34, 10, 4, pale);
  oval(15, 33, 8, 3, white);
  for (const x of [12, 16, 20]) line([x, 36, x + 1, 38], 0x9ee3f4);
  eyes(p, m, 9, 26, 12);
  line([14, 30, 15, 31, 17, 31, 18, 30], 0x104573);
  const f = m.busy ? m.swing : m.beat;
  shape([27, 30, 32, 32 + f, 34, 37 + f, 30, 38 + f, 26, 34], 0x135695);
  shape([27, 30, 31, 32 + f, 33, 36 + f, 30, 36 + f, 26, 33], shade);
  line([27, 30, 30, 31 + f, 32, 34 + f], sky);
  // Paired streams, separate airborne drops.
  line([18, 14, 17, 11, 14, 9 - t, 12, 9 - t], deep);
  line([20, 14, 21, 11, 24, 8 + t, 26, 8 + t], deep);
  box(18, 11, 3, 4, sea);
  box(19, 11, 1, 3, pale);
  for (const [x, y] of [
    [12, 9 - t],
    [26, 8 + t],
    [19, 5 - m.beat],
  ]) {
    rect(x - 1, y - 1, 3, 3, sea);
    box(x, y - 1, 1, 1, white);
  }
  return 0x122f58;
}

// Patch — the wrench turns in the taller claw, not with the carapace.
function patch(p, m) {
  const { box, line, shape, oval, rect } = p;
  const wine = 0x771c33,
    red = 0xc72b31,
    coral = 0xfd5140,
    salmon = 0xff9164,
    sand = 0xffdc96;
  const t = m.swing;
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const x = 24 + (13 - i * 4) * side,
        y = 34 + i * 2 + (i % 2 === 0 ? m.step : -m.step);
      shape(
        [
          x - side * 4,
          29,
          x + 3 * side,
          y - 3,
          x + 5 * side,
          y,
          x + 4 * side,
          y + 3,
          x + side,
          y,
          x - 4 * side,
          y - 1,
        ],
        wine,
      );
      line([x - side * 3, 30, x + 3 * side, y - 2, x + 4 * side, y + 1], coral);
    }
    oval(24 + side * 13, 27, 5, 4, wine);
    oval(24 + side * 14, 26, 4, 3, red);
  }
  // Left pincer.
  shape(
    [
      8,
      26 + t,
      3,
      23 + t,
      2,
      17 + t,
      4,
      13 + t,
      7,
      11 + t,
      7,
      17 + t,
      10,
      19 + t,
      12,
      14 + t,
      15,
      18 + t,
      15,
      22 + t,
      12,
      26 + t,
    ],
    wine,
  );
  shape(
    [
      7,
      25 + t,
      3,
      22 + t,
      2,
      17 + t,
      4,
      14 + t,
      7,
      11 + t,
      7,
      17 + t,
      10,
      19 + t,
      12,
      14 + t,
      14,
      18 + t,
      13,
      22 + t,
      10,
      24 + t,
    ],
    coral,
  );
  line([4, 20 + t, 4, 16 + t, 6, 14 + t], salmon);
  box(4, 16 + t, 2, 2, white);
  line([12, 16 + t, 13, 19 + t], salmon);
  // Steel spanner, a pair of inset notches in its jaw.
  const h = m.busy ? t : m.beat;
  shape(
    [
      34,
      6 + h,
      38,
      4 + h,
      37,
      9 + h,
      40,
      11 + h,
      44,
      7 + h,
      44,
      12 + h,
      41,
      15 + h,
      38,
      15 + h,
      36,
      23,
      31,
      21,
      35,
      14 + h,
      33,
      12 + h,
      33,
      8 + h,
    ],
    0x293452,
  );
  shape(
    [
      34,
      8 + h,
      37,
      5 + h,
      36,
      10 + h,
      40,
      12 + h,
      43,
      9 + h,
      43,
      12 + h,
      41,
      14 + h,
      37,
      14 + h,
      35,
      21,
      33,
      20,
      36,
      14 + h,
      34,
      11 + h,
    ],
    0x879aba,
  );
  line([34, 8 + h, 37, 5 + h, 36, 9 + h, 40, 12 + h, 43, 9 + h], 0xe3f3fa);
  line([35, 19, 37, 13 + h, 41, 13 + h], 0xbcd6ef);
  oval(39, 22, 6, 5, wine);
  oval(39, 21, 6, 5, red);
  oval(40, 20, 5, 4, coral);
  oval(41, 19, 2, 1, salmon);
  line([34, 19, 38, 21, 39, 22], wine);
  box(40, 18, 2, 1, white);
  for (const x of [17, 27]) {
    rect(x, 15, 5, 9, wine, 2);
    rect(x, 15, 4, 9, coral);
  }
  oval(24, 28, 13, 9, wine);
  oval(24, 27, 12, 8, red);
  oval(24, 26, 12, 7, coral);
  oval(24, 24, 10, 5, salmon);
  oval(24, 26, 10, 5, coral);
  oval(24, 32, 8, 3, 0xf78951);
  oval(24, 31, 8, 3, sand);
  line([15, 23, 18, 21, 23, 21], sand);
  box(14, 25, 2, 1, salmon);
  box(32, 25, 2, 1, salmon);
  for (const x of [16, 26]) {
    rect(x, 14, 7, 8, wine, 3);
    rect(x + 1, 15, 5, 7, coral, 2);
    box(x + 2, 15, 3, 1, salmon);
    box(x + 2, 21, 3, 2, coral);
  }
  box(20, 24, 2, 1, salmon);
  box(23, 23, 3, 1, salmon);
  box(28, 24, 1, 1, salmon);
  eyes(p, m, 18, 16, 10);
  line([22, 27, 23, 28, 25, 28, 26, 27], wine);
  line([21, 32, 27, 32], salmon);
  return 0x41152a;
}

// Tempo — brass twin bells, an off-centre key and a moving minute hand.
function tempo(p, m) {
  const { oval, box, rect, line, shape } = p;
  const dark = 0x482330,
    red = 0xb24d25,
    brass = 0xe27a20,
    face = 0xfff7cf;
  for (const x of [14, 28]) {
    const d = x === 14 ? m.step : -m.step;
    rect(x - 1, 34 + d, 7, 8, dark, 2);
    rect(x, 35 + d, 5, 6, red);
    box(x + 1, 38 + d, 3, 2, gold);
  }
  const t = m.busy ? m.swing : 0;
  rect(22, 6, 4, 7, dark);
  rect(20 + t, 5, 8, 4, dark);
  box(21 + t, 6, 6, 2, 0x9b7552);
  for (const side of [-1, 1]) {
    const x = 24 + side * 11,
      y = 11 + side * t;
    oval(x + side * 2, y - 5, 1, 1, dark);
    oval(x, y, 7, 5, dark);
    oval(x, y, 6, 5, brass);
    oval(x - 1, y - 1, 5, 4, gold);
    line([x - 5, y, x - 4, y - 2, x - 1, y - 4], sun);
    box(x - 3, y - 3, 3, 1, white);
    shape([x + side * 7, y + 3, x - side * 4, y - 2, x - side * 5, y, x + side * 6, y + 6], dark);
    line([x + side * 6, y + 3, x - side * 4, y - 2], sun);
  }
  oval(24, 25, 15, 15, dark);
  oval(24, 25, 14, 14, red);
  oval(24, 24, 14, 14, brass);
  oval(23, 23, 13, 13, gold);
  line([11, 23, 12, 19, 17, 14, 21, 12], sun);
  box(13, 18, 2, 2, white);
  oval(24, 25, 12, 12, dark);
  oval(24, 25, 11, 11, 0xe7a862);
  oval(24, 26, 11, 10, face);
  for (const [x, y] of [
    [23, 15],
    [14, 24],
    [32, 24],
    [23, 33],
  ])
    box(x, y, 2, 2, brass);
  const angle = m.turn - 0.9;
  const hand = Math.sin(angle) > 0 ? 4 : 6;
  line([24, 23, 24 + Math.round(hand * Math.cos(angle)), 23 + Math.round(hand * Math.sin(angle))], 0xe5472d);
  line([20, 20, 24, 23], dark);
  oval(24, 23, 1, 1, dark);
  eyes(p, m, 18, 25, 10, dark);
  line([23, 30, 24, 31, 25, 30], red);
  return 0x301c29;
}

// Lumen — a warm flame lives inside a midnight-blue railway lantern.
function lumen(p, m) {
  const { rect, box, shape, line, oval, star } = p;
  const navy = 0x1b263d,
    steel = 0x365571,
    edge = 0x7492a7,
    shine = 0xb5dbda;
  const amber = 0xde561d,
    orange = 0xff9328;
  // The empty handle is intentionally transparent.
  for (const x of [18, 28]) rect(x, 5, 3, 8, steel);
  rect(19, 3, 11, 4, navy);
  box(20, 4, 8, 1, edge);
  for (const x of [10, 36]) {
    rect(x, 18, 3, 19, navy);
    box(x + 1, 20, 1, 13, edge);
    rect(x - 1, 21, 5, 6, navy);
    box(x, 22, 3, 3, gold);
  }
  rect(12, 16, 25, 22, navy, 3);
  rect(13, 17, 23, 20, amber, 3);
  rect(14, 19, 21, 17, orange, 3);
  oval(24, 29, 9, 7, gold);
  const t = m.swing;
  shape([17, 31, 18, 26, 22, 22, 22 + t, 18, 26, 20, 29, 26, 31, 24, 32, 31, 28, 35, 20, 35], sun);
  shape([18, 31, 20, 27, 24, 24, 24 + t, 21, 27, 25, 28, 30, 30, 29, 29, 33, 23, 35, 20, 34], 0xfff8b3);
  line([15, 23, 15, 29, 17, 32], 0xffd568);
  box(16, 20, 2, 3, white);
  box(18, 20, 2, 1, sun);
  box(32, 22, 1, 2, sun);
  eyes(p, m, 19, 27, 8, navy);
  shape([10, 17, 12, 14, 18, 11, 18, 9, 30, 9, 30, 11, 36, 14, 38, 17, 36, 18, 12, 18], navy);
  shape([12, 16, 17, 13, 20, 12, 20, 10, 28, 10, 28, 12, 33, 14, 35, 16], steel);
  box(20, 10, 8, 2, navy);
  for (const x of [21, 24, 27]) box(x, 10, 1, 2, gold);
  line([15, 15, 20, 13, 23, 13], shine);
  box(11, 16, 26, 1, edge);
  box(13, 16, 6, 1, shine);
  rect(10, 36, 29, 6, navy, 2);
  box(13, 36, 23, 1, steel);
  box(12, 38, 25, 2, steel);
  box(13, 38, 7, 1, edge);
  rect(21, 36, 7, 5, navy);
  rect(22, 37, 5, 3, gold);
  box(23, 37, 2, 1, white);
  star(6, 16 - t, gold, 1);
  star(41, 10 + t, sun, 2);
  star(43, 31 - t, gold, 1);
  return 0x121527;
}

const artists = new Map([
  ['studio-nimbus', nimbus],
  ['studio-flick', flick],
  ['studio-orbit', orbit],
  ['studio-scout', scout],
  ['studio-moss', moss],
  ['studio-echo', echo],
  ['studio-patch', patch],
  ['studio-tempo', tempo],
  ['studio-lumen', lumen],
]);

function indicator(p, mood, status, effect) {
  const { rect, box, line, stamp, star } = p;
  const { beat, tick } = mood;
  const badge = (color) => {
    rect(33, 1 + beat, 14, 13, ink, 3);
    rect(34, 2 + beat, 12, 11, color, 2);
    box(35, 13 + beat, 3, 2, ink);
  };
  const y = 4 + beat;
  if (status === 'waiting') {
    badge(0xffcf50);
    stamp(37, y, ['.####.', '##..##', '....##', '...##.', '..##..', '......', '..##..'], { '#': ink });
  } else if (status === 'failed') {
    badge(0xec4748);
    box(39, y, 2, 5, white);
    box(39, y + 6, 2, 2, white);
  } else if (effect === 'pet' || effect === 'shy' || effect === 'rub') {
    stamp(
      35,
      y - 1,
      ['.kkk.kkk.', 'kwwwkrrrk', 'kwrrrrrrk', 'krrrrrrrk', '.krrrrrk.', '..krrrk..', '...krk...', '....k....'],
      { k: 0x661d38, w: 0xffb6af, r: 0xff5261 },
    );
  } else if (effect === 'feed' || effect === 'light' || effect === 'workshop') {
    star(39, y + 2, gold, 3);
    star(46, y + 7, sun, 1);
  } else if (effect === 'cafe') {
    stamp(
      35,
      y - 1,
      [
        '..s..s...',
        '.s..s....',
        '..s..s...',
        '.........',
        'wwwwwwwww',
        'wccccww.w',
        'wwwwwwwww',
        '.wwwww...',
        '.........',
        'wwwwwww..',
      ],
      { s: 0xc6c8e3, c: 0xb8692c, w: white },
    );
  } else if (effect === 'library') {
    stamp(
      34,
      y,
      [
        '............',
        'pppp....pppp',
        'pwwwppppwwwp',
        'pwwwpwwpwwwp',
        'pwwwpwwpwwwp',
        'pwwwpwwpwwwp',
        'pwwwpwwpwwwp',
        'pppppwwppppp',
        '.....pp.....',
      ],
      { p: 0x9864f8, w: white },
    );
  } else if (effect === 'aurora') {
    p.oval(36, y + 6, 2, 1, 0xff7f85);
    p.oval(41, y + 1, 2, 1, 0x54e3b8);
    p.oval(45, y + 6, 2, 1, 0x9a96ff);
  } else if (effect === 'ocean' || effect === 'snow') {
    for (const [x, h] of [
      [36, 5],
      [44, 1],
      [43, 9],
    ]) {
      if (effect === 'snow') star(x, y + h, 0xbddfff, 1);
      else {
        p.oval(x, y + h, 2, 2, 0x66dfff);
        box(x - 1, y + h - 1, 2, 1, white);
      }
    }
  } else if (effect === 'train' || effect === 'forest') {
    box(36, y, 1, 12, 0xd99955);
    rect(36, y, 9, 6, effect === 'train' ? 0xff5b40 : white);
    box(37, y, 6, 1, sun);
  } else if (effect === 'mail' || status === 'delivered') {
    rect(33, y, 15, 11, ink);
    box(34, y + 1, 13, 9, white);
    line([34, y + 1, 40, y + 6, 46, y + 1], 0x336db8);
  } else if (status === 'done' || effect === 'highfive') {
    star(39, y + 2, gold, 4);
    star(46, y + 7, sun, 2);
  } else if (mood.happy) {
    badge(0x33d9a6);
    for (const d of [0, 1]) line([36, y + 3 + d, 39, y + 6 + d, 44, y + 1 + d], ink);
  } else if (status === 'review') {
    badge(0xcac0ff);
    rect(36, y, 7, 6, ink, 2);
    rect(37, y + 1, 5, 4, white);
    line([41, y + 5, 44, y + 8], ink);
  } else if (mood.busy) {
    rect(33, y - 1, 15, 9, ink, 2);
    for (let i = 0; i < 3; i++) box(36 + 4 * i, y + 2, 2, 2, (tick + i) % 3 === 0 ? white : 0x4eccff);
  } else if (status === 'sleep') {
    stamp(36, y + 5, ['bbbb', '..b.', '.b..', 'bbbb'], { b: 0x99aeff });
    stamp(41, y - 2, ['wwwww', '...w.', '..w..', '.w...', 'wwwww'], { w: 0x99aeff });
  } else if (status === 'stopped') {
    badge(0xc0c5db);
    box(37, y + 1, 2, 6, ink);
    box(41, y + 1, 2, 6, ink);
  }
}

// Keep the same coordinate system as drawSprite. A frozen thumbnail and a live
// resident share the same pose, including the status for reduced-motion users.
export function drawOriginal(ctx, id, options = {}) {
  const draw = artists.get(id);
  if (!draw) return;
  const { status = 'idle', still, dragging, progress = 0 } = options;
  const urgent = status === 'waiting' || status === 'failed';
  const time = still || status === 'stopped' ? 0 : options.time || 0;
  const effect = still || urgent ? '' : options.effect;
  const moving = !still && !urgent && !!dragging;
  const busy = status === 'working' || moving;
  const happy = !urgent && (!!effect || ['delivered', 'passed', 'done'].includes(status));
  const speed = busy ? 8 : status === 'sleep' ? 1 : 2.5;
  const phase = time * speed;
  const beat = Math.sin(phase) > 0.45 ? 1 : 0;
  const swing = Math.round(Math.sin(phase) * 2);
  const step = moving ? swing : busy ? Math.sign(swing) : 0;
  const closed = status === 'sleep' || (!still && time % 4.2 > 3.94);
  const look = status === 'review' ? Math.sign(swing) : urgent ? 1 : 0;
  const p = grid();
  // A short exported loop needs a whole revolution to avoid a jump at the seam.
  const turn = options.turn ?? time * (busy ? 3.4 : 0.55);
  const mood = { turn, busy, happy, beat, step, swing, closed, look, tick: Math.floor(time * 6) };
  const outline = draw(p, mood);
  const bitmap = p.finish(outline);
  const spin = effect === 'belly' || effect === 'mail';
  const leap = effect ? Math.sin(progress * Math.PI) : 0;
  const dx = effect === 'rub' || effect === 'light' ? Math.round(Math.sin(6 * progress) * 3) : 0;
  const dy = beat - Math.round(leap * 2);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  const pin = !options.hideIndicator && (status !== 'idle' || (effect && effect !== 'belly'));
  ctx.save();
  ctx.translate(160 + dx * 5 - (pin ? 10 : 0), 130 + dy * 5);
  const size = [0.9, 0.95, 1][options.stage] ?? 1;
  ctx.scale(size, size);
  if (spin) {
    ctx.rotate(progress * 2 * Math.PI);
    ctx.scale(0.8, 0.8);
  }
  if (moving && (dragging === 'left' || options.direction === 'left')) ctx.scale(-1, 1);
  ctx.drawImage(bitmap, -150, -130, 300, 260);
  ctx.restore();
  // Keep the pin upright during acrobatics, clear of ears, horns and tools.
  // Imported atlases get their pin from drawSprite instead.
  if (pin) {
    const marker = grid();
    indicator(marker, mood, status, effect);
    ctx.drawImage(marker.finish(ink), 38, 0, 19, 22, 242, 0, 76, 88);
  }
  ctx.restore();
}
