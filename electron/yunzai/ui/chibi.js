// Original cel-shaded companions. Each layer uses the same 320 × 260 logical
// coordinates as drawYun, so the desktop hit mask follows the moving silhouette.
const paths = new Map();
function path(d) {
  if (!paths.has(d)) paths.set(d, new Path2D(d));
  return paths.get(d);
}

function mix(a, b, ratio) {
  return (
    '#' +
    [1, 3, 5]
      .map((i) =>
        Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - ratio) + parseInt(b.slice(i, i + 2), 16) * ratio)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

export function drawChibi(c, stage, state, time, fx) {
  const { species, body: hair, accent, mark } = fx.design;
  const cat = species === 'sakura',
    mage = species === 'luna',
    blade = species === 'ren',
    sky = species === 'sora';
  const ink = '#382940',
    dark = '#2d2949',
    skin = '#ffede2',
    gold = '#ffce58',
    light = '#fffcf3';
  const shade = mix(hair, cat ? '#a82358' : '#31224d', 0.34),
    glint = mix(hair, '#fffbea', 0.64);
  const cloth = mix(accent, '#25153d', 0.32),
    iris = cat ? '#dc4779' : mage ? '#6454c5' : sky ? '#2e96d8' : '#0bb5a2';
  const work = state === 'work',
    sleep = state === 'sleep' || state === 'closed',
    wait = state === 'ask',
    oops = state === 'fix',
    happy = state === 'done' || fx.feed > 0,
    review = state === 'review';
  const beat = Math.sin(time * (sleep ? 1.5 : work ? 6 : 2.9)),
    nod = beat * (sleep ? 2 : 1.8);
  const { outfit, look } = fx;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  function shape(d, fill, w = 3.5, line = ink) {
    const p = typeof d === 'string' ? path(d) : d;
    if (fill) {
      c.fillStyle = fill;
      c.fill(p);
    }
    if (w) {
      c.lineWidth = w;
      c.strokeStyle = line;
      c.stroke(p);
    }
  }
  function oval(x, y, rx, ry, fill, w = 0, line = ink, angle = 0) {
    const p = new Path2D();
    p.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
    shape(p, fill, w, line);
  }
  function at(x, y, angle, fn, scale = 1) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.scale(scale, scale);
    fn();
    c.restore();
  }
  function pair(fn) {
    for (const dir of [-1, 1]) {
      c.save();
      c.scale(dir, 1);
      fn(dir);
      c.restore();
    }
  }
  function star(x, y, r, fill = gold) {
    at(x, y, 0, () => shape('M0 -10L3 -4L10 -3L5 2L6 9L0 6L-6 9L-5 2L-10 -3L-3 -4Z', fill, 1.9), r / 10);
  }
  function gem(x, y, r, color) {
    oval(x, y, r, r, color, 2.6);
    oval(x - 1.8, y - r * 0.4, r * 0.45, r * 0.23, '#fff7da');
  }
  function blossom() {
    for (let i = 0; i < 5; i++)
      at(0, 0, (i * 2 * Math.PI) / 5, () => {
        shape('M-3 0Q-14 -9 -7 -16L-1 -14L4 -18Q14 -14 5 -2L0 3Z', light, 2.3, cloth);
        oval(0, -7, 2, 5, '#ffb3bf');
      });
    gem(0, 0, 5, gold);
  }
  function wing() {
    shape('M33 179Q57 169 73 146Q82 154 72 169L84 164Q93 187 65 198L72 204Q50 215 34 201Z', light);
    shape('M48 195Q69 187 76 176M58 205L66 199', null, 2.5, '#aba4ce');
  }
  // Keep the pointed hat inside the canvas during stacked float, jump and feed motions.
  c.save();
  c.translate(160, 21);
  c.scale(0.91, 0.91);
  oval(0, 238, 84, 8, '#29204125');
  c.translate(0, (happy ? -7 * Math.abs(beat) : 0) - (stage === 2 ? 3 : 0));
  if (fx.wings || stage === 2) pair(wing);
  if (mage || blade) {
    shape('M-32 147Q-45 209 -73 219Q-48 242 6 224Q49 239 74 222Q38 200 35 146Z', cloth);
    if (mage) {
      star(-48, 218, 6);
      star(51, 219, 5);
    }
  }
  if (blade)
    at(45, 177, 0.68, () => {
      shape('M-6 -66H6V57L0 69L-6 57Z', dark);
      shape('M-11 -29H11V-21H-11Z', gold, 2.6);
      shape('M-5 -61L5 -54L-5 -47L5 -40L-5 -33', null, 3, accent);
    });
  // Boots, tunic and sleeves. Paws rise independently when typing or waving.
  pair(() => {
    shape('M6 201H26L29 226Q40 236 26 239H10Q5 237 7 226Z', cat ? light : dark);
    shape('M8 227Q21 230 28 222L30 228Q40 236 26 239H10Q5 237 8 227Z', cloth, 2.4);
    shape('M10 224L26 220', null, 3, gold);
  });
  shape('M-23 145Q-24 175 -38 209Q0 219 38 209Q25 175 23 145Z', cat ? light : blade ? dark : accent);
  if (cat || mage) {
    shape('M-25 184H25L41 213Q1 224 -41 213Z', accent);
    shape('M-16 201L-21 215M-5 202L-6 216M6 202L7 217M17 201L21 215', null, 3, cloth);
    shape('M-27 185Q0 192 27 185L30 197Q0 203 -30 197Z', cat ? cloth : dark, 2.3);
  } else {
    shape('M-9 161L-3 211H8L10 160Z', light, 2.3);
    shape('M-33 193L-34 204L35 204L32 193Z', cloth, 2.3);
  }
  if (outfit === 'cafe' || outfit === 'workshop')
    shape('M-18 175H18L24 212H-24Z', outfit === 'cafe' ? '#946254' : '#6880c1', 2.6);
  const scarf = { scarf: '#ff7663', snow: '#e3fcff', forest: '#66bf75', mail: '#ffc457' }[outfit];
  shape('M-30 150Q-30 171 0 186Q31 175 30 152Z', scarf || accent, 3);
  if (blade || scarf) shape('M-19 172Q-56 158 -82 187L-75 197L-90 207Q-54 208 -21 179Z', scarf || accent, 3);
  if (cat) {
    pair(() => shape('M0 177Q-36 154 -23 191L0 184Z', accent, 2.5));
    gem(0, 182, 7, gold);
  } else star(0, 180, 8);
  pair((dir) => {
    const wave = dir === 1 && (wait || happy || fx.wave || fx.motion === 'pet');
    at(27, 172, wave ? -1.47 + beat * 0.21 : work ? 0.42 : review ? 0.13 : -0.26 + 0.066 * beat, () => {
      shape('M-8 -5Q14 -14 16 24L-11 26Z', cat ? light : blade ? dark : accent);
      oval(3, 31 + (work ? beat * dir * 4 : 0), 9, 10, skin, 3.2);
      shape('M-11 18H16V26H-12Z', cat ? accent : light, 2.4);
    });
  });

  // The head rotates at the collar. Hair tips and ornaments follow at a delay.
  at(0, 157 + nod + (sleep ? 6 : 0), wait ? -0.13 : sleep ? 0.108 : Math.sin(time * 1.4) * 0.026, () => {
    c.translate(0, -157);
    if (cat || mage)
      pair((dir) => {
        at(48, 89, Math.sin(time * 2 + dir) * 0.065, () => {
          shape(
            cat
              ? 'M-13 -25C40 -48 61 9 44 50Q38 77 51 84Q26 96 23 71Q15 88 23 99Q-12 85 -5 37Z'
              : 'M-23 -21Q43 -59 26 53Q25 89 47 105Q21 115 11 93L10 108Q-28 84 -19 47Z',
            shade,
          );
          shape('M13 -12Q34 5 19 47Q17 23 9 18Z', hair, 0);
        });
      });
    shape(
      'M-64 133C-93 108 -83 31 -17 29Q28 17 62 51Q91 83 68 137L66 156L52 148Q23 175 -34 161L-59 156L-55 144L-69 150Z',
      shade,
      4,
    );
    pair(() => oval(62, 126, 12, 13, skin, 3.6));
    shape('M-63 96Q-66 40 0 44Q67 38 64 106C68 148 41 164 0 165Q-69 163 -63 96Z', skin, 3.7);
    shape(
      'M-60 114Q-40 69 0 85L53 83L58 119L36 102L35 110L21 101L24 111L3 97Q-8 109 -23 111L-17 101Q-35 110 -51 110L-57 133Z',
      '#ffcdbf',
      0,
    );
    pair((dir) => {
      oval(43, 141, 12, 5, '#ffabb1');
      shape('M35 143L38 138M42 143L45 138M49 142L52 138', null, 1.7, '#e56777');
      const closed = sleep || happy || time % 4.9 > 4.77;
      if (closed) {
        shape(happy ? 'M14 128Q23 109 39 125L44 120' : 'M14 122Q26 134 39 122L44 122', null, 4.7);
      } else {
        at(27, 121, blade ? 0.083 : 0, () => {
          oval(0, 1, 15, 17, '#fffefe');
          const down = work || review ? 4 : 0;
          const paint = c.createLinearGradient(0, -15, 0, 15);
          paint.addColorStop(0, ink);
          paint.addColorStop(0.5, iris);
          paint.addColorStop(1, mix(iris, '#fff789', 0.67));
          oval(-1, down, 11.7, 15, paint, 2.4);
          oval(-1, down - 2, 6.2, 10, ink);
          oval(-5 * dir, down - 7, 4.7, 5, '#fff');
          oval(5 * dir, down + 6, 2.5, 2.5, '#fff');
          shape('M-15 -6Q-9 -21 11 -16L18 -20L16 -13L21 -14L15 -7L15 -1Q8 -18 -15 -6Z', ink, 1);
          shape('M-7 15Q1 18 7 15', null, 1.7, cloth);
        });
      }
      shape(oops || wait ? 'M13 95L36 102' : 'M15 98Q21 92 37 95', null, 3, cloth);
    });
    if (wait || sleep || oops) oval(0, 145, 4.3, 4, wait ? '#ee8493' : '#a45a69', 2.4);
    else if (happy) shape('M-10 141Q0 145 10 141Q0 168 -10 141Z', '#fa8494', 2.8);
    else shape(cat ? 'M-9 144Q-6 150 0 145Q6 150 9 144' : 'M-6 145Q0 150 6 145', null, 2.9);
    if (outfit === 'library' || outfit === 'ocean' || review) {
      pair(() => oval(27, 121, 20, 18, '#b8efff29', 3.3, outfit === 'ocean' ? '#0d7283' : dark));
      shape('M-7 120Q0 116 7 120', null, 3);
    }
    // Four silhouettes: twin tails and ears, crescent brim, tied bangs, goggles.
    if (cat)
      pair(() => {
        shape('M24 49Q48 21 73 20Q84 44 68 79Z', hair, 4);
        shape('M43 51Q59 33 67 32L68 55L63 51L64 62Z', '#eb6b85', 2.2, shade);
      });
    if (blade || sky) {
      shape(
        'M-60 132L-82 111L-73 109L-88 86L-76 83L-85 65L-61 64L-69 43L-40 46L-41 29L-23 36Q-12 16 10 17L4 31Q30 11 57 30L41 37L72 42L66 50L88 57L75 72L88 91L77 91L82 111L61 132L58 97L38 106L40 84Q32 99 0 106L7 95L-26 103L-12 80Q-29 97 -46 98L-42 84Q-57 102 -60 132Z',
        hair,
        4,
      );
      shape(
        'M-73 79L-62 84L-60 73L-38 64L-43 75L-3 58L-10 68L13 63L2 82L47 63L40 79L60 74L70 88L64 75L74 78Q49 38 4 43Q-34 40 -73 79Z',
        shade,
        0,
      );
      shape('M-5 53Q-21 80 -47 97M27 60Q23 91 2 104M41 67Q45 89 59 94', null, 2.2, ink);
      if (blade) {
        shape('M-69 59Q1 29 72 57L68 75Q1 51 -69 78Z', accent, 3);
        shape('M-23 45Q0 39 23 45L22 66Q0 61 -23 66Z', '#d3e9eb', 2.6);
        shape('M-6 59L2 47L8 57L-7 55', null, 2.5, dark);
        shape('M25 37Q20 61 8 76Q42 59 40 41', hair, 2.7);
      }
    } else {
      shape(
        cat
          ? 'M-57 147C-92 107 -86 33 -12 29Q21 26 31 39Q75 38 75 92Q76 130 57 149L55 107Q37 97 34 77L36 101Q12 98 3 79L-1 99L-24 102L-21 88L-32 102L-50 103L-53 132Z'
          : 'M-60 145C-93 77 -61 36 -4 35Q85 31 71 120L58 147L50 98Q29 94 23 80L26 103Q7 90 7 73Q-4 102 -39 108L-24 89L-51 109L-51 139Z',
        hair,
        3.7,
      );
      shape(
        'M-56 113Q-62 74 -33 59Q-43 62 -54 72L-52 60Q-76 90 -56 130ZM37 73Q61 88 61 129L67 106L62 91L68 96L59 78Z',
        shade,
        0,
      );
      shape('M-55 77Q-34 47 -5 51L-18 60L-11 61L-33 71L-30 63Z', glint, 0);
      shape('M18 74Q24 79 28 88M-36 85L-29 74', null, 2.1, shade);
      oval(36, 64, 10, 4, glint, 0, ink, 0.47);
      oval(-54, 84, 4, 3, light);
    }
    if (cat) {
      at(-66, 86, 0.26, () => {
        gem(0, 15, 8, gold);
        blossom();
      });
      at(61, 77, -0.3, () => {
        shape('M0 3Q-22 5 -20 -19Q-6 -18 0 -7Q15 -19 26 -9Q26 7 7 7L19 21L7 19L3 24L-5 8Z', accent, 3);
        gem(0, 0, 6, gold);
      });
    }
    if (mage) {
      shape('M-70 66Q-42 -1 5 13L68 28L33 39L65 65Z', cloth, 4);
      shape('M-54 43L-8 18L30 25L-1 26L-21 46Z', accent, 0);
      shape('M-66 54Q-8 28 49 46L68 62L-68 70Z', gold, 2.6);
      shape('M-99 93Q-83 48 5 49Q87 48 98 90Q-2 67 -99 93Z', accent, 4);
      shape('M-97 93Q-3 60 98 90L90 94Q0 77 -95 97Z', dark, 2);
      at(51, 57, 0.3, () => shape('M7 -17C-22 -22 -23 22 7 17Q18 15 21 5Q-6 20 7 -17Z', gold, 2.8));
      star(68, 31, 8);
      star(-60, 72, 7);
      star(-36, 58, 4, light);
      at(88, 91, beat * 0.11, () => {
        shape('M0 0V20', null, 2.8, cloth);
        star(0, 24, 8);
      });
    }
    if (sky) {
      shape('M-78 67Q0 32 77 67L74 87Q0 60 -76 87Z', cloth);
      pair(() => {
        oval(68, 111, 12, 21, cloth, 3.3);
        oval(74, 111, 8, 14, gold, 2.3);
        at(30, 57, 0.18, () => {
          oval(0, 0, 28, 21, gold, 3.2);
          oval(0, 0, 22, 15, '#4493c4', 2.3);
          shape('M-18 2Q-19 -10 -3 -11L-11 3L6 -10L-4 6Z', '#d9f9ff', 0);
        });
      });
    }
    if (['cap', 'train', 'aurora'].includes(outfit))
      at(-43, 45, -0.28, () => {
        shape(
          'M-22 2Q-21 -25 4 -20Q23 -20 21 3L-22 3Z',
          outfit === 'cap' ? gold : outfit === 'train' ? dark : '#77e9d3',
        );
        shape('M-29 3L22 2L16 9H-30Z', cloth, 2.6);
        star(0, -9, 6);
      });
    at(-48, mage ? 85 : 91, -0.26, () => {
      if (mark === 'star') star(0, 0, 11);
      if (mark === 'leaf') shape('M-9 6Q-12 -10 10 -10Q15 11 -9 6ZM-12 10L4 -3', '#8ce39a', 2.4);
      if (mark === 'heart') shape('M0 9Q-18 -2 -9 -9Q-4 -12 0 -6Q7 -15 11 -6Q14 -1 0 9Z', '#ff688f', 2.2);
      if (mark === 'moon') shape('M3 -11C-19 -10 -12 20 9 5Q-5 4 3 -11Z', gold, 2.2);
      if (mark === 'dots') for (const x of [-9, 0, 9]) gem(x, 0, 4, gold);
    });
  });
  if (work || review) {
    shape('M-42 229L-47 190Q-47 184 -41 184H41Q47 184 47 190L42 229Z', '#6371a2');
    shape('M-50 228H50L47 235H-47Z', '#d0e3f4', 3);
    star(0, 206, 10, '#fff9d2');
    if (work)
      at(44, 175, 0.1 + beat * 0.07, () => shape('M-7 -3L-9 -16M1 -1L9 -13M10 5L21 1', null, 4, '#efa036'));
  }
  if (wait || oops || sleep)
    at(100, 55 + nod, 0.1, () => {
      oval(0, 0, 19, 19, oops ? '#ffbb99' : light, 3);
      shape(
        sleep ? 'M-6 -7H6L-6 7H6' : wait ? 'M-7 -6Q-3 -14 5 -9Q11 -4 5 1L0 4' : 'M0 -10V3',
        null,
        4,
        dark,
      );
      if (!sleep) oval(0, 10, 2.2, 2.2, dark);
    });
  if (happy || fx.motion === 'mail') {
    star(-99, 62 + beat * 6, 13);
    star(101, 155 - beat * 6, 10);
  }
  // Each evolution carries its own badge on a short ribbon.
  if (stage || look)
    at(-46, 201, beat * 0.07, () => {
      const route = look >= 11 ? '#8bd9ff' : look >= 8 ? '#f98fac' : look >= 5 ? '#eca049' : accent;
      shape('M-11 1H11L12 23L0 16L-12 23Z', route, 2.5);
      gem(0, 0, 12, stage === 2 ? gold : light);
      if (look >= 11) shape('M-7 0L6 -6L2 6L0 1Z', route, 1.7);
      else if (look >= 8) at(0, 0, 0, blossom, 0.45);
      else if (look >= 5) shape('M-7 0L0 -7L7 0L0 7Z', route, 2);
      else star(0, 0, 8, route);
      const rank = look >= 5 ? ((look - 5) % 3) + 1 : stage;
      for (let k = 0; k < rank; k++) oval((k - (rank - 1) / 2) * 6, 14, 2.4, 2.4, light, 1.2);
    });
  c.restore();
}
