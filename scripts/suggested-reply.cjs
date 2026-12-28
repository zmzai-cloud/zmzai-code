// Only a running turn can arm generation. An already answered turn may
// read its own cache, never fall back to another model request.
function zmReplyController(generate, display, restore, discard) {
  let armed, active, last, tried;
  function cancel() {
    armed = undefined;
    if (!active) return;
    active.ticket.abort();
    active = undefined;
    display(null);
  }
  function dismiss() {
    if (active) discard?.(active.turn,active.endedAt);
    cancel();
  }
  function update({ scope, turn, endedAt, phase, live, busy, allowed }) {
    const key = JSON.stringify([scope, turn]);
    if (key !== last || !live) {
      cancel();
      tried = undefined;
    }
    last = key;
    if (!live) return;
    if (phase === 'running') {
      if (busy) armed = key;
      return;
    }
    if (phase !== 'answered' || !allowed) return cancel();
    if (busy) {
      if (active) cancel();
      return;
    }
    const fresh = armed === key;
    if (!fresh && (!restore || !endedAt || tried===endedAt)) return;
    armed = undefined;
    tried = endedAt;
    const ticket = new AbortController();
    active = {ticket,turn,endedAt};
    const result = fresh ? generate(turn,ticket.signal) : restore(turn,endedAt,ticket.signal);
    result.then(text => {
      if (active?.ticket === ticket && text) display({ key, text });
    }).catch(() => { if (active?.ticket === ticket) cancel(); });
  }
  return { update, cancel, dismiss };
}

// Embedded in the host's React module. Use the editor's own paste transaction for undo.
function useZMSuggestion({ useSession, useProjection, useSessions, useSessionStatus, sessionId, editor, eligible, running, submissionPending, historyOpen }) {
  const task = useProjection('zmzaiReply');
  const queued = useProjection('inbox', inbox => !!(inbox?.['next-turn']?.length || inbox?.['next-step']?.length));
  const plan = useProjection('plan', value => !!value?.pending);
  const pending = useSessionStatus(s => !!s.get(sessionId)?.pendingInteraction);
  const external = useSessions(s => !!s.byId[sessionId]?.origin);
  const model = useProjection('modelSelection');
  const attempted = useSession(s => s.promptAttempted);
  const failed = useSession(s => !!s.lastAgentError);
  const store = window.zmConversation;
  const prefs = react.useSyncExternalStore(store.subscribe, store.read);
  const [hint, display] = react.useState(null);
  const control = react.useMemo(() => zmReplyController(
    (turn,signal)=>store.suggest(sessionId,turn,signal), display,
    (turn,endedAt,signal)=>store.restore(sessionId,turn,endedAt,signal),
    (turn,endedAt)=>store.dismiss(sessionId,turn,endedAt)), [editor, sessionId, store]);
  const scope = JSON.stringify([sessionId, model?.next?.provider, model?.next?.model, prefs.revision]);
  // After restart DSH can serve the completed projection from a snapshot
  // without opening a live agent. Only an open, running turn may arm generation.
  const answered = task?.phase==='answered' && task.endedAt;
  const live = !!(editor && (historyOpen && attempted || answered) && !failed && !external && prefs.ready && prefs.suggest);
  const busy = running || submissionPending;
  const allowed = eligible && !queued && !pending && !plan;
  const root = () => editor?.getRootElement();
  function blank() {
    const el = root();
    return el?.isContentEditable && !el.textContent && !editor.isComposing() && !el.hasAttribute('data-composer-composing');
  }
  react.useLayoutEffect(() => {
    control.update({ scope, turn: task?.turn, endedAt: task?.endedAt, phase: task?.phase, live, busy, allowed: allowed && blank() });
  }, [control, scope, task, live, busy, allowed]);
  react.useLayoutEffect(() => {
    const {cancel,dismiss} = control;
    const el = root();
    const events = ['compositionstart', 'beforeinput', 'paste', 'drop'];
    for (const type of events) el?.addEventListener(type, dismiss, true);
    window.addEventListener('pagehide', cancel);
    window.addEventListener('offline', cancel);
    return () => {
      cancel();
      for (const type of events) el?.removeEventListener(type, dismiss, true);
      window.removeEventListener('pagehide', cancel);
      window.removeEventListener('offline', cancel);
    };
  }, [control]);
  const visible = live && !busy && allowed && hint?.key === JSON.stringify([scope, task?.turn]);
  function adopt() {
    if (!visible || !blank()) return;
    control.dismiss();
    const el = root(), data = new DataTransfer();
    data.setData('text/plain', hint.text);
    el.focus();
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  }
  react.useLayoutEffect(() => {
    if (!visible) return;
    const el = root();
    function key(e) {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || !blank() ||
          e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || !['Tab','Escape','Enter'].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Tab') adopt();
      if (e.key === 'Escape') control.dismiss();
    }
    el?.addEventListener('keydown', key, true);
    return () => el?.removeEventListener('keydown', key, true);
  }, [visible, control, hint]);
  return visible ? react.createElement('span', {
    className: 'zm-next-reply', onMouseDown: e => e.preventDefault(), onClick: adopt,
  }, react.createElement('span', null, hint.text), react.createElement('kbd', null, 'Tab')) : null;
}

function patchSuggestedReply(source, required) {
  const start = '/* zmzai-code:suggestion-start */', end = '/* zmzai-code:suggestion-end */';
  const anchor = 'function InputBar({useSession,useInput,';
  const edits = [
    [anchor, 'function InputBar({useSessions,useSessionStatus,useSession,useInput,'],
    ['const placeholderText=placeholder??(', 'const zmHint=useZMSuggestion({useSession,useProjection,useSessions,useSessionStatus,sessionId,editor,running,submissionPending,historyOpen,eligible:editable&&!blocked&&!mobile&&!subagent&&!removed&&!canSteerQueue&&!commandMenuOpen&&!claimActive&&!promptError&&!retryableFailure&&draft===""&&input?.attachmentIds.length===0});const placeholderText=placeholder??('],
    ['placeholderText,placeholderSessionId:editable&&!canSteerQueue', 'placeholderText,zmHint,placeholderSessionId:!zmHint&&editable&&!canSteerQueue'],
    ['function DraftEditor({classNames:css,editor,', 'function DraftEditor({zmHint,classNames:css,editor,'],
    ['children:placeholderSessionId===void 0?placeholderText:', 'children:zmHint??(placeholderSessionId===void 0?placeholderText:'],
    ['{fallback:placeholderText})}),(0,react_jsx_runtime.jsx)(DecoratorPortals,', '{fallback:placeholderText}))}),(0,react_jsx_runtime.jsx)(DecoratorPortals,'],
  ];
  if (source.includes(start)) {
    if (source.indexOf(end) < source.indexOf(start)) throw Error('推荐回复标记不完整');
    source = source.slice(0, source.indexOf(start)) + source.slice(source.indexOf(end) + end.length);
    for (const [a,b] of edits) source = source.replace(b,a);
  }
  if (!edits.every(([a]) => source.split(a).length === 2)) {
    if (required) throw Error('DSH 输入框接口发生变化，请核对推荐回复接入点');
    return source;
  }
  for (const [a,b] of edits) source = source.replace(a,b);
  return source.replace(edits[3][1], () => start + zmReplyController + useZMSuggestion + end + edits[3][1]);
}
module.exports = { patchSuggestedReply, zmReplyController };
