// Runs only in a sandboxed frame. No DOM from this document enters the workbench.
window.addEventListener('message', async event => {
  const port = event.ports[0];
  if (event.source !== parent || !port || parent === window) return;
  const { code, board, dark } = event.data;
  const ink = dark ? '#bad9ff' : '#154c89';
  const paper = board ? (dark ? '#202329' : '#fffefa') : (dark ? '#1b1c1f' : '#ffffff');
  const fill = dark ? '#21344d' : '#edf5ff';
  const border = dark ? '#435e80' : '#b7cfe9';
  const line = dark ? '#98aabe' : '#8594a6';
  const fontFamily = board ? 'Kaiti SC, STKaiti, KaiTi, PingFang SC, cursive' : 'system-ui, PingFang SC, sans-serif';
  try {
    if (typeof code !== 'string' || code.length > 24000 ||
        !/^(?:flowchart|graph|sequenceDiagram|stateDiagram-v2|erDiagram|classDiagram|mindmap|gantt|pie)\b/i.test(code.trimStart().replace(/^(?:%%[^\n]*\n\s*)+/, '')) ||
        /%%\s*\{|^\s*(?:---|click\s|link\s|links\s|cssClass\s)|(?:javascript|data|https?|file):|url\s*\(|@import/im.test(code) ||
        // Mermaid turns bare line breaks into SVG text lines with htmlLabels off.
        /<(?!br[ \t]*\/?>)\s*\/?\s*[a-z]/i.test(code)) {
      throw Error('Unsupported diagram');
    }
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', theme: 'base', suppressErrorRendering: true,
      look: board ? 'handDrawn' : 'classic', handDrawnSeed: 130, fontFamily,
      htmlLabels: false, maxEdges: 320, maxTextSize: 24000,
      flowchart: { htmlLabels: false, curve: 'monotoneX', nodeSpacing: 64, rankSpacing: 49, padding: 11, diagramPadding: 10 },
      sequence: { mirrorActors: false, actorMargin: 65, width: 138, height: 44 },
      themeVariables: {
        darkMode: dark, background: paper, fontFamily, fontSize: '16px',
        primaryColor: fill, primaryBorderColor: board ? ink : border, primaryTextColor: ink,
        secondaryColor: dark ? '#20443c' : '#dcf4e8', tertiaryColor: dark ? '#503f24' : '#fff0ce',
        lineColor: line, textColor: ink, edgeLabelBackground: paper,
        actorBkg: fill, actorBorder: border, actorTextColor: ink, signalColor: ink, signalTextColor: ink,
      },
      themeCSS: '.node rect, rect.actor {rx:12px;ry:12px} .edgeLabel {font-size:14px} .flowchart-link{stroke-width:1.5px}' +
        '.edgeLabel .background{fill:' + paper + '!important;opacity:1!important}' +
        '.edgeLabel text{paint-order:stroke;stroke:' + paper + ';stroke-width:4px;stroke-linejoin:round}',
    });
    const { svg } = await mermaid.render('zmgraph', code);
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const root = doc.documentElement;
    if (root.localName !== 'svg' || doc.querySelector('foreignObject,script,image,iframe,video,audio')) throw Error('Invalid SVG');
    const { width, height } = root.viewBox.baseVal;
    if (!(width > 0 && height > 0)) throw Error('Missing size');
    root.removeAttribute('style');
    root.setAttribute('width', Math.ceil(width));
    root.setAttribute('height', Math.ceil(height));
    port.postMessage({ svg: new XMLSerializer().serializeToString(root), width, height });
  } catch {
    port.postMessage({ error: true });
  } finally {
    port.close();
  }
});
