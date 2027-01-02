const { taskRows } = require('@zmzai/go-bridge/lib/task-center.mjs');
const { connectTaskQueue, createQueuePanel } = require('./task-queue.cjs');

// Normalize the workspace's live selectors into the same shape as Go's
// session.list. Only ids in the host catalog may appear here.
function desktopTasks(list, workspaces, statuses, project, environments = []) {
  const roots = new Map(environments.map(env => [env.environmentId,
    env.resources.filter(r => r.kind === 'dir').map(r => r.path)]));
  const owners = new Map();
  const shortPath = path => path.split(/[\\/]/).filter(Boolean).slice(-2).join('/') || path;
  const sessionLabel = (cwd, directories) => {
    if (cwd === directories[0] || !cwd) return '';
    const others = directories.filter(dir => dir !== cwd);
    const leaf = shortPath(cwd).split('/').at(-1);
    if (leaf && !others.some(dir => shortPath(dir).split('/').at(-1) === leaf)) return leaf;
    return others.some(dir => shortPath(dir) === shortPath(cwd)) ? cwd : shortPath(cwd);
  };
  const labelCounts = new Map();
  const labelFor = ws => {
    const path = ws.path || '';
    const folder = shortPath(path);
    if (titleCounts.get(ws.title) < 2 || !folder) return ws.title;
    const parent = folder.split('/').at(-2);
    return parent ? parent + '/' + ws.title : ws.title;
  };
  const archived = new Set(workspaces.archivedSessionIds);
  const titleCounts = new Map();
  for (const workspace of workspaces.items) {
    titleCounts.set(workspace.title, (titleCounts.get(workspace.title) || 0) + 1);
    for (const id of workspace.sessionIds) {
      if (!owners.has(id)) owners.set(id, workspace);
    }
  }
  for (const workspace of workspaces.items) {
    const label = labelFor(workspace);
    labelCounts.set(label, (labelCounts.get(label) || 0) + 1);
  }
  const approvals = [], questions = [], items = [];
  for (const id of list.ids) {
    const row = list.byId[id];
    if (!row || archived.has(id)) continue;
    const projectInfo = owners.get(id);
    const status = statuses.get(id);
    const waiting = status?.pendingInteraction?.kind;
    if (waiting === 'approval') approvals.push({ agentId: id });
    if (waiting === 'question' || waiting === 'plan-review') questions.push({ agentId: id });
    const environment = roots.get(projectInfo?.defaultEnvironmentId);
    const path = environment?.[0] || projectInfo?.path || row.cwd || '';
    const directories = environment?.length ? environment : path ? [path] : [];
    const label = projectInfo && labelFor(projectInfo);
    const title = label || path.split(/[\\/]/).filter(Boolean).at(-1) || '未分组';
    const suffix = labelCounts.get(label) > 1 ? ' [' + projectInfo.workspaceId.slice(-8) + ']' : '';
    const cwd = row.cwd || path;
    const directoryLabel = sessionLabel(cwd, directories);
    const values = list.projectionsBySession[id]?.values;
    const task = values && Object.hasOwn(values, 'zmzaiTask') ? values.zmzaiTask : row.projectionValues?.zmzaiTask;
    items.push({
      sessionId: id, origin: row.origin, blank: row.blank, running: status?.running ?? row.running,
      title: row.title?.trim() || row.displayTitle || '未命名会话', updatedAt: row.updatedAt,
      workspaceId: projectInfo?.workspaceId || path || 'ungrouped',
      workspaceTitle: title + suffix, cwd, directoryLabel, workspaceDirectories: directories,
      workspacePath: path, projections: { values: { zmzaiTask: task } },
    });
  }
  return project(items, approvals, questions);
}

