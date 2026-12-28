// Compiled into the chat module. Only display SVG as an inert image, never as markup.
function ZMDiagram(props) {
  const h = react.createElement, store = window.zmConversation;
  const { code } = props;
  const prefs = react.useSyncExternalStore(store.subscribe, store.read);
  const node = react.useRef(null), viewer = react.useRef(null), image = react.useRef(null);
  const [visible, setVisible] = react.useState(false);
  const [source, setSource] = react.useState(false);
  const [result, setResult] = react.useState(null);
  const [attempt, retry] = react.useReducer(n => n + 1, 0);
  const [message, setMessage] = react.useState('');
  const [zoom, setZoom] = react.useState(1);
  const board = prefs.style === 'board';
  const copy = _deepseek_ai_dsh_client_ui_primitives_client.useClipboardCopy(code);
  react.useEffect(() => {
    const observer = new IntersectionObserver(entries => {
      setVisible(entries[entries.length-1].isIntersecting);
    }, { rootMargin: '240px' });
    observer.observe(node.current);
    return () => observer.disconnect();
  }, []);
  react.useEffect(() => {
    if (!prefs.render || !prefs.ready) {
      setResult(null);
      return;
    }
    // Leave the existing preview in place to preserve scroll geometry. Hidden
    // diagrams catch up with the theme only when they re-enter the viewport.
    if (!visible || source || result?.code===code && result.board===board && result.dark===prefs.dark) return;
    const controller = new AbortController();
    store.diagram(code, prefs, controller.signal).then(data => {
      if (controller.signal.aborted || !data) return;
      const url = data.error ? null : URL.createObjectURL(new Blob([data.svg], { type: 'image/svg+xml' }));
      setResult({ width: data.width, height: data.height, error: data.error, code, board, dark:prefs.dark, url });
    });
    return () => controller.abort();
  }, [visible, source, code, prefs.render, prefs.ready, board, prefs.dark, attempt]);
  // Keep the previous image alive until React has swapped the DOM over to the next one.
  react.useEffect(() => () => {
    if (result?.url) URL.revokeObjectURL(result.url);
  }, [result]);
  const ready = result?.code === code && !!result.url;
  const failed = result?.code === code && result.error;
  const showCode = !prefs.render || prefs.failed || source || failed;
  const button = (label, onClick, extra) => h('button', { type: 'button', onClick, ...extra }, label);
  function open() {
    setZoom(1);
    viewer.current.showModal();
  }
  async function copyImage() {
    try {
      const canvas = document.createElement('canvas');
      const ratio = Math.min(2, 4096 / Math.max(result.width, result.height));
      canvas.width = Math.ceil(result.width * ratio);
      canvas.height = Math.ceil(result.height * ratio);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = getComputedStyle(node.current).backgroundColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (board) {
        ctx.fillStyle = prefs.dark ? '#444752' : '#dadfe5';
        for (let x = 8; x < result.width; x += 16) for (let y = 8; y < result.height; y += 16)
          ctx.fillRect(x * ratio, y * ratio, ratio, ratio);
      }
      ctx.drawImage(image.current, 0, 0, canvas.width, canvas.height);
      const png = new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error()), 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      setMessage('图片已复制');
    } catch { setMessage('复制失败，请重试'); }
  }
  react.useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 2000);
    return () => clearTimeout(timer);
  }, [message]);
  function drag(e) {
    const box = e.currentTarget;
    if (box.hasPointerCapture(e.pointerId)) {
      box.scrollLeft -= e.movementX;
      box.scrollTop -= e.movementY;
    }
  }
  function adjust(delta) { setZoom(old => Math.min(5, Math.max(0.5, old + delta))); }
  react.useEffect(() => {
    const dialog = viewer.current;
    if (!dialog) return;
    function wheel(e) { e.preventDefault(); adjust(e.deltaY > 0 ? -0.1 : 0.1); }
    dialog.addEventListener('wheel', wheel, { passive: false });
    return () => dialog.removeEventListener('wheel', wheel);
  }, [ready, showCode]);
  const strip = { className: 'zm-graph-tools', 'data-text-interaction-exclude': '' };
  return h('div', { ref: node, className: 'zm-graph', 'data-board': board, 'data-source': !!showCode },
    h('div', strip,
      h('span', { role: 'status' }, message || (failed ? '无法展示图表，已保留源码' : 'Mermaid')),
      failed && button('重新渲染', () => { setResult(null); setSource(false); retry(); }),
      !failed && prefs.render && button(showCode ? '图表' : '源码', () => setSource(!source)),
      !showCode && button(copy.copied ? '已复制' : '复制源码', copy.onCopy),
      ready && !showCode && button('复制图片', copyImage),
      ready && !showCode && button('放大', open)),
    showCode ? h(ZMPlainCode, props) : !ready ? h('div', { className: 'zm-graph-loading' }, '正在绘制图表…') :
      h(react.Fragment, null,
        h('div', { className: 'zm-graph-paper' },
          button(h('img', { ref: image, src: result.url, alt: 'Mermaid 图表', draggable: false,
            onError: () => setResult({ error: true, code }) }), open, {
              className: 'zm-graph-open', 'aria-label': '打开图表预览',
              style: { minWidth: Math.min(1400, result.width * 0.78) + 'px' },
            })),
        h('dialog', { ref: viewer, 'aria-label': '图表预览', 'data-text-interaction-exclude': '' },
          h('div', strip, h('span', null, '图表预览'),
            button('−', () => adjust(-0.25), { 'aria-label': '缩小' }),
            button(Math.round(zoom * 100) + '%', () => setZoom(1), { 'aria-label': '适应窗口' }),
            button('+', () => adjust(0.25), { 'aria-label': '放大一级' }),
            button('关闭', () => viewer.current.close())),
          h('div', { className: 'zm-graph-pan zm-graph-paper',
            onDoubleClick: e => { if (e.target === e.currentTarget) viewer.current.close(); },
            onPointerDown: e => e.currentTarget.setPointerCapture(e.pointerId), onPointerMove: drag },
            h('img', { src: result.url, alt: '图表大图', draggable: false,
              style: { width: zoom * 100 + '%', height: zoom * 100 + '%' } })))));
}
module.exports = { ZMDiagram };
