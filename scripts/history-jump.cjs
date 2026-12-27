// DSH already indexed the precise event, but its sidebar projection drops seq.
// Forward just the locator. No second search, transcript crawl or persistent state.
function patchSearchHost(source) {
  const anchor = 'highlights: hit.match.highlights';
  const previous = 'zmzaiSeq: hit.match.seq, ';
  if (source.split(anchor).length !== 2) throw Error('工作台全文搜索事件接口发生变化');
  return source.includes(previous + anchor) ? source : source.replace(anchor, previous + anchor);
}

// Send now for a search in the current chat, or when a newly opened chat
// subscribes. A second selection, reader input, or expiry cancels the request.
function visitHistory(host, result) {
  host.dispatchEvent(new Event('zmzai-search-cancel'));
  const { id, zmzaiSeq: seq, field, snippet, highlights } = result;
  if (!Number.isSafeInteger(seq) || seq < 0 || !['prompt', 'response'].includes(field)) return;
  const request = new AbortController();
  const { signal } = request;
  const cancel = () => request.abort();
  const timeout = setTimeout(cancel, 12_000);
  signal.addEventListener('abort', () => clearTimeout(timeout), { once: true });
  for (const type of ['pointerdown', 'keydown', 'wheel', 'zmzai-search-cancel']) {
    host.addEventListener(type, cancel, { signal, capture: true, passive: true });
  }
  const span = highlights?.[0];
  const term = span && snippet?.slice(span.start, span.end);
  const deliver = () => {
    const event = new CustomEvent('zmzai-search-jump', { cancelable: true, detail: { id, seq, field, term, signal } });
    if (!host.dispatchEvent(event)) host.removeEventListener('zmzai-search-ready', deliver);
  };
  host.addEventListener('zmzai-search-ready', deliver, { signal });
  deliver();
}

// Injected in ChatView, bound to one mounted session. All async loads stay
// under the native session's generation guard. Rendering needs an exact event
// in the expected role, never a guess based on similar words or a title.
function useHistoryJump(react, sessionId, scroll, railItems, loadThrough, openState, hasMore, loadingOlder, firstSeq) {
  const [hit, setHit] = react.useState(null);
  const active = react.useRef(null);
  react.useLayoutEffect(() => {
    const receive = e => {
      if (e.detail?.id !== sessionId || e.defaultPrevented || !Number.isSafeInteger(e.detail.seq)
        || !(e.detail.signal instanceof AbortSignal) || e.detail.signal.aborted) return;
      e.preventDefault();
      setHit(e.detail);
    };
    window.addEventListener('zmzai-search-jump', receive);
    window.dispatchEvent(new Event('zmzai-search-ready'));
    return () => window.removeEventListener('zmzai-search-jump', receive);
  }, [sessionId]);
  react.useLayoutEffect(() => {
    if (!hit) return;
    const { id, signal } = hit;
    const reset = () => setHit(null);
    if (id !== sessionId || signal.aborted) { reset(); return; }
    active.current = {};
    signal.addEventListener('abort', reset, { once: true });
    return () => {
      signal.removeEventListener('abort', reset);
      active.current.clear?.();
      active.current = null;
    };
  }, [sessionId, hit]);
  react.useLayoutEffect(() => {
    const visit = active.current;
    if (!visit || visit.clear || hit.signal.aborted
      || openState !== 'open' || !scroll.initialized || loadingOlder) return;
    const { seq, field, term } = hit;
    const root = scroll.listRef.current;
    const row = root?.querySelector('[data-zmzai-event="' + seq + '"]');
    if (!row) {
      if (!visit.requested && hasMore && firstSeq > seq && typeof loadThrough === 'function') {
        visit.requested = true;
        // A missing or failed history loader leaves the session open at its
        // native position. Never jump to an unrelated fallback turn.
        void Promise.resolve().then(() => {
          if (active.current === visit && !hit.signal.aborted) return loadThrough(seq);
        }).catch(() => { if (active.current === visit) setHit(null); });
      }
      return;
    }
    const kind = row.getAttribute('data-chat-flow-kind');
    if (field === 'prompt' ? !['user', 'steering'].includes(kind) : kind !== 'assistant-step') return;
    if (!row.getClientRects().length || row.closest('[hidden], [inert], [data-turn-process-hidden]')) return;
    const turn = railItems.find(item => item.turn === Number(row.getAttribute('data-chat-turn')));
    if (turn?.anchor.kind === 'loaded') scroll.navigateToTurn(turn);
    row.scrollIntoView({ block: 'center', behavior: 'instant' });
    const ranges = [];
    if (term && CSS.highlights) {
      const text = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      for (let node = text.nextNode(); node; node = text.nextNode()) {
        const offset = node.data.indexOf(term);
        if (offset < 0) continue;
        const range = new Range();
        range.setStart(node, offset);
        range.setEnd(node, offset + term.length);
        if (range.getClientRects().length) {
          ranges.push(range);
          break;
        }
      }
    }
    if (ranges.length) {
      CSS.highlights.set('zmzai-history', new Highlight(...ranges));
      const box = root.closest('[data-conversation-scroll]') ?? root;
      const rect = box.getBoundingClientRect();
      box.scrollTop += ranges[0].getBoundingClientRect().top - rect.top - rect.height * .4;
    }
    row.setAttribute('data-zmzai-search-hit', ranges.length ? 'text' : 'message');
    visit.clear = () => {
      row.removeAttribute('data-zmzai-search-hit');
      if (ranges.length) CSS.highlights.delete('zmzai-history');
    };
  }, [sessionId, hit, openState, scroll.initialized, loadingOlder, hasMore, firstSeq, railItems]);
}

function patchHistoryJump(name, source, required) {
  function replace(anchor, updated) {
    if (source.includes(updated)) return;
    if (source.split(anchor).length !== 2) {
      if (required) throw Error('工作台全文搜索定位接口发生变化 ' + name + ' ' + anchor);
      return;
    }
    source = source.replace(anchor, () => updated);
  }
  const workspace = name === 'dsh-client-ui-workspace';
  if (workspace) {
    replace('highlights:match.highlights', 'highlights:match.highlights,zmzaiSeq:match.zmzaiSeq');
    replace('currentId,onOpen:open,onUnarchive', 'currentId,onOpen:id=>open(id,result),onUnarchive');
    replace('const openSearchResult=(0,react.useCallback)(sessionId=>', 'const openSearchResult=(0,react.useCallback)((sessionId,result)=>');
  } else {
    const kind = '"data-chat-flow-kind":routedNode.kind,';
    replace(kind, kind + '"data-zmzai-event":routedNode.kind==="assistant-step"?(groupPart==="reasoning"?void 0:routedNode.data.finalNode?.seq):routedNode.kind==="user"||routedNode.kind==="steering"?routedNode.data.seq:void 0,');
  }
  const start = '/* zmzai-history-jump */', end = '/* /zmzai-history-jump */';
  const i = source.indexOf(start);
  if (i >= 0) {
    const j = source.indexOf(end, i);
    if (j === -1) throw Error('全文搜索定位标识不完整');
    source = source.slice(0, i) + source.slice(j + end.length);
  }
  const anchor = workspace ? 'setRevealSessionId(sessionId);' : 'const{listRef}=scroll;';
  const call = workspace ? '(' + visitHistory + ')(window,result);'
    : '(' + useHistoryJump + ')(react,sessionId,scroll,railItems,loadThrough,openState,hasMore,loadingOlder,firstSeq);';
  replace(anchor, anchor + start + call + end);
  return source;
}
module.exports = { patchSearchHost, patchHistoryJump, visitHistory };
