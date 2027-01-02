// Static room and furniture use distinct layers so dragging never repaints the landscape.
export function illustrate(canvas, home, { delivery, reminder, night, sleep }, base = true) {
  const { theme, styles, items } = home;
  const n = theme === 'default' ? home.stage : 5;
  const room = true,
    phase = delivery ? 2 : 1;
  const hues = {
    mail: ['#524786', '#e6a583'],
    workshop: ['#3e4666', '#ff8b68'],
    aurora: ['#08599f', '#57e3c6'],
    library: ['#342c67', '#b384dc'],
    cafe: ['#704061', '#ff9957'],
    forest: ['#1a575e', '#91d697'],
    ocean: ['#116194', '#61e4ea'],
    snow: ['#7897c4', '#c7f7ff'],
    train: ['#1e1559', '#c689c5'],
  };
  const palette = hues[theme] || (night ? ['#293575', '#f39a98'] : ['#5e99d9', '#ffd693']);
  const c = canvas.getContext('2d'),
    pi = Math.PI,
    ink = '#5a3d55',
    walnut = '#804340',
    light = '#ffedb4',
    wood = '#c77d52';
  let seed = 93;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  c.setTransform(2, 0, 0, 2, 0, 0);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  function grad(x, y, X, Y, ...cols) {
    const f = c.createLinearGradient(x, y, X, Y);
    cols.forEach((col, i) => f.addColorStop(i / (cols.length - 1), col));
    return f;
  }
  const vert = (y, h, ...p) => grad(0, y, 0, y + h, ...p);
  function form(q, fill, stroke = ink, w = 3) {
    if (fill) {
      c.fillStyle = fill;
      c.fill(q);
    }
    if (stroke && w) {
      c.lineWidth = w;
      c.strokeStyle = stroke;
      c.stroke(q);
    }
  }
  const path = (d, f, s, w) => form(new Path2D(d), f, s, w);
  const l = (d, f = ink, w = 2) => path(d, null, f, w);
  function rect(x, y, w, h, f, r = 0, s = ink, n = 3) {
    const q = new Path2D();
    q.roundRect(x, y, w, h, r);
    form(q, f, s, n);
  }
  const block = (x, y, w, h, f) => {
    c.fillStyle = f;
    c.fillRect(x, y, w, h);
  };
  function oval(x, y, rx, ry, f, s = ink, w = 2.5, t = 0) {
    const q = new Path2D();
    q.ellipse(x, y, rx, ry, t, 0, 2 * pi);
    form(q, f, s, w);
  }
  const glow = (x, y, r, col) => {
    const f = c.createRadialGradient(x, y, 0, x, y, r);
    f.addColorStop(0, col);
    f.addColorStop(1, col.slice(0, 7) + '00');
    block(x - r, y - r, 2 * r, 2 * r, f);
  };
  function put(x, y, z, angle, fn) {
    c.save();
    c.translate(x, y);
    c.scale(z, z);
    c.rotate(angle);
    fn();
    c.restore();
  }
  function star(x, y, r, f = '#ffe36f', edge = '#a4563b', a = 0) {
    const q = new Path2D();
    for (let j = 0; j < 10; j++) {
      let angle = (j * pi) / 5 - pi / 2 + a,
        k = r * (j % 2 ? 0.52 : 1);
      q[j ? 'lineTo' : 'moveTo'](x + k * Math.cos(angle), y + k * Math.sin(angle));
    }
    q.closePath();
    form(q, f, edge, Math.max(1, r * 0.13));
  }
  function sparkle(x, y, r, f = '#fff7c6') {
    put(x, y, r, 0, () => path('M0 -1Q.09 -.1 .68 0Q.08 .05 0 1Q-.08 .15 -.68 0Q-.07 -.1 0-1', f, null));
  }
  function scenery() {
    block(0, 0, 900, 540, vert(0, 400, ...palette, '#ffd182'));
    glow(158, 222, 310, '#fb9b934f');
    glow(805, 75, 290, '#73c8ff45');
    for (let j = 0; j < 160; j++) {
      const x = rnd() * 900,
        y = rnd() * 246,
        r = 0.32 + rnd() * 1.15;
      oval(x, y, r, r, '#fff9d9cb', null);
      if (j % 13 === 0) sparkle(x, y, 3 + rnd() * 4);
    }
    const mx = room ? 616 : 708,
      my = room ? 105 : 124;
    glow(mx, my, 110, '#ffdf85ab');
    oval(mx, my, 37, 37, '#fff1b9', null);
    oval(mx + 7, my - 10, 12, 9, '#ffe4a7', null);
    oval(mx - 16, my + 10, 6, 5, '#ffe4a7', null);
    for (const [x, y] of [
      [135, 128],
      [432, 54],
      [747, 180],
    ]) {
      put(x, y, 1, -0.42, () => {
        path('M0 1 Q23 -4 99 0Q33 0 0 2', grad(0, 0, 90, 0, '#ffffd6', '#ffeac400'), null);
        sparkle(0, 0, 4);
      });
    }
    for (let j = 0; j < 14; j++) {
      put(-80 + rnd() * 1020, 145 + rnd() * 117, 0.4 + rnd() * 0.85, 0.013, () =>
        path(
          'M-110 0Q-81 -5 -44 -7Q-22 -15 14 -12Q26 -19 41 -14Q64 -14 69 -8Q119 -9 175 -2Q50 1 -110 0',
          '#ffdfc050',
          null
        )
      );
    }
    function hill(y, h, col, frac, trees) {
      const q = new Path2D();
      q.moveTo(-1, 555);
      let arr = [];
      for (let x = -5; x < 910; x += 5) {
        const z =
          y +
          h *
            (0.43 * Math.cos(x * 0.012 + frac) +
              0.24 * Math.sin(x * 0.025 + frac) +
              0.19 * Math.sin(x * 0.005 + 3 * frac) +
              0.1 * Math.cos(x * 0.06) +
              0.09 * rnd());
        arr.push([x, z]);
        q.lineTo(x, z);
      }
      q.lineTo(906, 555);
      form(q, col, null);
      if (trees)
        for (const [x, y] of arr) {
          if (rnd() < 0.86) pine(x, y + 4, trees * (0.2 + 0.89 * rnd()), col);
        }
    }
    function pine(x, y, h, col) {
      put(x, y, h / 100, 0, () =>
        path(
          'M0 -100 -12 -66 -6 -67 -18 -48 -11 -49 -22 -28 -14 -31 -28 -8 -4 -11 -4 6 4 5 3 -11 28 -7 12 -33 22 -28 9 -53 17 -46 5 -70 11 -64Z',
          col,
          null
        )
      );
    }
    hill(274, 74, '#a777a0', 0.2, 0);
    hill(304, 58, '#765f99', 2, 7);
    hill(331, 29, '#504c83', 4.2, 13);
    block(0, 346, 900, 195, vert(346, 177, '#efb3a8', '#9789bd', '#6570ad', '#404a88'));
    for (let j = 0; j < 260; j++) {
      let x = rnd() * 900,
        y = 349 + rnd() * 150;
      block(x, y, 3 + rnd() * 35, rnd() * 1.9, '#fdd6ce37');
    }
    for (let j = 0; j < 92; j++) {
      let y = rnd() * 160;
      block(mx + (rnd() - 0.5) * (28 + y * 0.75) - 12, 348 + y, 2 + rnd() * 27, rnd() * 2.6, '#fff5bf85');
    }
    path('M-15 326Q82 340 96 357L240 372L225 379L305 386L-4 397Z', '#3b4578', null);
    path('M913 311Q807 324 763 357L661 370L766 371L692 381L905 387Z', '#49467e', null);
    for (let j = 0; j < 54; j++) {
      const x = 745 + rnd() * 140;
      oval(x, 361 - rnd() * 9, 1.1, 1.3, '#ffda88', null);
    }
    hill(533, 70, '#252e5f', 0.9, 43);
    for (let j = 0; j < 42; j++) {
      let x = rnd() * 940 - 20;
      pine(x, 550, (1.1 - Math.sin((x * pi) / 900)) * (30 + 150 * rnd()) + 26, '#1b2952');
    }
  }
  function grain(w, h, qty) {
    c.save();
    c.globalAlpha = 0.09;
    for (let j = 0; j < qty; j++) {
      let x = rnd() * w,
        y = rnd() * h;
      block(x, y, rnd() * 2 + 0.25, rnd() * 1.5 + 0.15, rnd() < 0.6 ? '#fff8ce' : '#5b335e');
    }
    c.restore();
  }
  function bookstack(x, y, w, h, col) {
    put(x, y, 1, -0.02, () => {
      rect(0, 0, w, h, col, 4);
      rect(5, 4, w - 6, h - 8, '#fff1bd', 2, walnut, 1.3);
      block(9, Math.round(h / 2), w - 10, 1, '#d3a171');
    });
  }
  function plant(x, y, z) {
    put(x, y, z, 0, () => {
      for (let i = 0; i < 7; i++) {
        let a = (i - 3) * 0.46;
        put(0, 7, 1, a, () => {
          let k = i % 2 ? 1 : 0.83;
          put(0, 0, k, 0, () => {
            path('M0 3Q-25 -33 -4 -57Q19 -46 0 3', i % 2 ? '#6aab74' : '#8cca82', '#425555', 2.7);
            l('M0 0L-3 -37', '#50866b', 2);
          });
        });
      }
      path('M-25 6H25L19 39Q3 44 -18 39Z', '#ec8664', ink, 3);
      rect(-28, 1, 56, 12, '#ffb17a', 4);
      l('M-18 19Q0 29 19 19', '#ffe095', 4);
    });
  }
  function shelf(x, y, w) {
    rect(x + 12, y + 5, w - 26, 22, '#964a40', 6, walnut);
    rect(x, y, w, 14, '#dc8751', 5, walnut);
    block(x + 6, y + 3, w - 13, 3, '#ffca79');
  }
  const inset = [190, 128, 62, 18, 0, 0][n],
    roof = [129, 95, 54, 18, 0, 0][n],
    deep = sleep;
  const soft = ['#d78e63', '#d2895d', '#d98861', '#c07756', '#866698', '#ba7549'][n];
  function sky() {
    scenery();
    if (n === 3) {
      for (const [x, y, z] of [
        [98, 139, 1.35],
        [471, 182, 1],
        [786, 108, 0.95],
        [263, 108, 0.66],
      ]) {
        put(x, y, z, 0, () => {
          path('M-81 0Q-68 -23 -34 -22Q-15 -45 8 -33Q35 -31 46 -16Q79 -16 94 0Z', '#ffe4d2a6', null);
        });
      }
      put(610, 104, 0.68, -0.19, () => {
        path('M-26 2Q-53 -38 -24 -61Q1 -86 28 -57Q55 -27 21 5L9 18H-8Z', '#f38265', ink, 3);
        path('M-6 14Q-28 -41 0 -68Q28 -36 7 14Z', '#ffda8b', walnut, 2);
        rect(-10, 17, 21, 14, wood, 3);
      });
    }
    if (n === 4) {
      block(0, 0, 900, 330, vert(0, 330, '#151743', '#372e79', '#9766b0', '#fdba98'));
      for (let k = 0; k < 5; k++) glow(85 + k * 149, 74 + k * 29, 180, k % 2 ? '#68c6f14f' : '#844cef58');
      for (let i = 0; i < 324; i++) {
        const x = rnd() * 900,
          y = rnd() * 315,
          r = rnd() * 1.5 + 0.25;
        oval(x, y, r, r, '#fff4cd', null);
        if (i % 23 === 0) sparkle(x, y, 4 + rnd() * 5);
      }
      put(556, 126, 1, -0.34, () => {
        glow(0, 0, 126, '#f79fdb72');
        oval(0, 0, 57, 57, vert(-55, 114, '#ffe7b0', '#ff9779', '#ba6396'), '#ffdc9e', 2);
        l('M-35 -34Q-1 -19 53 -17M-51 -12Q-14 3 52 3M-42 25Q-14 34 26 36', '#ffcf936e', 6);
        l('M-57 -12C-165 -6 -91 17 2 17S155 -9 57 -12', '#ffd993', 8);
        l('M-57 -20C-180 -18 -106 30 1 30S170 -16 57 -19', '#ffefba', 1.4);
      });
      l('M205 190L249 120L315 134L367 77L420 94', '#ffd68893', 1.8);
      for (const [x, y] of [
        [205, 190],
        [249, 120],
        [315, 134],
        [367, 77],
        [420, 94],
      ]) {
        glow(x, y, 16, '#ffe3a69f');
        sparkle(x, y, 9);
      }
      path(
        'M0 295Q99 239 196 291Q244 243 359 289Q450 254 500 277Q583 220 710 276Q820 209 911 260V331H0Z',
        '#8466ac',
        null
      );
    }
  }
  function lantern(x, y, z = 1) {
    put(x, y, z, 0, () => {
      l('M0 -132V-21', ink, 3);
      glow(0, 0, 83, '#ffe180b5');
      rect(-9, -23, 18, 10, wood, 1);
      oval(0, 2, 19, 22, '#ffdf78', walnut, 2);
      star(0, 3, 13, '#fffdbe', '#eca044');
      rect(-9, 21, 18, 5, wood, 2, walnut, 2);
    });
  }
  function tablet() {
    rect(93, 123, 119, 106, '#b66b46', 9);
    rect(102, 132, 101, 87, '#fff1c7', 4, walnut, 2.5);
    rect(129, 116, 45, 21, '#9c96ad', 6, ink, 2.8);
    for (let j = 0; j < 3; j++) {
      let y = 146 + 22 * j;
      rect(116, y, 11, 11, '#fffaf0', 2, '#806555', 2);
      if (!j || (j === 1 && phase) || (j === 2 && phase === 2))
        l('M115 ' + (y + 3) + 'l6 5 8 -10', '#4e9777', 3.5);
      l('M137 ' + (y + 5) + 'h' + [51, 42, 49][j], '#c5956c', 3);
    }
  }
  function planner() {
    rect(690, 95, 100, 112, '#a85843', 9);
    rect(685, 90, 109, 109, '#fff2c9', 8, ink, 3);
    rect(685, 90, 109, 29, '#e96459', 7);
    for (let i = 0; i < 4; i++) rect(703 + i * 24, 81, 7, 20, '#ffdfa1', 3, ink, 2);
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 5; i++)
        rect(699 + i * 18, 128 + j * 18, 10, 10, [0, 4].includes(i) ? '#ec9570' : '#c89e80', 2, null);
    if (reminder) {
      l('M758 111V166L769 155L780 166V111Z', '#cd4649', 3);
      path('M758 112V168L769 158L780 168V112Z', '#d53747', '#a02e3e', 2);
      star(769, 133, 9);
    } else oval(739, 151, 12, 12, null, '#d95352', 3);
  }
  function mat() {
    const palette =
      styles.rug === 1
        ? ['#cda8f1', '#8264b2']
        : styles.rug === 2
          ? ['#9aded7', '#2a9c9b']
          : [
              ['#8da7c4', '#6484ab'],
              ['#ec8c6f', '#d66163'],
              ['#89caba', '#398b89'],
              ['#f29564', '#c55e54'],
              ['#a491e5', '#62549a'],
              ['#e78066', '#ca625e'],
            ][n];
    put(450, 411, [0.65, 0.76, 0.86, 0.94, 1, 1][n], 0, () => {
      c.translate(-448, -410);
      oval(447, 419, 258, 66, '#91464d7a', null);
      oval(448, 413, 259, 67, '#a54b51', ink, 3);
      oval(448, 410, 258, 65, palette[0], walnut, 3);
      oval(448, 410, 244, 58, null, '#ffd783', 4);
      oval(448, 410, 232, 51, palette[1], '#994452', 2.2);
      for (let k = 0; k < 35; k++) {
        let a = (2 * pi * k) / 35;
        put(447 + 213 * Math.cos(a), 410 + 43 * Math.sin(a), 0.8, 0, () => sparkle(0, 0, 6, '#f9ab74'));
      }
    });
  }
  function furniture(item) {
    const { x, y, id: key } = item;
    if (key === 'leaf')
      put(x, y, 1, 0, () => {
        oval(0, 0, 40, 9, '#542a4459', null);
        plant(0, -44, 1);
      });
    if (key === 'bed')
      put(x, y, 0.91, 0, () => {
        oval(0, -3, 79, 13, '#71374263', null);
        rect(-75, -56, 150, 54, '#c67952', 22);
        for (let k = -3; k <= 3; k++) l('M' + k * 17 + ' -30v22', '#874943', 2);
        oval(0, -42, 72, 27, '#fdbf7c', ink, 3);
        path(
          'M-64 -43Q-79 -67 -49 -73Q-13 -63 26 -74Q59 -83 61 -53Q80 -23 53 -17Q4 -24 -36 -16Q-66 -5 -64 -43Z',
          '#ffb2a1',
          ink,
          3
        );
        l('M-46 -60Q-24 -49 -33 -32M51 -58Q34 -52 42 -38', '#d5696c', 3);
        star(4, -42, 16, '#ffe78a');
      });
    if (key === 'desk')
      put(x, y, 0.65, 0, () => {
        c.translate(-750, -419);
        oval(758, 409, 143, 25, '#6f384b5a', null);
        rect(643, 321, 221, 90, vert(330, 86, '#ac5341', '#e49a5c'), 7);
        rect(661, 347, 187, 47, '#995140', 4, walnut, 2);
        rect(664, 349, 181, 40, '#d18151', 4, walnut, 2);
        rect(648, 399, 28, 20, '#713940', 5);
        rect(831, 399, 27, 20, '#713940', 5);
        path('M644 285H858L890 321H616Z', '#ffbc6f');
        rect(613, 319, 276, 18, '#d7814d', 4);
        l('M621 323H881', '#ffcd81', 3);
      });
    if (key === 'deskLight')
      put(x, y, 0.77, 0, () => {
        rect(-5, -61, 10, 57, '#d59b5b', 3);
        oval(0, 0, 28, 7, '#d48949', ink, 2.7);
        glow(0, -42, 111, '#fff1a7b8');
        oval(0, -42, 11, 12, '#fff6a3', '#c76f31', 2);
        path('M-23 -83Q0 -88 22 -83L39 -47Q2 -37 -41 -47Z', vert(-85, 41, '#ed7751', '#ffd75d'));
        l('M-9 -79L-16 -49M8 -79L16 -49', '#ffebb2', 2.7);
        star(0, -86, 11, '#ffe674');
      });
    if (key === 'book')
      put(x, y, 0.62, -0.047, () => {
        c.translate(0, -18);
        path('M-66 -23Q-28 -31 0 -16Q25 -28 59 -24L71 31Q26 24 0 38Q-30 24 -72 31Z', '#5570ae', ink, 4);
        path('M-58 -32Q-22 -40 0 -22Q25 -38 57 -29L66 23Q29 17 0 31Q-26 16 -64 23Z', '#fff1bd', ink, 3);
        l(
          'M0 -21V27M-49 -16Q-23 -17 -9 -10M-49 -5Q-31 -6 -12 0M-49 8Q-30 5 -12 12M11 11Q29 6 52 8',
          '#be966d',
          2.8
        );
        star(29, -8, 13, '#ffdb6d', '#d38a48', 0.1);
        path('M-17 14L-7 18L-8 50L-14 44L-21 48Z', '#ed5845', '#a53b40', 2);
      });
    if (key === 'mail')
      put(x, y, 0.77, 0, () => {
        c.translate(-141, -416);
        oval(123, 415, 117, 19, '#6b344b52', null);
        rect(101, 338, 42, 74, '#b76c43', 4);
        rect(81, 398, 84, 18, '#e39558', 6);
        const red = vert(272, 103, '#ff9c72', '#f16355', '#c43851');
        path('M61 368V315Q61 271 103 271H173Q218 272 218 315V371Z', red, ink, 4);
        path('M61 368V314C61 258 149 258 149 315V369Z', '#d44850', ink, 3.4);
        path('M69 361V315C68 270 141 270 141 315V361Z', vert(279, 85, '#f56354', '#e0434b'), '#ff9d6d', 3.3);
        rect(79, 307, 53, 10, '#692c43', 5, ink, 2);
        rect(52, 367, 178, 14, '#ed9559', 5);
        if (phase === 2) {
          put(185, 286, 0.85, 0.32, () => {
            rect(-35, -26, 70, 52, '#fff1b2', 5);
            l('M-32 -21L0 4L32 -21', '#ae784f', 2.5);
            star(0, 2, 11);
          });
          glow(178, 276, 64, '#fff5a678');
        }
        put(174, 328, 1, phase === 1 ? 1.55 : 0, () => {
          rect(-4, -77, 9, 79, '#f2aa55', 4, ink, 2.6);
          path('M0 -78L42 -78L34 -64L42 -50H0Z', '#ffd353');
        });
        oval(174, 328, 9, 9, '#ffd481', ink, 3);
        star(104, 340, 15, '#ffdb67', walnut, 0.14);
        l('M112 278H163', '#ffb28b', 4);
        l('M157 345H204', '#f68267', 2);
      });
    if (key === 'scope')
      put(x, y, 0.95, 0, () => {
        oval(0, 0, 80, 12, '#51264354', null);
        for (let d = -1; d <= 1; d++)
          put(0, -98, 1, d * 0.48, () => {
            rect(-6, 0, 12, 105, '#e8a65b', 4);
            rect(-7, 90, 14, 15, '#674a68', 3);
          });
        oval(0, -103, 18, 15, '#ffcb59', ink, 3);
        put(0, -117, 1, -0.52, () => {
          rect(-74, -10, 42, 21, '#efe2b0', 3);
          rect(-80, -12, 12, 25, '#4b568a', 3);
          path('M-50 -16L65 -31V31L-50 16Z', vert(-23, 49, '#a6d3ff', '#6276ca', '#4a488e'), ink, 3);
          rect(-52, -18, 11, 36, '#fcd77b', 2);
          rect(47, -31, 18, 62, '#ffc763', 5);
          oval(66, 0, 10, 28, '#b1ffff', ink, 3);
          l('M66 -17Q71 -6 70 4', '#fffadd', 3);
          star(8, 0, 13, '#ffda75', ink);
        });
      });

    if (key === 'list')
      put(x, y, 0.76, 0, () => {
        c.translate(-152, -229);
        tablet();
      });
    if (key === 'calendar')
      put(x, y, 0.79, 0, () => {
        c.translate(-740, -205);
        planner();
      });
    if (key === 'light' || key === 'lamp')
      put(x, y, 1, 0, () => {
        l('M0 -28V-85', ink, 3);
        glow(0, -34, 78, ['#ffdd81ac', '#ffc0e9ac', '#96faf4b7'][styles.light]);
        const color = ['#ffd978', '#ffafd8', '#86e5ff'][styles.light];
        if (key === 'lamp') path('M18 -6C-33 -38 4 -66 8 -70C-46 -59 -42 0 18 -6Z', color);
        else {
          oval(0, -34, 21, 25, color, ink, 3);
          star(0, -34, 15, light);
          rect(-11, -12, 22, 7, wood, 3);
        }
      });
    if (key === 'shelf')
      put(x, y, 1, 0, () => {
        const color = [wood, '#6ba385', '#8c85b1'][styles.shelf];
        rect(-58, -20, 116, 17, color, 6);
        for (let i = 0; i < 6; i++) {
          const h = [28, 36, 44, 37, 33, 28][i];
          rect(-47 + i * 16, -20 - h, 15, h, ['#df705b', '#8796c7', '#ffc465', '#80c9a1', '#b4678d', color][i], 3);
          block(-44 + i * 16, -33, 9, 3, '#ffdf89');
        }
      });
    if (key === 'hammock')
      put(x, y, 1, 0, () => {
        l('M-59 -6V-77Q2 9 59 -77V-6', ink, 6);
        path('M-59 -74Q0 -21 59 -74Q9 40 -59 -74Z', '#c3dfff');
        star(0, -30, 14);
      });
    if (['delivery', 'publish', 'tasks', 'days'].includes(key))
      put(x, y, 1, 0, () => {
        rect(-34, -69, 68, 67, '#b56145', 5);
        rect(-27, -62, 54, 53, '#fff2c2', 4);
        star(0, -35, 21, { delivery: '#f99582', publish: '#ffcf62', tasks: '#8297ef', days: '#70dec6' }[key]);
      });
    if (item.theme && key !== 'mail')
      put(x, y, 1, 0, () => {
        const [dark, bright] = palette;
        oval(0, -5, 69, 11, '#57204d45', null);
        if (key === 'workshop') {
          rect(-58, -55, 116, 47, bright, 6);
          for (const [x, y, r] of [
            [-24, -83, 29],
            [28, -66, 21],
          ])
            put(x, y, 1, 0, () => {
              for (let i = 0; i < 8; i++) put(0, 0, 1, (i * pi) / 4, () => rect(-6, -r - 5, 12, 17, '#ffcc74', 1));
              oval(0, 0, r, r, '#ffd071', ink, 3);
              oval(0, 0, r * 0.48, r * 0.48, dark);
            });
        } else if (key === 'aurora') {
          l('M-46 -3L0 -123L44 -3M0 -86V-4', ink, 8);
          rect(-52, -108, 104, 77, '#fffbe3', 4);
          l('M-43 -64Q-17 -87 2 -71T45 -80', bright, 9);
          star(6, -79, 21);
        } else if (key === 'library') {
          rect(-58, -128, 116, 124, dark, 4);
          for (let j = 0; j < 3; j++) {
            for (let i = 0; i < 7; i++) {
              const h = rnd() * 12 + 19;
              rect(
                -49 + i * 14,
                -13 - 38 * j - h,
                13,
                h,
                [bright, '#ec8274', '#fcd66c', '#abdfcc'][(i + j) % 4],
                2
              );
            }
            block(-56, -13 - 38 * j, 112, 5, wood);
          }
        } else if (key === 'cafe') {
          rect(-56, -97, 112, 90, bright, 6);
          rect(-46, -66, 92, 47, dark, 4);
          l('M-21 -66V-49M15 -66V-49', '#dbefe6', 9);
          rect(-24, -41, 46, 22, light, 7);
          oval(0, -41, 23, 6, '#754e42');
          for (let i = 0; i < 3; i++) oval(12 * i + 4, -82, 5, 5, light);
          l('M-22 -104Q-35 -110 -22 -123M7 -99Q-5 -116 8 -132', light, 3);
        } else if (key === 'forest') {
          path('M-67 -7L-7 -109L59 -96L69 -7Z', '#ffc15e');
          path('M-43 -7L-7 -109L32 -7Z', dark);
          path('M-24 -9Q-40 -27 -12 -42Q-11 -33 1 -22Q17 -39 10 -51Q45 -28 22 -9Z', '#ff805c');
          glow(0, -21, 63, '#ffd37494');
        } else if (key === 'ocean') {
          for (let j = 0; j < 5; j++)
            put(j * 22 - 44, -13, 1, j * 0.27 - 0.54, () => {
              l('M0 0V-66M0 -24Q-18 -35 -16 -52M0 -42Q18 -47 13 -65', ['#ffbaa6', bright, '#cc88dd'][j % 3], 11);
              oval(0, -91, 8, 8, '#f3ffff85', '#c3faff', 2);
            });
          oval(0, -12, 54, 14, '#ffdf98');
        } else if (key === 'snow') {
          rect(-61, -55, 122, 50, '#b9794a', 8);
          for (let x = -50; x <= 50; x += 20) l('M' + x + ' -8v-33', walnut, 3);
          oval(0, -52, 62, 24, light);
          oval(0, -51, 53, 19, bright);
          l('M-16 -66Q-40 -82 -16 -105M13 -68Q-4 -87 19 -112', '#fff2e6', 5);
        } else if (key === 'train') {
          rect(-9, -88, 18, 80, bright, 4);
          rect(-35, -13, 70, 11, wood, 4);
          oval(0, -83, 44, 44, bright, ink, 4);
          oval(0, -83, 35, 35, light);
          l('M17 -98L0 -83L-4 -109', ink, 4);
          star(0, -83, 7);
        }
      });
  }
  if (base) {
    sky();
    c.save();
    const inside = new Path2D();
    inside.roundRect(inset, roof, 900 - inset * 2, (n >= 3 ? 504 : 494) - roof, 14);
    if (n < 3) {
      l(inside, ink, 15);
      l(inside, '#f4b25e', 8);
    }
    c.clip(inside);
    if (n !== 3 && n !== 4) {
      c.save();
      c.translate(inset, 0);
      c.scale((900 - inset * 2) / 900, 1);
      const walls =
        styles.wall === 1
          ? ['#b087a3', '#f4c8bb']
          : styles.wall === 2
            ? ['#66979b', '#c6e5cb']
            : n === 5
              ? [palette[0], palette[1]]
              : ['#de8756', '#ffc987', '#ffda93', '#ec9b63'];
      const golden = vert(0, 338, ...walls);
      block(0, 0, 900, 504, golden);
      for (let x = 0; x <= 900; x += 54) {
        block(x, 0, 2, 340, '#99505637');
        block(x + 2, 0, 2, 339, '#fff1aa61');
        for (let j = 0; j < 5; j++) {
          let xx = x + rnd() * 44 + 6,
            y = rnd() * 260;
          l('M' + xx + ' ' + y + ' q-3 24 0 48 t-1 23', '#87434618', 1.5);
        }
      }
      glow(120, 130, 205, '#ffefb696');
      glow(732, 128, 225, '#fff3a97e');
      rect(-6, 266, 914, 90, vert(261, 99, '#aa5a4e', '#dc8755'), 0, walnut);
      for (let x = 2; x < 904; x += 51) {
        block(x, 269, 2.5, 80, '#8043409f');
        block(x + 3, 270, 2.6, 80, '#ffba6c8f');
      }
      rect(-5, 258, 910, 15, '#c76d44', 3, walnut);
      block(0, 261, 900, 3, '#ffc276');
      rect(-5, 335, 910, 16, wood, 3, walnut);
      block(0, 350, 900, 158, vert(346, 155, '#a55846', '#dd8652', '#f5b971'));
      for (const y of [352, 371, 397, 436, 488]) {
        block(0, y, 900, 2.5, '#974b3f');
        block(0, y + 3, 900, 1.5, '#ffe09c82');
      }
      for (let j = -7; j < 8; j++) l('M' + (450 + j * 90) + ' 350 L' + (450 + j * 146) + ' 510', '#8e4641', 2);
      for (let j = 0; j < 93; j++) {
        let x = rnd() * 900,
          y = 352 + rnd() * 154;
        l('M' + x + ' ' + y + ' q18 -1 47 0', '#733c343a', 1.4);
      }
      block(0, 0, 900, 15, '#733c3d');
      block(0, 15, 900, 9, '#a65642');
      for (let x of [0, 873]) {
        rect(x, -5, 28, 357, grad(x, 0, x + 26, 0, '#954b43', '#e48a52', '#914548'), 5, walnut);
        l('M' + (x + 11) + ' 56 q5 49 0 114 t0 123', '#813d365e', 2);
      }
      c.restore();
      if (n < 2) {
        for (let y = roof; y < 255; y += 31) {
          block(0, y, 900, 2, '#9c504039');
          block(0, y + 2, 900, 2, '#fff3c04a');
        }
        rect(inset, roof, 900 - 2 * inset, 15, '#ad6042', 4, walnut);
      }
      if (n === 0) {
        put(450, 211, 1, 0, () => {
          path('M-45 1L0 -45L45 1V47H-45Z', '#bd634c', ink, 3);
          path('M-54 0L0 -52L54 0L47 9L0 -34L-47 9Z', '#7990df', ink, 3);
          oval(0, 9, 22, 22, '#643d5a');
          star(0, 9, 15);
        });
        lantern(244, 197, 0.85);
      } else if (n === 1) {
        c.save();
        c.translate(450, 182);
        oval(0, 0, 82, 82, '#ffc273', walnut, 5);
        oval(0, 0, 71, 71, '#df825e', ink, 3);
        let q = new Path2D();
        q.arc(0, 0, 68, 0, 2 * pi);
        c.clip(q);
        put(-124, -70, 0.29, 0, scenery);
        rect(-4, -73, 8, 150, '#e89659', 2, walnut, 2);
        rect(-73, 1, 150, 7, '#e89659', 2, walnut, 2);
        c.restore();
        lantern(207, 174);
        lantern(694, 174);
      } else {
        c.save();
        if (n === 2) {
          c.translate(450, 171);
          c.scale(0.81, 0.81);
          c.translate(-450, -162);
        }
        const arch = 'M272 296V148 C272 -21 627 -21 627 148V296Z';
        path(arch, '#f1a363', ink, 29);
        l(arch, '#d88753', 23);
        l(arch, '#f6b962', 13);
        l(arch, '#864644', 5);
        c.save();
        c.clip(new Path2D(arch));
        put(267, 23, 0.41, 0, scenery);
        block(268, 239, 370, 61, vert(239, 61, '#262c59', '#24274f'));
        c.restore();
        for (const x of [335, 560]) rect(x, 61, 10, 230, '#db9057', 3, walnut);
        rect(274, 154, 353, 11, '#cc7245', 2, walnut);
        for (let k = 0; k < 2; k++) {
          c.save();
          if (k) {
            c.translate(900, 0);
            c.scale(-1, 1);
          }
          const drape = grad(237, 0, 354, 0, '#594883', '#8876c7', '#a49ee7', '#6255a2');
          path('M241 40Q248 121 238 177Q258 187 287 176Q325 129 362 30Q318 15 241 40Z', drape, ink, 3.5);
          path('M247 175Q222 269 236 306Q248 318 261 306Q282 321 311 296L283 174Z', drape);
          l('M286 46Q277 108 259 167M328 40Q308 113 275 163M259 190L250 291M274 193L282 291', '#55457e', 3);
          l('M305 51Q291 115 267 155M268 201L264 290', '#c7bdf9', 3);
          rect(239, 171, 50, 14, '#fdc151', 6, walnut);
          star(279, 179, 14, '#ffdf67');
          c.restore();
        }
        rect(263, 291, 374, 18, '#e7995b', 5, walnut);
        block(271, 294, 359, 4, '#ffdf91');
        c.restore();
      }
    } else {
      if (n === 3) {
        for (let x = 0; x < 901; x += 56) rect(x, 258, 13, 100, '#b56b4f', 4, walnut, 2);
        rect(0, 245, 900, 21, '#e99e62', 4, walnut);
        block(0, 249, 900, 4, '#ffda8a');
        for (let x of [48, 833]) rect(x, 14, 19, 348, wood, 4, walnut);
        for (let i = 0; i < 10; i++) {
          let x = i * 90;
          path('M' + x + ' 0h90v45q-45 45 -90 0Z', i % 2 ? '#fff1bd' : '#ef8266', ink, 2.6);
        }
        lantern(115, 145, 0.84);
        lantern(775, 145, 0.84);
      } else {
        for (let d of [-1, 1]) {
          c.save();
          c.translate(450, 0);
          c.scale(d, 1);
          path('M196 -18Q450 80 424 307H391Q417 80 196 7Z', '#ae7e80', ink, 4);
          l('M217 0Q442 92 414 305', '#ffd07c', 5);
          l('M167 0Q286 122 266 295', '#51436d', 9);
          l('M167 0Q286 122 266 295', '#a38bb2', 4);
          c.restore();
        }
        l('M0 185Q415 265 900 185', '#645079', 12);
        l('M0 182Q415 262 900 182', '#ddab80', 4);
        rect(-3, 291, 908, 64, '#53416e', 3);
        rect(-3, 286, 908, 13, '#da8a5e', 3);
        for (let x = 28; x < 900; x += 65) {
          oval(x, 321, 10, 10, '#83618c');
          star(x, 321, 7, '#ffdd77', null, 0.15);
        }
        lantern(96, 125, 0.93);
        lantern(814, 125, 0.93);
      }
      block(0, 350, 900, 158, vert(346, 155, '#a55846', '#dd8652', '#f5b971'));
      for (const y of [352, 371, 397, 436, 488]) {
        block(0, y, 900, 2.5, '#974b3f');
        block(0, y + 3, 900, 1.5, '#ffe09c82');
      }
      for (let j = -7; j < 8; j++) l('M' + (450 + j * 90) + ' 350 L' + (450 + j * 146) + ' 510', '#8e4641', 2);
      for (let j = 0; j < 93; j++) {
        let x = rnd() * 900,
          y = 352 + rnd() * 154;
        l('M' + x + ' ' + y + ' q18 -1 47 0', '#733c343a', 1.4);
      }
    }
    if (n === 5) {
      const cord = (x) => 10 + 38 * Math.sin((pi * (x + 8)) / 249) ** 2;
      let wire = 'M0 10';
      for (let x = 0; x < 912; x += 6) wire += 'L' + x + ' ' + cord(x);
      l(wire, '#794135', 3.4);
      for (let x = 34; x < 900; x += 51) {
        let y = cord(x);
        l('M' + x + ' ' + y + 'v10', '#694045', 2);
        glow(x, y + 9, 30, '#ffcf61d8');
        if ((x - 34) % 153 === 0) star(x, y + 17, 11, '#ffed85', '#a66039', 0.2);
        else oval(x, y + 10, 4.6, 6.9, '#fff5a4', '#bd6b34', 1.6);
      }
      for (const [x, y] of [
        [381, 81],
        [527, 75],
        [850, 132],
        [49, 154],
      ]) {
        l('M' + x + ' ' + cord(x) + 'V' + y, '#cf8a45', 1.8);
        glow(x, y, 30, '#ffdfa387');
        star(x, y, 14, '#ffe47f', '#b86c3a', 0.2);
      }
      plant(18, 342, 1.11);
      plant(898, 373, 1.18);
    }
    mat();
    c.restore();
    if (n < 3) {
      const top = roof - 72;
      path(
        'M' +
          (inset - 16) +
          ' ' +
          (roof + 13) +
          'L450 ' +
          top +
          'L' +
          (915 - inset) +
          ' ' +
          (roof + 14) +
          'v14L450 ' +
          (top + 23) +
          'L' +
          (inset - 16) +
          ' ' +
          (roof + 28) +
          'Z',
        soft,
        ink,
        5
      );
      l(
        'M' + (inset - 14) + ' ' + (roof + 16) + 'L450 ' + (top + 3) + 'L' + (910 - inset) + ' ' + (roof + 14),
        '#ffcc71',
        3
      );
      if (!n) star(450, top + 13, 22, '#ffea77', ink, 0.13);
      for (let k = 0; k < 2; k++) {
        const x = k ? 896 - inset : inset - 10;
        rect(x, roof + 28, 18, 460 - roof, '#b9664c', 6, walnut);
        block(x + 5, roof + 29, 3, 441 - roof, '#ef9259');
        plant(x + (k ? 48 : -43), 435, 1.4);
      }
    }

    if (n === 5) {
      for (let i = 0; i < 50; i++) {
        const x = 280 + 340 * rnd(),
          y = 84 + 180 * rnd();
        if (theme === 'snow' || theme === 'ocean') oval(x, y, 1 + 2 * rnd(), 1 + 2 * rnd(), '#f5fdffc0', null);
        else if (theme === 'aurora') l('M' + x + ' ' + y + 'l7 -28', '#61ffd523', 4);
        else if (theme === 'forest') glow(x, y, 5, '#fffabbc5');
        else if (theme === 'train') l('M' + x + ' ' + y + 'h31', '#ffecbf8a', 1.4);
        else sparkle(x, y, 2 + rnd() * 2);
      }
    }
    if (n === 3 || n === 4) {
      if (styles.wall) block(0, 0, 900, 310, styles.wall === 1 ? '#f77e8c3d' : '#41c9c53f');
    }
    if (!night && n < 4) block(0, 0, 900, 504, '#ffeeb817');
    if (night) block(0, 0, 900, 504, '#291c5119');
    grain(900, 504, 18000);
  } else {
    c.clearRect(0, 0, 900, 504);
    const order = { wall: 0, floor: 1, table: 2 };
    for (const i of items.filter((o) => !o.stored).sort((a, b) => order[a.layer] - order[b.layer] || a.y - b.y)) {
      c.save();
      if (i.flipped) {
        c.translate(i.x * 2, 0);
        c.scale(-1, 1);
      }
      furniture(i);
      c.restore();
    }
    if (deep) {
      block(0, 0, 900, 504, '#19204c55');
      glow(470, 392, 211, '#ffd37a52');
    }
  }
}
