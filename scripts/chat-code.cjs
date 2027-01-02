// Embedded in the chat client. Keep the host's streaming highlighter, fence
// metadata, selection and clipboard helpers. Math, diffs and custom renderers
// still take precedence over this ordinary Markdown code fence.
function ZMChatCode(props) {
  if (props.lang?.toLowerCase() === 'yunzai' && window.zmzaiPetStudio) {
    const h = react.createElement;
    if (props.streaming) return h('details', null, h('summary', null, '伙伴画稿尚未完成 · 查看原文'),
      h('pre', null, props.code));
    return h(ZMYunzaiCard, {code:props.code, labels:props.labels, lang:props.lang, key:props.code});
  }
  if (props.lang?.toLowerCase() === 'mermaid' && !props.streaming && window.zmConversation) {
    return react.createElement(ZMDiagram, props);
  }
  return react.createElement(ZMPlainCode, props);
}

function ZMPlainCode({ lang, code, streaming, labels }) {
  // Loading the local engine can overlap output, but never parse a partial fence.
  react.useEffect(() => {
    if (streaming && lang?.toLowerCase() === 'mermaid') window.zmConversation?.warm();
  }, [lang, streaming]);
  const ui = _deepseek_ai_dsh_client_ui_primitives_client;
  const h = react.createElement;
  const { codeLabel, wrapLabel, unwrapLabel } = labels.toolbarLabels;
  const zh = labels.copyLabel === '复制';
  const lines = react.useMemo(() => {
    let count = 1;
    for (let i = code.indexOf('\n'); i !== -1; i = code.indexOf('\n', i + 1)) count++;
    return count;
  }, [code]);
  const [wrap, setWrap] = react.useState(true);
  const [numbers, setNumbers] = react.useState(null);
  const numbered = numbers ?? (lines >= 4 && !!lang && !/^(text|plaintext|txt|console|output|log)$/.test(lang));
  const { copied, onCopy } = ui.useClipboardCopy(code);
  const action = (name, label, tip, onClick, child, pressed) =>
    h(ui.Tooltip, { label: tip, side: 'top', portal: true },
      h('button', { type: 'button', 'data-zm-code-action': name, 'aria-label': label,
        'aria-pressed': pressed, onClick }, child));
  const display = react.useMemo(() => new Map([
    ['typescript', 'TypeScript'], ['ts', 'TypeScript'], ['tsx', 'TSX'], ['javascript', 'JavaScript'],
    ['js', 'JavaScript'], ['jsx', 'JSX'], ['python', 'Python'], ['py', 'Python'], ['bash', 'Bash'],
    ['go', 'Go'], ['rust', 'Rust'], ['html', 'HTML'], ['css', 'CSS'], ['json', 'JSON'], ['sql', 'SQL'],
  ]).get(lang) || lang || codeLabel, [lang, codeLabel]);
  const lineLabel = zh ? '显示行号' : 'Show line numbers';
  const copyLabel = copied ? labels.copiedLabel : labels.copyLabel;
  return h('div', { className: 'zm-chat-code', role: 'group', 'aria-label': display },
    h('div', { 'data-code-block-banner': true, 'data-text-interaction-exclude': '' },
      h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': true, fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M4.5 5 1.5 8l3 3m7-6 3 3-3 3M9.5 3l-3 10' })),
      h('span', { className: 'zm-code-lang' }, display),
      h('span', { className: 'zm-code-length' }, zh ? lines + ' 行' : lines + (lines === 1 ? ' line' : ' lines')),
      h('div', { className: 'zm-code-actions' },
        lines > 1 && action('lines', lineLabel, numbered ? (zh ? '隐藏行号' : 'Hide line numbers') : lineLabel,
          () => setNumbers(!numbered), h('span', { 'aria-hidden': true }, '#'), numbered),
        action('wrap', wrapLabel, wrap ? unwrapLabel : wrapLabel, () => setWrap(!wrap),
          h(ui.IconWrapLinesOutlineRegular, { size: 16 }), wrap),
        action('copy', copyLabel, copyLabel, onCopy,
          h(copied ? ui.IconCheckOutlineRegular : ui.IconCopyOutlineRegular, { size: 15 })))),
    h(ui.CodeBlock, {
      code: code + '\n', lang, streaming, diff: false, showHeader: false,
      lineNumbers: numbered, wrap, toolbarLabels: labels.toolbarLabels,
      copyLabel: labels.copyLabel, copiedLabel: labels.copiedLabel,
    }));
}

// Unlabelled fences go straight to the primitives module instead of the
// language slot. Opt in from chat only, and leave the diff renderer intact.
function patchChatCode(source, required) {
  const anchor = 'function markdownLabels(t){return{code:{';
  const start = '/* zmzai-code:chat-fence */', end = '/* zmzai-code:chat-fence-end */';
  const i = source.indexOf(start), j = source.indexOf(end, i);
  if (i !== -1 && j < 0) throw Error('会话代码块标记不完整');
  const base = i < 0 ? source : source.slice(0, i) + source.slice(j + end.length);
  if (base.split(anchor).length !== 2) {
    if (required) throw Error('会话代码块接口发生变化');
    return source;
  }
  const renderer = 'zmChatCode:ZMChatCode,';
  return base.replace(anchor + renderer, anchor)
    .replace(anchor, () => start + [ZMChatCode, ZMPlainCode, require('./diagram.cjs').ZMDiagram, ...Object.values(require('./yunzai-card.cjs'))].join('\n') + end + anchor + renderer);
}

function patchFenceRenderer(source, required) {
  const anchor = 'function FenceCodeBlock({lang,code,streaming,labels,diff}){';
  const useChatCode = 'if(labels.zmChatCode&&!diff)return(0,react_jsx_runtime.jsx)(labels.zmChatCode,{lang,code,streaming,labels});';
  // Markdown also parses unfinished fences as code nodes. A closing fence
  // must occupy one more line than the opening marker and the source.
  const seat = 'MarkdownFenceSeat,{lang,authoredLang:language,meta,code:node.value,streaming:context.streaming';
  const legacy = seat + '||(lang.toLowerCase()==="mermaid"&&node.position&&node.position.end.line-node.position.start.line<=node.value.split("\\n").length)';
  const guarded = legacy.replace('lang.toLowerCase()==="mermaid"', '["mermaid","yunzai"].includes(lang.toLowerCase())');
  source = source.replace(legacy, guarded);
  if (!source.includes(guarded)) {
    if (required && !source.includes(seat)) throw Error('Markdown 围栏接口发生变化');
    source = source.replace(seat, guarded);
  }
  if (source.includes(anchor + useChatCode)) return source;
  if (source.split(anchor).length !== 2) {
    if (required) throw Error('Markdown 代码块接口发生变化');
    return source;
  }
  return source.replace(anchor, anchor + useChatCode);
}

// The host schema and the renderer both need the same fallback. Explicit
// preferences, including an existing 11px setting, still win on startup.
function patchCodeFont(source, required) {
  const spec = /(field:\s*["`]codeFontSize["`],\s*variable:\s*["`]--dsh-code-font-size["`],\s*min:\s*10,\s*max:\s*16,\s*default:\s*)(11|13)(?=\s*})/g;
  if (Array.from(source.matchAll(spec)).length !== 1) {
    if (required) throw Error('代码字号设置接口发生变化');
    return source;
  }
  return source.replace(spec, (_, prefix) => prefix + '13');
}

module.exports = { patchChatCode, patchFenceRenderer, patchCodeFont };
