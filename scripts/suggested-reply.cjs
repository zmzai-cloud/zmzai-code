// Called only by the active input bar. A restored terminal snapshot never arms a turn.
function zmReplyController(generate, display) {
  let armed, active, last;
  function cancel() {
    armed = undefined;
    if (!active) return;
    active = undefined;
    display(null);
  }
  function update({ scope, turn, phase, live, busy, allowed }) {
    const key = JSON.stringify([scope, turn]);
    if (key !== last || !live) cancel();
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
    if (armed !== key) return;
    armed = undefined;
    const ticket = active = {};
    generate(turn).then(text => {
      if (active === ticket && text) display({ key, text });
    }).catch(() => { if (active === ticket) cancel(); });
  }
  return { update, cancel };
}

// RC3 fixture. No access to model credentials, network, transcript or send actions.
function zmMockReply(turn) {
  const examples = ['还有哪些例外情况需要注意？', '帮我列一下接下来要检查的步骤。', '能用一个具体的例子说明吗？'];
  return new Promise(resolve => setTimeout(() => resolve(examples[Math.max(0, turn - 1) % examples.length]), 320));
}

// Embedded in the host's React module. Use the editor's own paste transaction for undo.
function useZMSuggestion({ useSession, useProjection, useSessions, useSessionStatus, sessionId, editor, eligible, running, submissionPending, historyOpen }) {
  const task = useProjection('zmzaiReply');
  const queued = useProjection('inbox', inbox => !!(inbox?.['next-turn']?.length || inbox?.['next-step']?.length));
  const plan = useProjection('plan', value => !!value?.pending);
  const pending = useSessionStatus(s => !!s.get(sessionId)?.pendingInteraction);
  const external = useSessions(s => !!s.byId[sessionId]?.origin);
  const model = useProjection('modelSelection');
  const attempted = useSession(s => s.promptAttempted && !s.lastAgentError);
  const store = window.zmConversation;
  const prefs = react.useSyncExternalStore(store.subscribe, store.read);
  const [hint, display] = react.useState(null);
  const control = react.useMemo(() => zmReplyController(zmMockReply, display), [editor, sessionId]);
  const scope = JSON.stringify([sessionId, model?.next?.provider, model?.next?.model]);
  const live = !!(editor && historyOpen && attempted && !external && prefs.ready && prefs.suggest);
  const busy = running || submissionPending;
  const allowed = eligible && !queued && !pending && !plan;
  const root = () => editor?.getRootElement();
  function blank() {
    const el = root();
    return el?.isContentEditable && !el.textContent && !editor.isComposing() && !el.hasAttribute('data-composer-composing');
  }
  react.useLayoutEffect(() => {
    control.update({ scope, turn: task?.turn, phase: task?.phase, live, busy, allowed: allowed && blank() });
  }, [control, scope, task, live, busy, allowed]);
  react.useLayoutEffect(() => {
    const cancel = control.cancel;
    const el = root();
    const events = ['compositionstart', 'beforeinput', 'paste', 'drop'];
    for (const type of events) el?.addEventListener(type, cancel, true);
    window.addEventListener('pagehide', cancel);
    window.addEventListener('offline', cancel);
    return () => {
      cancel();
      for (const type of events) el?.removeEventListener(type, cancel, true);
      window.removeEventListener('pagehide', cancel);
      window.removeEventListener('offline', cancel);
    };
  }, [control]);
  const visible = live && !busy && allowed && hint?.key === JSON.stringify([scope, task?.turn]);
  function adopt() {
    if (!visible || !blank()) return;
    control.cancel();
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
      if (e.key === 'Escape') control.cancel();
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
  return source.replace(edits[3][1], () => start + zmReplyController + zmMockReply + useZMSuggestion + end + edits[3][1]);
}
module.exports = { patchSuggestedReply, zmReplyController };