// Compact renderer-only labels. The main process derives work and rewards
// exclusively from the separate DSH append stream.
function catalogSnapshot(rows, states, workspace) {
  const projects = workspace.items.map(w => ({id:w.workspaceId,name:w.title}));
  const ids = new Set(projects.map(p=>p.id));
  return {projects, rows:rows.map(r=>{
    const request=states.get(r.sessionId)?.pendingInteraction;
    const task=r.projections.values.zmzaiTask;
    return { sessionId:r.sessionId, project:ids.has(r.workspaceId) ? r.workspaceId : 'ungrouped',
      title:r.title, requestId:request?.key, kind:request?.kind, turn:task?.turn, running:!!r.running,
      status:r.taskStatus, at:r.updatedAt };
  })};
}

// Observe the live catalog even when the panel is closed. Only an observed
// running turn can produce a result alert. Hydrating old summaries is silent.
function watchTaskAlerts(sessions, workspaces, statuses, listTasks, project, bridge, open, snapshot) {
  let observe = false, previous;
  const tracked = new Map();
  let ready = false;
  function refresh() {
    const list = sessions.getSnapshot();
    if (list.phase !== 'ready') return;
    const status = statuses.getSnapshot();
    const rows = listTasks(list, workspaces.getSnapshot(), status, project);
    const present = new Set();
    for (const row of rows) {
      const id = row.sessionId;
      present.add(id);
      const state = tracked.get(id) || { ended: 0 };
      tracked.set(id, state);
      const task = row.projections.values.zmzaiTask;
      const request = row.taskStatus === 'approval' ? status.get(id)?.pendingInteraction?.key : undefined;
      // A retry may start on Go. Retire the prior result before sending a
      // replacement request, even if the request arrives ahead of turn/start.
      if (state.notified && (request || task?.turn > state.ended)) {
        bridge.report('clear', id);
        state.notified = false;
      }
      if (request !== state.request) {
        if (state.request) bridge.report('clear', id);
        if (ready && request) bridge.report('approval', id);
        state.request = request;
      }
      if (!task || !Number.isSafeInteger(task.turn) || task.turn <= state.ended) continue;
      if (task.status === 'running') {
        if (row.running) state.running = task.turn;
        continue;
      }
      if (row.running || request) continue;
      if (state.running === task.turn && (row.taskStatus === 'failed' || row.taskStatus === 'delivered')) {
        bridge.report(row.taskStatus, id);
        state.notified = true;
      }
      state.ended = task.turn;
    }
    for (const id of tracked.keys()) if (!present.has(id)) {
      bridge.report('clear', id);
      tracked.delete(id);
    }
    ready = true;
    if (observe) {
      const value=snapshot(rows,status,workspaces.getSnapshot());
      const selected=document.querySelector('[data-row-key^="session:"][aria-selected="true"]');
      value.selected=selected?.dataset?.rowKey?.slice(8);
      const key=JSON.stringify(value);
      if (key!==previous) { previous=key; bridge.catalog(value); }
    }
  }
  const remove = [sessions, workspaces, statuses].map(store => store.subscribe(refresh));
  if (bridge.onObserve && snapshot) remove.push(bridge.onObserve(enabled=>{
    observe=enabled;
    previous=undefined;
    if (enabled) refresh();
  }));
  remove.push(bridge.onOpen((id, expected) => {
    if (expected) {
      const state = statuses.getSnapshot().get(id);
      const request = state?.pendingInteraction;
      if ((request?.key || '') !== expected.requestId) return;
      const current = listTasks(sessions.getSnapshot(),workspaces.getSnapshot(),statuses.getSnapshot(),project)
        .find(row=>row.sessionId===id);
      if (!current || (current.projections.values.zmzaiTask?.turn || 0) !== expected.turn) return;
    }
    if (tracked.has(id) && sessions.getSnapshot().ids.includes(id)
      && !workspaces.getSnapshot().archivedSessionIds.includes(id)) open(id);
  }));
  refresh();
  return () => { for (const off of remove) off(); };
}

