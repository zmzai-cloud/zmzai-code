// Both functions are embedded in the workbench. Keep dependencies explicit.
function connectTaskQueue(publish, env = window) {
  let pending, timer, closed = false;
  let queue, error = '', offline = false;
  const item = row => row && typeof row.id === 'string' && typeof row.sessionId === 'string'
    && typeof row.text === 'string';
  function valid(value) {
    return typeof value?.revision === 'string' && value.revision.length > 0 && value.revision.length <= 128
      && typeof value.paused === 'boolean' && typeof value.reason === 'string'
      && (value.active === null || item(value.active)) && Array.isArray(value.items) && value.items.every(item);
  }
  function cancelRead() {
    env.clearTimeout(timer);
    if (pending && !pending.write) {
      pending.controller.abort();
      pending = null;
    }
  }
  function poll() {
    if (!closed && !env.document.hidden && !pending) void request({ action: 'list' });
  }
  function visibility() {
    if (env.document.hidden) cancelRead();
    else poll();
  }
  async function request(command) {
    const write = command.action !== 'list';
    if (closed || pending?.write || env.document.hidden) return false;
    if (write && (offline || !queue || queue.revision !== command.revision)) return false;
    cancelRead();
    const job = { write, controller: new AbortController() };
    pending = job;
    if (write) publish({ queue, saving: true, offline, error: '' });
    let message, retryRead = false;
    try {
      const response = await env.fetch('/api/zmzai.taskQueue', {
        method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
        headers: { 'x-zmzai-task-queue': '1', 'content-type': 'application/json' },
        body: JSON.stringify(command),
        signal: AbortSignal.any([job.controller.signal, AbortSignal.timeout(12_000)]),
      });
      const data = await response.json();
      if (pending !== job) return false;
      if (!response.ok || !valid(data?.queue)) {
        if (typeof data?.error === 'string') message = data.error;
        throw Error();
      }
      queue = data.queue;
      offline = false;
      if (write) error = '';
      return true;
    } catch {
      if (pending !== job) return false;
      offline = true;
      // A timed-out write might have landed. Fetch the new revision, never replay it.
      if (write) {
        error = message || '未能确认操作结果，请先核对更新后的队列。';
        retryRead = true;
      }
      return false;
    } finally {
      if (pending === job) {
        pending = null;
        publish({ queue, saving: false, offline, error });
        if (!closed && !env.document.hidden) timer = env.setTimeout(poll, retryRead ? 0 : 2500);
      }
    }
  }
  env.document.addEventListener('visibilitychange', visibility);
  poll();
  return {
    send: (command, revision) => request({ ...command, revision }),
    dispose() {
      closed = true;
      env.document.removeEventListener('visibilitychange', visibility);
      cancelRead();
      pending?.controller.abort();
      pending = null;
    },
  };
}

