const { taskTiming } = require('./task-timing.cjs');

const { taskEvidence, receiptTitle, retryDraft } = require('@zmzai/go-bridge/lib/receipt.mjs');
const { classifyFile } = require('@zmzai/go-bridge/lib/file-scope.mjs');

function registerTaskReceipt(ctx, timingForTurn, evidenceForTurn, summarize, titleFor, draftFor, selectSessionDirectory, classify) {
  const types = [
    'turn/start', 'turn/end', 'step/start', 'step/end', 'assistant/message',
    'assistant/attempt', 'tool/call', 'tool/result', 'llm/retry-started',
  ];
  function match(event) {
    return { id: String(event.data.turn), role: event.type === 'turn/start' ? 'start' : 'update' };
  }
  ctx.uiConversation.events.register({
    kind: 'zmzai-timing',
    match: Object.fromEntries(types.map(type => [type, match])),
    start: () => null,
    update: ({ state }, { event }) => event.type === 'turn/end' ? event : state,
    publication: ({ event }) => event.type === 'turn/end' ? 'immediate' : 'none',
    buildLocationData({ state, matches, start }, scope) {
      if (scope !== 'turn' || !state || !start) return null;
      const value = timingForTurn(matches.map(item => item.event));
      const reason = state.data.reason?.kind ?? state.data.reason;
      if (reason !== 'completed') value.review = reason==='aborted' ? '本轮已停止，需核对' : '本轮未完成，需核对';
      else if (value.toolCalls && value.toolMs===null) value.review = '工具记录不完整，需核对';
      return { kind: 'turn', key: 'zmzai-timing', turn: state.data.turn, value };
    },
  });

  function duration(ms) {
    return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' 秒';
  }

  // A plain completed turn has no evidence to display. Avoid mounting chat,
  // file and session subscriptions for every message in a long conversation.
  function Receipt(props) {
    const timing = props.turn.data.get('zmzai-timing');
    if (!timing || (!timing.review && !timing.toolCalls && !timing.retries) || props.t('row.running') !== '运行中') return null;
    if (timing.review && !timing.toolCalls && !timing.retries) {
      return react.createElement('section',{'data-zmzai-receipt':'review','aria-label':'本轮验收'},timing.review);
    }
    return react.createElement(ToolReceipt, { ...props, timing });
  }

  const empty = [];
  function useSnapshot(store) {
    return react.useSyncExternalStore(
      react.useCallback(listener => store?.subscribe(listener) ?? (() => {}), [store]),
      () => store?.getSnapshot() ?? empty);
  }

  function Files({ sessionId, cwd, files, openFile }) {
    const h = react.createElement;
    const catalog = ctx.get('workspaces');
    const items = useSnapshot(catalog?.list).items;
    const environments = useSnapshot(catalog?.environments);
    const owner = items?.find(w => w.sessionIds.includes(sessionId));
    const env = owner?.defaultEnvironmentId && environments.find(e => e.environmentId === owner.defaultEnvironmentId);
    const dirs = env ? env.resources.filter(r => r.kind === 'dir').map(r => r.path) : owner?.path ? [owner.path] : [];
    const names = { main: '主目录', additional: '附加目录', outside: '工作区外', unknown: '目录待核对' };
    const leaf = path => path.split(/[\\/]/).filter(Boolean).at(-1) || path;
    return h('div', { className: 'zm-receipt-files', 'aria-label': '涉及文件' },
      [...files].map(([label, path]) => {
        const { kind, index, relative } = classify(path, cwd, dirs);
        const root = dirs[index];
        const folder = root && (dirs.some(dir => dir !== root && leaf(dir) === leaf(root)) ? root : leaf(root));
        const text = relative || path || label;
        return h('div', { className: 'zm-receipt-path', key: label },
          h('span', { className: 'zm-receipt-scope', 'data-file-scope': kind, title: root },
            names[kind], folder && ' · ' + folder),
          path ? h('button', { type: 'button', onClick: () => openFile(path), title: path }, h('bdi', null, text))
            : h('bdi', null, text));
      }));
  }

  function ToolReceipt({ turn, useChat, useSessions, sessionId, useAccess, useSession, draft, openFile, timing }) {
    const h = react.createElement;
    const [expanded, setExpanded] = react.useState(false);
    const [feedback, setFeedback] = react.useState('');
    const nodes = useChat(chat => chat.nodes);
    const source = nodes.turnDataSource(turn.turn, 'tool-call');
    const tools = react.useSyncExternalStore(source.subscribe, source.getSnapshot);
    const cwd = useSessions(list => selectSessionDirectory(list, sessionId));
    const canPrompt = useAccess('session/prompt');
    const running = useSession(session => session.running);
    const evidence = react.useMemo(() => evidenceForTurn(tools, cwd, terminalCardModel, toolRowModel, summarize), [tools, cwd]);
    const { tests, failures, files, edited, status } = evidence;
    if (!edited && !tests.length && !timing.toolCalls && !timing.retries) return null;
    const pending = tests.filter(test => test.stale || test.filtered);

    const title = timing.review || titleFor(evidence);
    const metrics = [
      ['首个 Token', timing.firstTokenMs], ['模型累计', timing.modelMs], ['工具累计', timing.toolMs],
    ].filter(([, ms]) => ms !== null).map(([label, ms]) => label + ' ' + duration(ms));
    metrics.push(timing.steps + ' 个步骤', timing.toolCalls + ' 次工具调用', timing.retries + ' 次重试');
    function retry() {
      const result = draft(draftFor(tests, cwd));
      if (result === 'applied') setFeedback('已填入草稿，确认后发送。');
      else if (result === 'preserved') setFeedback('输入框已有草稿，请先处理草稿。');
      else setFeedback('当前会话无法填写草稿，请稍后重试。');
    }
    return h('section', { 'data-zmzai-receipt': timing.review?'review':status, 'data-timing': JSON.stringify(timing), 'aria-label': '本轮验收' },
      h('details', { onToggle: e => setExpanded(e.currentTarget.open) },
        h('summary', null, h('strong', null, title),
          files.size > 0 && h('small', { className: 'zm-receipt-count', title: '按文件工具的成功记录统计，展开查看各文件所在目录' }, '文件工具记录 · ' + files.size + ' 个文件'),
          timing.durationMs !== null && h('span', null, '本轮 ' + duration(timing.durationMs))),
        h('div', { className: 'zm-receipt-body' },
          timing.review && h('span',null,'已写入的改动可能仍在。请先核对文件和终端结果，再决定是否重做。'),
          timing.toolCalls>0 && h('small',null,'这里只列出文件工具记录，终端产生的其他改动请查看项目差异。'),
          evidence.uncertain && h('span', null, '部分命令无法解析，请展开本轮步骤核对终端输出。'),
          files.size > 0 && expanded && h(Files, { sessionId, cwd, files, openFile }),
          tests.map(test => h('div', { key: test.key, className: 'zm-receipt-check' },
            h('code', null, test.command),
            test.cwd && test.cwd !== cwd && h('small', null, test.cwd),
            test.names.map(name => h('span', { key: name }, '失败用例 · ' + name)),
            h('span', null, [
              test.attempts > 1 && '共运行 ' + test.attempts + ' 次',
              test.previousFailure && !test.failed && '此前失败',
              test.label, test.fewerTests && '此前最多 ' + test.maxTotal + ' 项', test.testEdited && '测试文件已改动',
              test.filtered && '管道未保留测试退出码', test.stale && '改动后未复验',
            ].filter(Boolean).join(' · ')))),
          h('div', { className: 'zm-receipt-metrics' }, metrics.map(metric => h('span', { key: metric }, metric))))),
      (failures.length > 0 || pending.length > 0) && canPrompt && !running &&
        h('button', { type: 'button', className: 'zm-receipt-retry', onClick: retry }, failures.length ? '填入复跑指令' : '填入复验指令'),
      feedback && h('div', { role: 'status' }, feedback));
  }

  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail', id: 'zmzai-receipt', locale: CONVERSATION_NS, order: 10,
    inject: sessionId => ({
      draft(prompt) {
        const binding = ctx.sessions.binding(sessionId);
        return binding?.ctx.get('conversation')?.input.requestDraftInitialization(binding, { prompt, whenDraftExists: 'keep' });
      },
    }),
  }, Receipt));
}