// Favorites use DSH's pin order. Keep the normal priority order in other views.
function selectTasks(rows, pinnedIds = [], filter, workspace, search) {
  const pinned = new Map(pinnedIds.map((id, index) => [id, index]));
  const query = search.trim().toLowerCase();
  const matches = rows.filter(row => (!workspace || row.workspaceId === workspace)
    && (!query || [row.title, row.workspaceTitle, row.cwd, ...row.workspaceDirectories].join(' ').toLowerCase().includes(query)));
  const totals = { all: matches.length, favorites: 0 };
  for (const row of matches) {
    if (pinned.has(row.sessionId)) totals.favorites++;
    totals[row.taskStatus] = (totals[row.taskStatus] || 0) + 1;
  }
  const shown = filter === 'favorites'
    ? matches.filter(row => pinned.has(row.sessionId)).sort((a, b) => pinned.get(a.sessionId) - pinned.get(b.sessionId))
    : matches.filter(row => filter === 'all' || row.taskStatus === filter);
  return { shown, totals, pinned, query };
}

function registerTaskCenter(ctx, uiWorkspace, listTasks, project, watch, makeQueue, connectQueue, searchControls, select, snapshot) {
  const h = react.createElement;
  const panel = 'zmzai-tasks';
  if (window.zmzaiTaskAlerts) {
    ctx.effect(() => watch(ctx.get('sessions').list, ctx.get('workspaces').list, ctx.uiSession.sessionStatus,
      listTasks, project, window.zmzaiTaskAlerts, id => uiWorkspace.openSession(id), snapshot), 'zmzai: task alerts');
  }
  // Keep list controls for the round trip to a conversation, scoped to this
  // workspace service instance. No session titles or searches go to disk.
  const saved = { filter: 'all', project: '', search: '', scroll: 0, limit: 80 };
  const symbols = {
    star: 'M12 2.5l3 6.1 6.7 1-4.9 4.7 1.2 6.7-6-3.2L6 21l1.2-6.7-4.9-4.7 6.7-1z',
    queue: 'M4 5h16M4 12h10M4 19h8M17 10l5 4-5 4z',
    up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6',
    play: 'M6 4l13 8-13 8z', pause: 'M8 5v14M16 5v14',
    remove: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
    center: 'M4 6l1.5 1.5L8 4.8M12 6h8M4 12l1.5 1.5L8 10.8M12 12h8M4 18h4m4 0h8',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0zm-2 5 6 6',
    arrow: 'M9 5l7 7-7 7', close: 'M6 6l12 12M18 6 6 18',
    folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    approval: 'M12 3l8 3v5c0 5-4 8-8 10-4-2-8-5-8-10V6zM12 8v4m0 4v.1',
    question: 'M21 11a9 8 0 0 1-9 8H8l-5 2 1-6a9 8 0 1 1 17-4M10 9a2 2 0 1 1 3 1.8L12 12m0 3v.1',
    failed: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 9l6 6m0-6-6 6',
    running: 'M12 3a9 9 0 1 1-9 9M4 8l.3-.5M7.5 4.3 8 4',
    verified: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0m-13 0 3 3 5-6',
    delivered: 'M12 3l9 5v9l-9 5-9-5V8zm0 10 9-5m-9 5L3 8m9 5v9M7 6l9 5',
    review: 'M12 3 2 20h20zM12 10v4m0 3v.1',
    done: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12h8',
  };
  function icon(name, size = 16) {
    return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: symbols[name] }));
  }
  const QueuePanel = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
    ? makeQueue(react, connectQueue, icon) : null;
  const filters = {
    all: '全部', favorites: '收藏', approval: '待授权', question: '待回答', running: '执行中', failed: '测试失败',
    review: '待核对', delivered: '已交付', verified: '测试通过', done: '已结束',
  };
  function timestamp(ms) {
    if (!Number.isFinite(ms)) return '';
    const date = new Date(ms);
    const pad = n => String(n).padStart(2, '0');
    return date.toDateString() === new Date().toDateString()
      ? pad(date.getHours()) + ':' + pad(date.getMinutes())
      : (date.getMonth() + 1) + ' 月 ' + date.getDate() + ' 日';
  }
  const environmentStore = ctx.get('workspaces').environments;
  const emptyEnvironments = [];
  const subscribe = fn => environmentStore?.subscribe(fn) ?? (() => {});
  const readEnvironments = () => environmentStore?.getSnapshot() ?? emptyEnvironments;
  function Center({ useSessions, useSessionStatus, useWorkspaces }) {
    const sessions = useSessions(s => s);
    const statuses = useSessionStatus(s => s);
    const workspaces = useWorkspaces(s => s);
    const environments = react.useSyncExternalStore(subscribe, readEnvironments);
    const [filter, setFilter] = react.useState(saved.filter);
    const [workspace, setWorkspace] = react.useState(saved.project);
    const [search, setSearch] = react.useState(saved.search);
    const [limit, setLimit] = react.useState(saved.limit);
    const [queueOpen, setQueueOpen] = react.useState(false);
    const [pinning, setPinning] = react.useState(false);
    const [pinError, setPinError] = react.useState('');
    const queueId = react.useId();
    const scroller = react.useRef(null);
    const rows = react.useMemo(() => listTasks(sessions, workspaces, statuses, project, environments),
      [sessions, workspaces, statuses, environments]);
    const projects = new Map(rows.map(row => [row.workspaceId, row.workspaceTitle]));
    const activeProject = projects.has(workspace) ? workspace : '';
    const { shown, totals, pinned, query } = select(rows, workspaces.pinnedSessionIds, filter, activeProject, search);
    const noFavorites = filter === 'favorites' && !activeProject && !query;
    react.useLayoutEffect(() => { scroller.current.scrollTop = saved.scroll; }, []);
    function change(key, set, value) {
      saved[key] = value;
      set(value);
      saved.limit = 80;
      setLimit(saved.limit);
      scroller.current.scrollTop = 0;
      saved.scroll = 0;
    }
    function clear() {
      change('search', setSearch, '');
      change('project', setWorkspace, '');
      change('filter', setFilter, 'all');
    }
    function searchHistory() {
      const state = searchControls.state;
      const previous = state.getSnapshot();
      const searchRequest = previous.searchRequest + 1;
      // Match one shortcut request. The normal keyboard shortcut must not
      // replay the task filter after the user clears the sidebar search.
      state.set({ ...previous, searchRequest, zmzaiQuery: { request: searchRequest, value: search.trim() } });
    }
    function available(id) {
      return !ctx.get('workspaces').list.getSnapshot().archivedSessionIds.includes(id)
        && ctx.get('sessions').list.getSnapshot().ids.includes(id);
    }
    function open(id) {
      if (available(id)) uiWorkspace.openSession(id);
    }
    async function togglePin(id) {
      if (pinning || !available(id)) return;
      setPinError('');
      setPinning(true);
      try {
        if (pinned.has(id)) await uiWorkspace.unpinSession(id);
        else await uiWorkspace.pinSession(id);
      } catch {
        setPinError('收藏未能同步，请稍后重试。');
      } finally {
        setPinning(false);
      }
    }
    const heading = h('header', null,
      h('h1', null, '任务中心'),
      QueuePanel && h('button', { className: 'zm-tc-queue', type: 'button', 'aria-expanded': queueOpen,
        'aria-controls': queueOpen ? queueId : undefined, onClick: () => setQueueOpen(value => !value) },
      icon('queue'), '跨项目队列', icon(queueOpen ? 'up' : 'down', 14)),
      h('div', { className: 'zm-tc-controls' },
        h('div', { className: 'zm-tc-find' },
          h('label', null, icon('search'), h('input', { type: 'search', 'aria-label': '搜索任务', value: search,
            placeholder: '搜索任务或工作区', onChange: event => change('search', setSearch, event.target.value) })),
          searchControls && h('button', { type: 'button', className: 'zm-tc-fulltext',
            'aria-label': '搜索会话全文', title: '在侧栏搜索所有工作区的会话正文', onClick: searchHistory }, '搜全文')),
        h('select', { 'aria-label': '筛选工作区', value: activeProject,
          onChange: event => change('project', setWorkspace, event.target.value) },
        h('option', { value: '' }, '全部工作区'),
        [...projects].map(([id, title]) => h('option', { value: id, key: id }, title)))),
      h('button', { className: 'zm-tc-close', type: 'button', 'aria-label': '关闭任务中心',
        title: '关闭任务中心', onClick: () => ctx.layout.selectPanel(null) }, icon('close', 18)));
    const toolbar = h('div', { className: 'zm-tc-filters', role: 'group', 'aria-label': '按收藏或状态筛选' },
      Object.entries(filters).map(([key, label]) => {
        if (!totals[key] && key !== filter && !['all', 'favorites', 'approval', 'running', 'failed', 'delivered'].includes(key)) return null;
        return h('button', { type: 'button', key, 'data-filter': key, 'aria-pressed': key === filter,
          onClick: () => change('filter', setFilter, key) }, label, h('small', null, totals[key] || 0));
      }));
    function taskEntry(row) {
      const favorite = pinned.has(row.sessionId);
      const label = favorite ? '取消收藏' : '收藏会话';
      const star = h('button', {
        className: 'zm-tc-star', type: 'button', disabled: pinning, 'aria-pressed': favorite,
        'aria-label': label + ' · ' + row.workspaceTitle + ' · ' + row.title,
        title: label + (favorite ? '（同时取消侧栏置顶）' : '（同时在侧栏置顶）'),
        onClick: () => togglePin(row.sessionId),
      }, icon('star', 17));
      const task = h('button', {
        type: 'button', 'data-status': row.taskStatus,
        className: 'zm-tc-row', onClick: () => open(row.sessionId),
      }, h('span', { className: 'zm-tc-name' },
        h('strong', { title: row.title }, row.title),
        row.taskDetail && h('small', null, row.taskDetail)),
      h('span', { className: 'zm-tc-project',
        title: ['会话目录　' + row.cwd, ...row.workspaceDirectories.map((path, i) => (i ? '附加目录　' : '主目录　') + path)].join('\n') },
        icon('folder', 15), h('span', null, row.workspaceTitle,
          row.directoryLabel ? h('small', null, '会话目录 · ' + row.directoryLabel)
            : row.workspaceDirectories.length > 1 && h('small', null, row.workspaceDirectories.length + ' 个目录'))),
      h('span', { className: 'zm-tc-state' }, icon(row.taskStatus), row.taskLabel),
      h('time', { title: row.updatedAt ? new Date(row.updatedAt).toLocaleString() : '' }, timestamp(row.updatedAt)), icon('arrow', 15));
      return h('div', { key: row.sessionId, className: 'zm-tc-entry', 'data-session-id': row.sessionId }, star, task);
    }
    const content = shown.length ? h('div', { className: 'zm-tc-list' },
      h('div', { className: 'zm-tc-caption', 'aria-hidden': true },
        h('span', null, '任务'), h('span', null, '工作区'), h('span', null, '状态'), h('span', null, '最近更新')),
      shown.slice(0, limit).map(taskEntry),
      limit < shown.length && h('button', { className: 'zm-tc-more', type: 'button',
        onClick: () => { saved.limit = limit + 80; setLimit(saved.limit); } }, '显示更多任务'))
      : h('div', { className: 'zm-tc-empty', role: 'status' }, icon('center', 30),
        h('strong', null, sessions.phase === 'pending' ? '正在同步任务…' : noFavorites ? '还没有收藏的会话'
          : rows.length ? '没有符合条件的任务' : '还没有任务'),
        noFavorites && h('span', null, '点任务左侧的星标即可收藏，会话也会在侧栏置顶。'),
        query && searchControls && h('span', null, '任务列表按名称和目录筛选。会话全文搜索结果显示在侧栏。'),
        rows.length ? h('button', { type: 'button', onClick: clear }, '清除筛选')
          : sessions.phase !== 'pending' && h('button', { type: 'button', onClick: () => uiWorkspace.startSession() }, '新建会话'));
    return h('section', { 'data-zmzai-tasks': '', 'aria-label': '任务中心', ref: scroller,
      onScroll: e => { saved.scroll = e.currentTarget.scrollTop; } },
      h('div', { className: 'zm-tc-body' }, heading,
        queueOpen && QueuePanel && h(QueuePanel, { rows, open, id: queueId }), toolbar,
        pinError && h('p', { role: 'alert', className: 'zm-tc-pin-error' }, pinError), content));
  }
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panel }, Center));
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: panel, order: 5, label: () => '任务中心',
  }, ({ size }) => icon('center', size)));
}

