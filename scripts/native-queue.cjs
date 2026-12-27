// Embedded in the 0.3 QueueDock. Keep the host's existing message identities and order.
function zmResumeIds(session, summary, status, archived, inbox) {
  if (session.openState !== 'open' || session.removed || session.running !== false || session.subagent !== null
      || session.pendingSubmissions?.length !== 0 || session.awaitingFirstTurn
      || summary?.id !== session.sessionId || summary.origin !== undefined || summary.running
      || status?.running !== false || status.pendingInteraction || archived !== false) return null;
  const queue = inbox?.['next-turn'];
  if (!Array.isArray(queue) || !queue.length || queue.length > 256 || inbox['next-step']?.length !== 0
      || !queue.every(row => row?.source?.kind === 'user' && typeof row.id === 'string' && row.id.length > 0)) return null;
  const ids = queue.map(row => row.id);
  return new Set(ids).size === ids.length ? ids : null;
}

function ZMResumeQueue({ useSession, useSessions, useSessionStatus, useWorkspaces, notify, inbox }) {
  const session = useSession(s => s);
  const { sessionId } = session;
  const status = useSessionStatus(s => s.get(sessionId));
  const summary = useSessions(s => s.byId[sessionId]);
  const archived = useWorkspaces(s => s.archivedSessionIds?.includes(sessionId));
  const sending = react.useRef(false);
  const [busy, setBusy] = react.useState(false);
  const itemIds = zmResumeIds(session, summary, status, archived, inbox);
  if (!itemIds || location.hostname !== '127.0.0.1') return null;

  async function resume() {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      const response = await fetch('/api/zmzai.resumeQueue', {
        method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
        headers: { 'x-zmzai-task-queue': '1', 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, itemIds }), signal: AbortSignal.timeout(12_000),
      });
      const result = await response.json();
      if (!response.ok || result?.accepted !== true) {
        notify('error', result?.error || '未能继续发送，请核对待发送消息。');
      }
    } catch {
      notify('error', '未收到发送确认，请先核对会话进度。');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return react.createElement('button', {
    type: 'button', 'data-zmzai-resume-queue': true, className: QueueDock_module_css_default.header,
    disabled: busy, 'aria-busy': busy, onClick: resume,
    style: { fontWeight: 500, fontSize: 13, cursor: busy ? 'wait' : 'pointer' },
  }, react.createElement(_deepseek_ai_dsh_client_ui_primitives_client.IconSendOutlineRegular, { size: 15 }),
  busy ? '正在继续发送…' : '继续发送 ' + itemIds.length + ' 条消息');
}

function patchNativeQueue(source) {
  const start = '/* zmzai-code:native-queue-start */', end = '/* zmzai-code:native-queue-end */';
  const original = 'function QueueDock({useSession,useProjection,updateQueue,notify,loadImage,appendToDraft,renderFactorySlot,t})';
  const signature = original.replace('{useSession,', '{useSessions,useSessionStatus,useWorkspaces,useSession,');
  const panel = 'className:QueueDock_module_css_default.panel,children:[';
  const mount = '(!interactionActive&&useSessions&&useSessionStatus&&useWorkspaces)&&'
    + '(0,react_jsx_runtime.jsx)(ZMResumeQueue,{useSession,useSessions,useSessionStatus,useWorkspaces,notify,inbox}),';
  // Strip the previous insertion before refreshing an already branded developer install.
  if (source.includes(start)) {
    const from = source.indexOf(start), to = source.indexOf(end, from);
    if (to < 0) throw Error('待发送队列组件标记不完整');
    source = (source.slice(0, from) + source.slice(to + end.length)).replace(signature, original).replace(panel + mount, panel);
  }
  const known = [original, panel + 'rowCount>1', 'const interactionActive=queueMutable&&',
    'const pendingInteraction=useSessionStatus(', 'const workspaces=useWorkspaces('];
  if (source.includes('resumeQueue') || !known.every(anchor => source.split(anchor).length === 2)) return source;
  return source.replace(original, () => start + zmResumeIds + '\n' + ZMResumeQueue + end + signature)
    .replace(panel, panel + mount);
}

module.exports = { patchNativeQueue, zmResumeIds };