function patchTaskReceipt(source, required, commandSummary) {
  const anchor = 'ctx.plugin(bashToolviewSample);';
  const start = '/* zmzai-receipt */', end = '/* /zmzai-receipt */';
  const existing = source.indexOf(start);
  if (existing !== -1) {
    const limit = source.indexOf(end, existing);
    if (limit === -1) throw Error('验收组件标记不完整');
    source = source.slice(0, existing) + source.slice(limit + end.length);
  }
  // Match the upstream file viewer: in 0.4 an active execution host can have
  // a different cwd from the Session's original directory.
  const legacy = source.split('function selectSessionDirectory(').length - 1;
  const listed = source.split('function listedWorkingDirectory(').length - 1;
  const host = source.split('function activeExecutionHost(').length - 1;
  const directory = legacy === 1 && !listed && !host ? 'selectSessionDirectory'
    : !legacy && listed === 1 && host === 1 ? '(list,id)=>activeExecutionHost(ctx,id)?.cwd??listedWorkingDirectory(list,id)' : null;
  if (source.split(anchor).length !== 2 || !source.includes('function terminalCardModel(')
    || !source.includes('function toolRowModel(') || !directory) {
    if (required) throw Error('工作台验收接口发生变化');
    return source;
  }
  const plugin = "ctx.plugin({name:'zmzai-receipt', inject:['uiConversation','slots','sessions'], apply(ctx) {"
    + '(' + registerTaskReceipt + ')(ctx,' + taskTiming + ',' + taskEvidence + ',' + commandSummary + ',' + receiptTitle + ',' + retryDraft + ',' + directory + ',' + classifyFile + ');}});';
  return source.replace(anchor, () => start + plugin + end + anchor);
}

module.exports = { patchTaskReceipt, taskEvidence, registerTaskReceipt };