function patchTaskCenter(source, required) {
  const start = '/* zmzai-task-center */', end = '/* /zmzai-task-center */';
  const offset = source.indexOf(start);
  if (offset >= 0) {
    const close = source.indexOf(end, offset);
    if (close < 0) throw Error('任务中心注入标记不完整');
    source = source.slice(0, offset) + source.slice(close + end.length);
  }
  const anchor = 'const forkInjected=()=>({forkSession:';
  if (source.split(anchor).length !== 2) {
    if (required) throw Error('工作台任务中心接口发生变化');
    return source;
  }
  const queryAnchor = 'setLastSearchRequest(shortcutState.searchRequest);';
  const queryStart = '/* zmzai-search-query */', queryEnd = '/* /zmzai-search-query */';
  const previous = source.indexOf(queryStart);
  if (previous >= 0) {
    const close = source.indexOf(queryEnd, previous);
    if (close < 0) throw Error('全文搜索标记不完整');
    source = source.slice(0, previous) + source.slice(close + queryEnd.length);
  }
  const hasSearch = source.split(queryAnchor).length === 2 && source.includes('function sanitizeSearchQuery(')
    && source.includes('const shortcutControls=createWorkspaceShortcutControls();');
  if (!hasSearch && required) throw Error('工作台全文搜索接口发生变化');
  if (hasSearch) source = source.replace(queryAnchor, queryAnchor + queryStart
    + 'if(shortcutState.zmzaiQuery?.request===shortcutState.searchRequest)setQuery(sanitizeSearchQuery(shortcutState.zmzaiQuery.value));' + queryEnd);
  // A body hit replaces the workspace line with an excerpt upstream.
  // Keep the project visible even for two sessions with the same title.
  const title = 'markedText(title,queryRanges(title,query))}),';
  if (hasSearch && !source.includes('zm-history-project')) {
    if (source.split(title).length === 2 && source.includes('const excerpt=result.field===')) {
      source = source.replace(title, title + 'excerpt!==void 0&&react.createElement("bdi",{className:"zm-history-project",title:result.cwd},workspace),');
    } else if (required) throw Error('全文搜索结果行接口发生变化');
  }
  const install = '(' + registerTaskCenter + ')(ctx,uiWorkspace,' + desktopTasks + ',' + taskRows
    + ',' + watchTaskAlerts + ',' + createQueuePanel + ',' + connectTaskQueue + ',' + (hasSearch ? 'shortcutControls' : 'null')
    + ',' + selectTasks + ',' + catalogSnapshot + ');';
  return source.replace(anchor, () => start + install + end + anchor);
}
module.exports = { catalogSnapshot, patchTaskCenter, desktopTasks, selectTasks, watchTaskAlerts, connectTaskQueue };
