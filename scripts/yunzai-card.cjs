// Embedded by chat-code.cjs. Never insert model output as SVG/HTML, load a URL,
// evaluate code, or let the card choose a local path.
function zmReadPet(text) {
  function check(ok) {
    if (!ok) throw Error('伙伴绘图格式不完整');
  }
  check(typeof text === 'string' && text.length <= 24000);
  const pet = JSON.parse(text);
  check(
    pet &&
      typeof pet.name === 'string' &&
      pet.name.trim() &&
      pet.name.length <= 64 &&
      !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(pet.name) &&
      Object.keys(pet).length === 2 &&
      Array.isArray(pet.layers) &&
      pet.layers.length > 0 &&
      pet.layers.length <= 64,
  );
  const color = (v) => typeof v === 'string' && /^(?:none|#[0-9a-fA-F]{6})$/.test(v);
  const point = (n) => Number.isFinite(n) && n >= -100 && n <= 300;
  let budget = 1800;
  function path(data) {
    check(data.length <= 800 && /^[MLQCZ0-9.,\s-]+$/.test(data));
    const tokens = data.match(/[MLQCZ]|-?(?:\d+(?:\.\d*)?|\.\d+)|[^,\s]/g);
    check(tokens?.[0] === 'M' && (budget -= tokens.length) >= 0);
    const arity = { M: 2, L: 2, Q: 4, C: 6, Z: 0 };
    let i = 0,
      command = '';
    const normalized = [];
    while (i < tokens.length) {
      if (Object.hasOwn(arity, tokens[i])) command = tokens[i++];
      check(command);
      normalized.push(command);
      const len = arity[command];
      for (let k = 0; k < len; k++) {
        const n = Number(tokens[i++]);
        check(point(n));
        normalized.push(n);
      }
      if (command === 'M') command = 'L';
      if (command === 'Z') command = '';
    }
    return normalized.join(' ');
  }
  const layers = pet.layers.map((layer) => {
    check(Array.isArray(layer) && layer.length >= 2 && layer.length <= 5);
    const [fill, shape, stroke = 'none', width = 2, part] = layer;
    check(color(fill) && color(stroke) && (fill !== 'none' || stroke !== 'none'));
    check(Number.isFinite(width) && width >= 1 && width <= 8);
    check(part === undefined || part === 'eyes');
    if (Array.isArray(shape)) {
      check(
        shape.length === 4 &&
          shape.every(point) &&
          shape[2] > 0 &&
          shape[3] > 0 &&
          shape[2] <= 150 &&
          shape[3] <= 150,
      );
    } else check(typeof shape === 'string');
    return { fill, stroke, width, eye: part === 'eyes', shape: Array.isArray(shape) ? shape : path(shape) };
  });
  return { name: pet.name.trim(), layers };
}

// Match the 192 x 208 cells and nine action rows consumed by ui/sprite.js.
// Rasterize only when requested. The chat preview and the exported PNG use
// the same bounded drawing operations and poses.
function zmPetPainter(design) {
  const layers = design.layers.map((row) => {
    const ellipse = Array.isArray(row.shape);
    const path = new Path2D(ellipse ? undefined : row.shape);
    if (ellipse) path.ellipse(...row.shape, 0, 0, Math.PI * 2);
    return { ...row, path };
  });
  const eye = layers.find((l) => l.eye && Array.isArray(l.shape));
  const counts = [6, 8, 8, 4, 5, 8, 6, 6, 6];
  function draw(c, row, frame) {
    const phase = (frame / counts[row]) * Math.PI * 2;
    const wave = Math.sin(phase),
      hop = Math.abs(Math.sin(phase));
    const walking = row === 1 || row === 2;
    const turning = walking ? (row === 1 ? 1 : -1) : 0;
    const lean =
      turning * 0.1 +
      (row === 5
        ? wave * 0.07
        : row === 6
          ? -0.105 + wave * 0.045
          : row === 8
            ? 0.13
            : row === 3
              ? wave * 0.15
              : wave * 0.025);
    const lift = walking
      ? hop * 11
      : row === 4
        ? hop * 18
        : row === 3
          ? hop * 9
          : row === 7
            ? hop * 4
            : wave * 3;
    const blink = (row === 0 && frame === 1) || (row === 3 && frame === 2);
    c.save();
    c.beginPath();
    c.rect(1, 1, 190, 206);
    c.clip();
    c.translate(96 + (row === 5 ? wave * 6 : 0), 109 - lift);
    c.rotate(lean);
    const squash = row === 7 ? hop * 0.055 : row === 4 ? -hop * 0.035 : wave * 0.012;
    c.scale(0.81 * (1 + squash), 0.81 * (1 - squash));
    c.translate(-100, -100);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (const l of layers) {
      if (l.eye) {
        c.save();
        const y = eye?.shape[1] ?? 95;
        c.translate(row === 8 ? 4 : turning * 3, y + (row === 7 ? 3 : 0));
        c.scale(1, blink ? 0.13 : 1);
        c.translate(0, -y);
      }
      if (l.fill !== 'none') {
        c.fillStyle = l.fill;
        c.fill(l.path);
      }
      if (l.stroke !== 'none') {
        c.strokeStyle = l.stroke;
        c.lineWidth = l.width;
        c.stroke(l.path);
      }
      if (l.eye) c.restore();
    }
    c.restore();
  }
  function atlas() {
    const canvas = document.createElement('canvas');
    canvas.width = 1536;
    canvas.height = 1872;
    const ctx = canvas.getContext('2d');
    counts.forEach((count, row) => {
      for (let col = 0; col < count; col++) {
        ctx.setTransform(1, 0, 0, 1, col * 192, row * 208);
        draw(ctx, row, col);
      }
    });
    return new Promise((resolve, reject) =>
      canvas.toBlob((blob) => {
        canvas.width = canvas.height = 0;
        if (!blob) reject(Error('没有生成动作图，请重新预览'));
        else resolve(blob);
      }, 'image/png'),
    );
  }
  return { draw, atlas, counts };
}

function ZMYunzaiCard(props) {
  const h = react.createElement;
  const [pose, setPose] = react.useState(0);
  const [source, setSource] = react.useState(false);
  const [busy, setBusy] = react.useState(false);
  const [message, setMessage] = react.useState('');
  const [empty, setEmpty] = react.useState(false);
  const canvas = react.useRef(null);
  const design = react.useMemo(() => {
    try {
      return zmReadPet(props.code);
    } catch {
      return null;
    }
  }, [props.code]);
  const painter = react.useMemo(() => (design ? zmPetPainter(design) : null), [design]);
  react.useEffect(() => {
    if (!painter) return;
    const node = canvas.current,
      ctx = node.getContext('2d');
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    let visible = false,
      frame = 0,
      timer;
    function paint() {
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      ctx.clearRect(0, 0, 192, 208);
      painter.draw(ctx, pose, frame);
      frame = (frame + 1) % painter.counts[pose];
      if (visible && !document.hidden && !query.matches) timer = setTimeout(paint, pose === 0 ? 235 : 155);
    }
    function resume() {
      clearTimeout(timer);
      if (visible && !document.hidden) paint();
    }
    paint();
    const pixels = ctx.getImageData(0, 0, node.width, node.height).data;
    let area = 0;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 88) area++;
    setEmpty(area < 120);
    const observer = new IntersectionObserver((entries) => {
      visible = entries.at(-1).isIntersecting;
      resume();
    });
    observer.observe(node);
    document.addEventListener('visibilitychange', resume);
    query.addEventListener('change', resume);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', resume);
      query.removeEventListener('change', resume);
    };
  }, [painter, pose]);
  const button = (label, onclick, opts = {}) =>
    h('button', { type: 'button', onClick: onclick, ...opts }, label);
  if (!design)
    return h(
      'div',
      null,
      h('p', { role: 'status' }, '伙伴绘图不完整。可以请我按 /yunzai 格式重新画一版。'),
      h(ZMPlainCode, props),
    );
  async function use() {
    if (busy || empty) return;
    setBusy(true);
    setMessage('');
    try {
      const png = await painter.atlas();
      const reply = await window.zmzaiPetStudio.preview(design.name, new Uint8Array(await png.arrayBuffer()));
      setMessage(
        reply?.ok ? '已送到伙伴工坊，确认后才会保存。' : reply?.error || '工坊暂不可用，请稍后重试。',
      );
    } catch {
      setMessage('无法打开工坊，请重新预览。');
    } finally {
      setBusy(false);
    }
  }
  return h(
    'div',
    { 'data-yunzai-card': '' },
    h(
      'div',
      { className: 'zm-pet-face' },
      h('canvas', {
        ref: canvas,
        width: 384,
        height: 416,
        role: 'img',
        'aria-label': design.name + '的动作预览',
      }),
    ),
    h(
      'div',
      { className: 'zm-pet-body' },
      h('div', { className: 'zm-pet-title' }, design.name),
      h(
        'div',
        { className: 'zm-pet-poses', role: 'group', 'aria-label': '预览动作' },
        [
          [0, '日常'],
          [7, '工作'],
          [6, '等你'],
          [4, '庆祝'],
        ].map(([id, label]) => button(label, () => setPose(id), { key: id, 'aria-pressed': pose === id })),
      ),
      h(
        'div',
        { className: 'zm-pet-actions' },
        button(busy ? '制作动作图…' : '在工坊预览', use, {
          'data-yunzai-preview': '',
          disabled: busy || empty,
        }),
        button(source ? '收起画稿' : '查看画稿', () => setSource((v) => !v), { 'aria-expanded': source }),
      ),
      h(
        'div',
        { role: 'status' },
        empty ? '画面为空，请重新绘制。' : message || '继续回复即可修改，确认前不会更换桌宠。',
      ),
    ),
    source ? h('div', { className: 'zm-pet-source' }, h(ZMPlainCode, props)) : null,
  );
}
module.exports = { zmReadPet, zmPetPainter, ZMYunzaiCard };