function createQueuePanel(react, connect, icon) {
  const h = react.createElement;
  return function QueuePanel({ rows, open, id }) {
    const client = react.useRef(null);
    const [{ queue, saving, error, offline }, setState] = react.useState({});
    const [sessionId, setSession] = react.useState('');
    const [text, setText] = react.useState('');
    const [removing, setRemoving] = react.useState(null);
    react.useEffect(() => {
      const connection = connect(setState);
      client.current = connection;
      return () => connection.dispose();
    }, []);
    const targets = rows.filter(row => !row.blank);
    const catalog = new Map(targets.map(row => [row.sessionId, row]));
    const projectName = row => row.workspaceTitle + (row.directoryLabel ? ' · ' + row.directoryLabel : '');
    const label = row => projectName(row) + ' · ' + row.title;
    const counts = new Map();
    for (const row of targets) counts.set(label(row), (counts.get(label(row)) || 0) + 1);
    const suffix = row => counts.get(label(row)) > 1 ? ' [' + row.sessionId.slice(-8) + ']' : '';
    const selected = catalog.has(sessionId) ? sessionId : '';
    const locked = saving || offline || !queue;
    const paused = queue?.paused;
    const waiting = queue?.items.length || 0;
    const canAdd = !locked && selected && text.trim();
    function send(command) {
      setRemoving(null);
      return client.current.send(command, queue.revision);
    }
    async function add(event) {
      event.preventDefault();
      if (canAdd && await send({ action: 'add', sessionId: selected, text: text.trim() })) setText('');
    }
    function renderItem(item, index) {
      const row = catalog.get(item.sessionId);
      const active = index === undefined;
      const confirm = removing?.id === item.id && removing.revision === queue.revision;
      const move = direction => send({ action: 'move', itemId: item.id, direction });
      const actions = active ? null : h('div', { className: 'zm-tq-actions', role: 'group',
        'aria-label': '第 ' + (index + 1) + ' 项操作' },
        confirm ? h(react.Fragment, null,
          h('button', { type: 'button', className: 'zm-tq-remove', disabled: locked,
            onClick: () => send({ action: 'remove', itemId: item.id }) }, '确认删除'),
          h('button', { type: 'button', autoFocus: true, onClick: () => setRemoving(null) }, '取消'))
          : h(react.Fragment, null,
            h('button', { type: 'button', 'aria-label': '上移', title: '上移', disabled: locked || index === 0 || item.needsReview || queue.items[index - 1]?.needsReview,
              onClick: () => move('up') }, icon('up')),
            h('button', { type: 'button', 'aria-label': '下移', title: '下移', disabled: locked || index === waiting - 1 || item.needsReview || queue.items[index + 1]?.needsReview,
              onClick: () => move('down') }, icon('down')),
            h('button', { type: 'button', 'aria-label': '删除', title: '删除', className: 'zm-tq-remove',
              disabled: locked, onClick: () => setRemoving({ id: item.id, revision: queue.revision }) }, icon('remove'))));
      return h(active ? 'div' : 'li', {
        key: item.id, className: 'zm-tq-item', 'data-queue-item': item.id, 'data-queue-active': active || undefined,
      },
      h('span', { className: 'zm-tq-index' }, active ? '当前执行' : index + 1),
      h('div', { className: 'zm-tq-detail' },
        item.needsReview && h('strong', { className: 'zm-tq-reason' }, '待核对 · '),
        row ? h('button', { type: 'button', className: 'zm-tq-open', 'aria-label': '打开会话：' + row.title,
          onClick: () => open(row.sessionId) },
        h('span', { title: row.cwd }, projectName(row)), h('strong', null, row.title + suffix(row)), icon('arrow', 14))
          : h('span', { className: 'zm-tq-missing' }, '会话不可用'),
        h('p', null, item.text)), actions);
    }
    const status = !queue ? '正在读取队列…' : paused ? (queue.active ? '当前任务结束后暂停' : '队列已暂停')
      : queue.active ? '队列执行中' : '队列已开启';
    return h('section', { id, 'data-zmzai-task-queue': '', 'aria-label': '跨项目队列' },
      h('div', { className: 'zm-tq-head' },
        h('div', { role: 'status' },
          h('strong', null, offline ? '队列暂时无法同步，正在重试…' : status),
          queue && h('span', null, waiting + ' 项等待')),
        queue && h('button', { type: 'button', className: 'zm-tq-toggle', disabled: locked || (paused && !waiting && !queue.active) || queue.items.some(item => item.needsReview),
          onClick: () => send({ action: paused ? 'resume' : 'pause' }) },
        icon(paused ? 'play' : 'pause'), paused ? '继续队列' : '暂停队列')),
      h('p', { className: 'zm-tq-note' }, paused
        ? '点击“继续队列”后按顺序执行。全部完成后，队列会自动暂停。'
        : '按顺序逐项执行。暂停队列不会中断当前任务。'),
      queue?.reason && h('p', { className: 'zm-tq-reason', role: 'status' }, queue.reason),
      error && h('p', { className: 'zm-tq-error', role: 'alert' }, error),
      queue?.active && renderItem(queue.active),
      waiting > 0 && h('ol', { className: 'zm-tq-list', 'aria-label': '等待执行的任务' }, queue.items.map(renderItem)),
      h('form', { onSubmit: add, className: 'zm-tq-form' },
        h('label', null, '目标会话',
          h('select', { value: selected, disabled: saving || !targets.length, onChange: e => setSession(e.target.value) },
            h('option', { value: '' }, targets.length ? '请选择已有会话' : '请先在工作区发起会话'),
            targets.map(row => h('option', { key: row.sessionId, value: row.sessionId },
              label(row) + suffix(row))))),
        selected && catalog.get(selected).directoryLabel &&
          h('small', { className: 'zm-tq-note', style: { overflowWrap: 'anywhere' } }, '会话目录 · ' + catalog.get(selected).cwd),
        h('label', null, '任务内容',
          h('textarea', { rows: 2, value: text, maxLength: 4096, readOnly: saving, placeholder: '描述要交给这个会话的任务',
            onChange: e => setText(e.target.value) })),
        h('div', { className: 'zm-tq-submit' }, h('small', null, text.length + ' / 4096'),
          h('button', { type: 'submit', disabled: !canAdd }, '加入队列'))));
  };
}

module.exports = { connectTaskQueue, createQueuePanel };
