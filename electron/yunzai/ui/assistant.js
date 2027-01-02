export function answerLocal(snapshot, question, useMemory = true) {
  const a = snapshot.assistant,
    g = snapshot.growth || {},
    p = g.personality || {},
    today = g.today || {};
  const work = a.todos.filter((t) => !t.personal);
  const delivered = work.filter((t) => t.status === 'delivered');
  const waiting = work.filter((t) => t.status === 'waiting');
  const running = work.filter((t) => t.status === 'working');
  const pending = a.todos.filter(
    (t) => !['done', 'delivered', 'passed', 'stopped', 'paused'].includes(t.status),
  );
  const known = (n) => (Number.isFinite(n) ? n : '未知');
  const answer = (text, rows = [], extra = {}) => ({ text, rows, ...extra });
  if (/同源|502|同一个原因/.test(question))
    return answer(
      '暂时无法判断。需要分别核对登录阶段与模型请求的时间、响应和错误记录，时间接近不足以证明同源。',
      work.filter((t) => /登录|502|Relay|Auth/i.test(t.title)),
    );
  if (/最快|最慢|最高|排名|QPS|报告内容|谁赢|性能对比/i.test(question))
    return answer(
      '这里只记录了交付位置，没有读取报告正文。请先回到原会话查阅，或自行选择片段再分析。',
      delivered,
    );
  if (/报告|文件|交付|在哪/.test(question))
    return answer(
      delivered.length ? '这是近期交付的位置。可以回到原会话查看文件。' : '暂时没有可定位的交付记录。',
      delivered,
    );
  if (/权限|批准|授权|运行命令|提交代码|发包|上线|发布|代发/.test(question))
    return answer('我可以准备草稿。实际操作请回到原会话或对应应用确认。', waiting);
  if (/星星|星光|成长|得了|所得|喂食|养成/.test(question))
    return answer(
      '今天获得 ' +
        known(today.stars) +
        ' 颗星，口袋里有 ' +
        known(g.stars) +
        ' 颗，累计喂了 ' +
        known(g.fed) +
        ' 颗。今日成长 ' +
        known(today.xp) +
        ' 点。' +
        (g.nextReward ? '再喂 ' + g.nextReward + ' 颗就有新奖励。' : ''),
      [],
      { growth: true },
    );
  if (/眼镜|性格|习惯/.test(question))
    return answer(
      p.main
        ? '我的主性格是' +
            p.main +
            '，最近 ' +
            known(p.days) +
            ' 个使用日里有 ' +
            known(p.scores?.[p.main]) +
            ' 天符合这个特点。眼镜也可能是长任务的工作动作。'
        : '性格还在形成。工作超过五分钟，我也会戴上眼镜。',
      [],
      { growth: true },
    );
  if (/明天|接着|接续|接下来|从哪/.test(question))
    return answer(pending.length ? '可以先从这几件事继续。' : '没有待接续的记录。', pending.slice(0, 3));
  if (/今天|回顾|今日|总结/.test(question)) {
    const files = delivered.filter((t) => new Date(t.at).toLocaleDateString('sv-SE') === a.today);
    const checks = work.filter((t) => ['review', 'failed'].includes(t.status));
    return answer(
      '今天记录了 ' +
        known(today.rounds) +
        ' 轮对话，收到 ' +
        files.length +
        ' 份可定位交付，当前 ' +
        checks.length +
        ' 件待核对。获得 ' +
        known(today.stars) +
        ' 颗星。',
      [...files, ...checks],
      { growth: true },
    );
  }
  if (/记得|记忆|分工|偏好/.test(question)) {
    const memories = useMemory ? a.preferences : [];
    return answer(
      a.memoryPaused || !useMemory
        ? '本次没有使用工作偏好。'
        : memories.length
          ? '这是你确认过的偏好。'
          : '当前项目没有可用的偏好。',
      pending.filter((t) => t.personal),
      { memories },
    );
  }
  if (/累|休息|安静|别打扰/.test(question))
    return answer('歇一会儿吧。我可以安静一小时。', [], { rest: true });
  if (/下周|提醒|到点|待办/.test(question))
    return answer('先确认要提醒的事、日期和本地时间。到点只会提示。', [], { remind: true });
  if (/在跑|运行|执行|工作|状态|进度|几个|几项/.test(question))
    return answer('有 ' + running.length + ' 项正在执行，' + waiting.length + ' 项等你处理。', [
      ...waiting,
      ...running,
    ]);
  return answer('本地记录暂时回答不了这个问题。可以问我任务进度、今日所得或交付位置。');
}

// Only a small, reviewed set of presentation hints may change a draft.
// Never copy arbitrary task, file or preference text into instructions.
function formatHints(row, preferences) {
  return preferences.filter(
    (m) =>
      (m.project === null || m.project === row.project) && /先.{0,5}图|按平台|分平台|精简|简短/.test(m.text),
  );
}
export function composeDraft(row, preferences = []) {
  const format = formatHints(row, preferences)
    .map((m) => m.text)
    .join(' ');
  const prefix = [
    /先.{0,5}图/.test(format) ? '请先给图。' : '',
    /按平台|分平台/.test(format) ? '请按平台分别汇报。' : '',
    /精简|简短/.test(format) ? '请简短说明。' : '',
  ].join('');
  return prefix + draftBody(row);
}
function draftBody(row) {
  if (row.status === 'feedback')
    return '请帮忙确认测试结果和运行环境，方便的话也请注明系统架构及版本。谢谢！';
  if (row.status === 'failed' || row.status === 'review')
    return '请分别核对已知现象、复现条件和现有证据，列出仍需复验的项目，先不要改动或发布。';
  if (row.status === 'delivered') return '请整理本轮交付物及验证范围，分别列出已经确认的结果和待核对项。';
  return '请梳理当前进度、待确认事项和下一步建议，先不要执行外部操作。';
}

export function buildQuestion(a, input) {
  const choice = a.models.find((_, i) => i === input.index);
  if (!a.authorized || !a.aiEnabled || !choice || !input.confirmed || !input.prompt.trim())
    throw new Error('请确认问题、模型、渠道和本次发送范围');
  if (choice.crossChannel && !input.crossConfirmed) throw new Error('请另行确认跨渠道发送');
  const snippets =
    input.include && input.snippet.trim()
      ? [{ id: 'manual', label: '手动选取', text: input.snippet.trim() }]
      : [];
  return {
    prompt: input.prompt.trim(),
    snippets,
    channel: choice.channel,
    model: choice.model,
    confirmed: true,
    crossConfirmed: !!input.crossConfirmed,
  };
}

// Only this renderer owns in-progress text. No draft, prompt or model result
// is written to profile storage, global clipboard or the automatic task feed.
const escape = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const button = (action, label, value = '', cls = '') =>
  `<button type="button" class="${cls}" data-pa="${action}" data-value="${escape(value)}">${escape(label)}</button>`;
const option = (key, label, selected) =>
  `<option value="${escape(key)}" ${selected === key ? 'selected' : ''}>${escape(label)}</option>`;
const projectOptions = (a, id) => a.projects.map((p) => option(p.id, p.name, id)).join('');
const badge = (t) => `<span class="pa-badge pa-${escape(t.status)}">${escape(t.statusName)}</span>`;
const inline = (items) => `<div class="pa-inline">${items}</div>`;
const hint = (s) => `<p class="pa-hint">${escape(s)}</p>`;
const heading = (title, actions) => `<div class="pa-head"><h2>${escape(title)}</h2>${actions || ''}</div>`;
const dateText = (t) =>
  t
    ? new Date(t).toLocaleString('zh-CN', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '未设时间';
const dateValue = (t) =>
  t ? new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
const nextDay = (hour) => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
};
const statusList = [
  ['waiting', '等我处理'],
  ['working', '正在执行'],
  ['feedback', '等待反馈'],
  ['failed', '遇到阻塞'],
  ['done', '已经完成'],
  ['paused', '暂时搁置'],
];
const statusOptions = (status) => statusList.map(([key, label]) => option(key, label, status)).join('');
let ui, events, renderStamp, currentScope;
function reset() {
  return {
    filter: '',
    status: '',
    search: '',
    drafts: new Map(),
    editing: '',
    question: '',
    model: 0,
    ai: false,
    aiResult: '',
    busy: false,
  };
}
function cancelModel() {
  if (ui?.busy) window.yunzai?.cancelAsk?.();
  if (ui) {
    ui.busy = false;
    ui.aiResult = '';
    ui.request = null;
  }
}
export function leavePA() {
  events?.abort();
  events = null;
  renderStamp = '';
  cancelModel();
}
function setDraft(row, value) {
  ui.drafts.set(row.id, { text: value, position: ui.drafts.get(row.id)?.position || 'append' });
}
function projectForm(a, project, scope = false) {
  return `<label>范围<select name="project">${projectOptions(a, project)}${scope ? option('*', '全部项目', project) : ''}</select></label>`;
}
function todoForm(a, t = null, source = null) {
  return `<form class="pa-edit" data-form="todo" data-key="${escape(t?.id || source?.id)}">
    ${heading(t ? '修改待办' : '新建个人待办', button('cancel', '取消', '', 'ghost'))}
    <label>待办内容<input name="title" value="${escape(t?.title)}" required maxlength="100" autocomplete="off" placeholder="例：核对原生 Windows x64 的测试结果"></label>
    ${t || source ? hint((source ? '来源 · ' : '项目 · ') + (source?.title || t?.projectName)) : projectForm(a, a.project)}
    <label>提醒时间 · ${escape(a.timezone)}<input name="due" type="datetime-local" value="${dateValue(t?.due)}"></label>
    ${hint('只在 Code 运行时提醒。留空则持续保留，不会自动执行。')}
    <button class="primary">${t ? '保存修改' : '加入清单'}</button>
  </form>`;
}
function watchForm(a) {
  const choices = [
    ['', '仅按时间'],
    ['delivered', '有新交付'],
    ['waiting', '有决定待处理'],
    ['failed', '出现失败'],
    ['review', '需要复验'],
    ['passed', '验证通过'],
  ];
  return `<section class="pa-scroll pa-single">${heading('项目管家', button('cancel', '返回清单'))}
    ${hint('只核对指定项目的本地工作记录。每个项目一条约定，再次保存会替换原约定。')}
    ${a.watches
      .map(
        (
          w,
        ) => `<div class="pa-note">${heading(a.projects.find((p) => p.id === w.project)?.name, button('unwatch', '停止跟进', w.project))}
      <div><b>${escape(w.title)}</b> · ${escape(choices.find(([k]) => k === w.event)?.[1] || '定时')} ${escape(w.time)} ${w.weekly !== null ? '每周' + '日一二三四五六'[w.weekly] : ''}</div>
      ${hint(w.start + ' – ' + w.end + ' · 上次核对 ' + dateText(w.last))}</div>`,
      )
      .join('')}
    <form class="pa-edit" data-form="watch">${projectForm(a, a.project)}
      <label>跟进目标<input name="title" maxlength="60" required placeholder="复核打包、交接和反馈进度"></label>
      <label>触发条件<select name="event">${choices.map(([k, v]) => option(k, v)).join('')}</select></label>
      <div class="pa-inline"><label>工作开始<input name="start" type="time" value="09:00"></label>
      <label>工作结束<input name="end" type="time" value="18:00"></label></div>
      <div class="pa-inline"><label>检查时间 · ${escape(a.timezone)}<input name="time" type="time"></label>
      <label>复盘频率<select name="weekly">${option('', '每天')}${Array.from('一二三四五六日', (day, i) => option(String((i + 1) % 7), '每周' + day)).join('')}</select></label></div>
      ${inline('<button class="primary">保存约定</button>' + (a.watches.length ? button('stop', '退回主动助理') : ''))}
    </form></section>`;
}
function blank(pet, title, copy, buttons = '') {
  return `<div class="pa-empty">${pet({ width: 104 })}<h3>${escape(title)}</h3>${hint(copy)}${inline(buttons)}</div>`;
}
const handoff = (t) =>
  t.personal &&
  ['waiting', 'working', 'failed'].includes(t.status) &&
  /测试包|发包|安装包|交接|发送|分发/.test(t.title);
function primaryAction(t) {
  if (!t.personal) return button('locate', '回到原会话', t.id, 'primary');
  if (t.status === 'feedback') return button('reply', '收到反馈', t.id, 'primary');
  if (t.status === 'done')
    return t.canUndo ? button('undo', '撤销完成', t.id) : button('mark', '重新打开', 'waiting');
  if (t.status === 'paused') return button('mark', '恢复跟进', 'waiting', 'primary');
  if (handoff(t)) return button('mark', '我已发包', 'feedback', 'primary');
  return button('mark', '标为完成', 'done', 'primary');
}
function taskList(rows, selected, mode) {
  return `<nav aria-label="任务列表" class="pa-list pa-scroll">${rows
    .map(
      (
        t,
      ) => `<button class="pa-row ghost" type="button" title="${escape(t.title)} · ${escape(t.projectName)}" data-pa="select" data-value="${escape(t.id)}" aria-current="${selected?.id === t.id}">
    <span class="pa-item-title">${escape(t.title)}</span>
    <small>${escape(mode === 'calendar' ? dateText(t.due) : t.projectName)} · ${escape(t.statusName)}</small></button>`,
    )
    .join('')}</nav>`;
}
function draftForm(t) {
  const draft = ui.drafts.get(t.id);
  if (!draft) return '';
  return `<div class="pa-note">
    <label>可编辑草稿<textarea rows="3" name="draft" maxlength="2000">${escape(draft.text)}</textarea></label>
    ${t.sourceId && window.yunzai?.draft ? inline(`<select name="position" aria-label="草稿插入位置">${option('append', '加在原输入后', draft.position)}${option('prepend', '放在原输入前', draft.position)}</select>` + button('draftInsert', '放入原会话', t.id, 'primary')) : hint('没有可用的原会话。可选中文本后自行使用。')}
    ${hint('仅准备文字，保留原输入，不会自动发送。')}
    ${button('discard', '丢弃草稿', t.id, 'ghost')}</div>`;
}
function replyForm(t) {
  return `<form data-form="reply" data-key="${escape(t.id)}" class="pa-edit">
    <label>我收到的反馈<textarea name="text" rows="3" maxlength="160" required placeholder="只写核实过的结果，不含原始消息"></textarea></label>
    ${hint('记录后取消交接提醒，独立复验项仍保留。')}
    ${inline('<button class="primary">记录回信</button>' + button('cancel', '取消'))}
  </form>`;
}
function quickPanel(a, t, pet) {
  if (!t)
    return blank(
      pet,
      '今天可以轻松些',
      '工作进度和你交代的事会出现在这里。',
      button('toAdd', '记一件事', '', 'primary'),
    );
  const index = a.todos.findIndex((it) => it.id === t.id);
  if (ui.editing === 'reply')
    return `<div class="pa-quick"><h2 title="${escape(t.title)}">${escape(t.title)}</h2>${replyForm(t)}</div>`;
  return `<div class="pa-quick">
    <div class="pa-sky">${pet({ width: 116 })}<div>${badge(t)}${hint(t.projectName)}</div></div>
    <h2 title="${escape(t.title)}">${escape(t.title)}</h2>
    ${hint(t.due ? dateText(t.due) + ' · ' + t.next : t.next + ' · ' + t.source)}
    ${inline(primaryAction(t) + button('details', '看详情', t.id, 'ghost') + (a.todos.length > 1 ? button('select', '换一件', a.todos[(index + 1) % a.todos.length].id, 'ghost') : ''))}
    ${t.personal ? inline(hint('只改本地进度，实际发送由你完成。') + (t.canUndo ? button('undo', '撤销', t.id, 'ghost') : '')) : ''}
  </div>`;
}

function titleBar(t) {
  const title = escape(t.title);
  const expandable = [...t.title].length > 20;
  const label = expandable
    ? `<button type="button" data-pa="full" class="ghost pa-name" title="${title}" aria-haspopup="dialog"><span>${title}</span></button>`
    : title;
  return `<div class="pa-head pa-title"><h2>${label}</h2>${button('quick', '放回浮窗', t.id, 'ghost')}</div>`;
}
function detail(a, t) {
  const personal = t.personal;
  const active = personal && !['done', 'paused'].includes(t.status);
  const source = personal ? a.todos.find((r) => !r.personal && r.sourceId === t.sourceId) : null;
  const timeline = [
    [t.created, '加入我的清单'],
    [source?.at, source?.statusName + ' · 原会话'],
    [t.at, t.reply ? '本人补充了反馈' : t.statusName + ' · ' + t.source],
  ];
  if (ui.editing === 'edit' || ui.editing === 'link')
    return `<div class="pa-detail pa-scroll">${ui.editing === 'edit' ? todoForm(a, t) : todoForm(a, null, t)}</div>`;
  return `<section class="pa-detail pa-scroll">
    ${titleBar(t)}
    <div class="pa-inline pa-meta">${badge(t)}<small title="${escape(t.projectName)}">${escape(t.projectName)}</small><small>· ${escape(t.owner)}</small></div>
    ${hint(t.next)}
    ${inline(primaryAction(t) + (personal && t.sourceId ? button('locate', '原会话', t.id) : '') + button('draft', '拟一句', t.id) + (!personal ? button('link', '另记待办', t.id) : ''))}
    ${handoff(t) ? hint('只记录已发包，不会发送文件。') : ''}
    ${t.reply ? `<div class="pa-note">${escape(t.reply)}${hint('个人反馈仅用于交接，不作为复验依据。')}</div>` : ''}
    ${ui.editing === 'reply' ? replyForm(t) : ''}
    ${draftForm(t)}
    ${
      active
        ? `<div class="pa-note">${heading(t.due ? '提醒 · ' + dateText(t.due) : '下次提醒', t.due ? button('clearDue', '撤销提醒', t.id, 'ghost') : '')}
      ${inline(button('morning', '明早 10 点', t.id) + button('afternoon', '明天下午 3 点', t.id) + button('edit', '自选时间', t.id, 'ghost'))}
      ${t.noticeAt && t.status === 'feedback' ? hint('到点时本地未记录反馈，请自行核对。') : ''}</div>`
        : ''
    }
    <h3>依据与进度</h3>
    <ol class="pa-timeline">${timeline
      .filter(([date]) => date)
      .sort(([a], [b]) => a - b)
      .map(([date, s]) => `<li><time>${dateText(date)}</time> ${escape(s)}</li>`)
      .join('')}</ol>
    ${personal ? `<form data-form="mark"><div class="pa-inline"><select name="status" aria-label="个人进度">${statusOptions(t.status)}</select><button>更改状态</button>${t.canUndo ? button('undo', '撤销上一步', t.id, 'ghost') : ''}</div></form>` : ''}
    ${inline(
      (personal ? button('edit', '编辑', t.id) : '') +
        button('mute', t.muted ? '恢复提醒' : '静音', t.id) +
        (personal
          ? button('remove', '移除待办', t.id, 'ghost')
          : ['delivered', 'review', 'stopped'].includes(t.status)
            ? button('dismiss', '移除书签', t.id, 'ghost')
            : ''),
    )}
  </section>`;
}
function sources(a, tab, pet) {
  if (ui.editing === 'watch') return watchForm(a);
  if (ui.editing === 'new') return `<div class="pa-single pa-scroll">${todoForm(a)}</div>`;
  const data = tab === 'calendar' ? a.reminders : tab === 'inbox' ? a.inbox : a.todos;
  const all = data.filter(
    (t) => (!ui.filter || ui.filter === t.project) && (!ui.status || ui.status === t.status),
  );
  const rows = all.filter((t) =>
    [t.title, t.projectName].join(' ').toLowerCase().includes(ui.search.toLowerCase()),
  );
  const title = tab === 'calendar' ? '提醒日历' : tab === 'inbox' ? '收件箱' : '今日跟进';
  const selected = rows.find((t) => t.id === a.selected) || rows[0];
  const tools = inline(
    button('watch', a.watches.length ? '项目管家 · ' + a.watches.length : '项目管家') +
      button('new', '＋ 新建待办', '', 'primary'),
  );
  const filters = `<div class="pa-filters">
    <input type="search" name="search" aria-label="搜索待办" placeholder="搜索任务与项目" value="${escape(ui.search)}">
    <select name="filter" aria-label="按项目筛选">${option('', '所有项目', ui.filter)}${projectOptions(a, ui.filter)}</select>
    <select name="statusFilter" aria-label="按状态筛选">${option('', '全部状态', ui.status)}${statusOptions(ui.status)}${[
      ['review', '待核对'],
      ['passed', '验证通过'],
      ['delivered', '已交付'],
      ['stopped', '已停止'],
    ]
      .map(([k, n]) => option(k, n, ui.status))
      .join('')}</select>
    <small>${rows.length} 件事</small></div>`;
  const empty =
    all.length || data.length
      ? blank(pet, '没有匹配的事项', '换个关键词，或试试清空筛选。', button('reset', '清空筛选'))
      : blank(
          pet,
          tab === 'inbox' ? '信箱还空着' : tab === 'calendar' ? '暂时没有提醒' : '现在没有待办',
          tab === 'inbox'
            ? '文件交付和你补充的反馈会留在这里。'
            : '我会在这里守着进度。也可以交代一件事，约好时间再回来。',
          tab === 'inbox' ? '' : button('new', '记一件事', '', 'primary'),
        );
  return `<section class="pa-tasks">${heading(title, tools)}${filters}
    ${selected ? `<div class="pa-split">${taskList(rows, selected, tab)}${detail(a, selected)}</div>` : empty}
  </section>`;
}

function memory(a, pet) {
  const selected = a.memories.find((m) => m.id === ui.memory);
  if (ui.editing === 'memory')
    return `<div class="pa-single pa-scroll"><form class="pa-edit" data-form="memory" data-key="${escape(selected?.id)}">
    ${heading(selected ? '修改偏好' : '告诉我一件事', button('cancel', '取消'))}
    <label>记住什么<input name="text" value="${escape(selected?.text)}" required maxlength="80" placeholder="例如，先给我看图，再按平台说结果"></label>
    ${projectForm(a, selected ? (selected.project ?? '*') : a.project, true)}
    <label>到期时间 · ${escape(a.timezone)}<input type="datetime-local" name="expires" value="${dateValue(selected?.expires)}"></label>
    ${hint('仅在本地使用这句偏好。临时分工请写明期限。不要填写密钥、日志或操作授权。')}
    <button class="primary">保存偏好</button></form></div>`;
  const memories = a.memories.filter((m) => !ui.scope || (m.project ?? '*') === ui.scope);
  const s = a.suggestion;
  const bookmarks = a.todos.filter(
    (t) =>
      !t.personal &&
      (!ui.scope || t.project === ui.scope) &&
      ['waiting', 'delivered', 'review', 'stopped'].includes(t.status),
  );
  return `<section class="pa-scroll pa-single">
    ${heading('记忆本', inline(button('pause', a.memoryPaused ? '恢复使用' : '暂停使用') + button('memory', '＋ 新偏好', '', 'primary')))}
    ${hint(a.memoryPaused ? '已暂停使用工作偏好。你仍可查看、修改和删除记录。' : '只有你明确同意的偏好才会生效。它们不能批准操作。')}
    ${inline(
      `<select name="scope" aria-label="记忆范围">${option('', '所有范围', ui.scope)}${projectOptions(a, ui.scope)}${option('*', '跨项目', ui.scope)}</select>` +
        button('suggestions', a.suggestions ? '关闭习惯建议' : '开启习惯建议') +
        (ui.scope && ui.scope !== '*' ? button('clearProject', '清空该项目', ui.scope, 'ghost') : ''),
    )}
    ${
      s
        ? `<div class="pa-note">${heading('要记下这个习惯吗？')}${hint('在三个不同的使用日观察到 · ' + s.text)}
      ${inline(button('suggest', '仅这个项目', 'project', 'primary') + button('suggest', '记住这个习惯', 'all') + button('suggest', '不用记', 'dismiss', 'ghost'))}</div>`
        : ''
    }
    ${
      memories.length
        ? memories
            .map(
              (m) => `<div class="pa-record"><h3>${escape(m.text)}</h3>
      ${hint((a.projects.find((p) => p.id === m.project)?.name || '全部项目') + ' · ' + m.source + ' · ' + (m.expires ? '到 ' + dateText(m.expires) : '长期') + (m.skip ? ' · 本次不用' : ''))}
      ${hint('创建 ' + dateText(m.created) + ' · 最近使用 ' + (m.usedAt ? dateText(m.usedAt) : '尚未使用'))}
      ${inline(button('memory', '修改', m.id) + button('skip', '本次不用', m.id) + button('forget', '忘记', m.id, 'ghost'))}
    </div>`,
            )
            .join('')
        : hint('这里还没有你保存的偏好。')
    }
    ${heading('工作书签')}
    ${hint('交付位置保留七天，解决后的请求自动撤下。工作书签不包含文件正文。')}
    ${
      bookmarks.length
        ? bookmarks
            .map(
              (t) => `<div class="pa-record">${heading(t.title, button('locate', '原会话', t.id))}
      ${inline(badge(t) + hint(t.projectName + ' · ' + dateText(t.at)) + (t.status !== 'waiting' ? button('dismiss', '移除书签', t.id, 'ghost') : ''))}</div>`,
            )
            .join('')
        : blank(pet, '暂时没有书签', '待确认和新交付会自动出现在这里。')
    }
  </section>`;
}
function review(s, pet) {
  const a = s.assistant,
    g = s.growth || {},
    today = g.today || {};
  const answer = answerLocal(s, '今日回顾');
  const pending = answerLocal(s, '明天从哪继续').rows;
  const rows = (list) =>
    list
      .map(
        (t) =>
          `<button type="button" class="pa-review-row ghost" data-pa="details" data-value="${escape(t.id)}">${badge(t)}<b>${escape(t.title)}</b><small>${escape(t.projectName)}</small></button>`,
      )
      .join('');
  return `<section class="pa-scroll pa-single">
    ${heading('今日回顾', button('growth', '成长记录'))}
    <div class="pa-note pa-summary">${pet({ width: 108 })}<div><h3>${escape(a.today)}</h3>${hint(answer.text)}
      ${hint('口袋 ' + (g.stars ?? 0) + ' 颗 · 累计喂食 ' + (g.fed ?? 0) + ' 颗' + (g.nextReward ? ' · 距下一份礼物还差 ' + g.nextReward + ' 颗' : ''))}</div></div>
    ${answer.rows.length ? heading('交付与核对') + rows(answer.rows) : ''}
    ${a.morning.length ? heading('今天从这里接续') + rows(a.morning) : ''}
    ${heading('接下来可以看')}
    ${pending.length ? rows(pending) : hint('今天没有未完成的跟进。')}
    ${hint('交付只表示出现了成果，不能代替安装或发布回执。')}
  </section>`;
}
function modelForm(a) {
  if (!a.models.length) return hint('当前没有可用渠道，仍可在本地提问。');
  const model = a.models[ui.model] || a.models[0];
  return `<form class="pa-note pa-edit" data-form="model">
    ${heading('本次发送预览')}
    <label>问题<textarea name="prompt" rows="2" required maxlength="2000">${escape(ui.question)}</textarea></label>
    <label>渠道与模型<select name="model">${a.models.map((m, i) => option(String(i), m.channel + ' · ' + m.model, String(ui.model))).join('')}</select></label>
    ${(model.channel + model.model).length > 20 ? `<output class="pa-destination">${escape(model.channel)} · ${escape(model.model)}</output>` : ''}
    <label>手动选取的内容<textarea name="snippet" rows="3" maxlength="4000" placeholder="仅粘贴已获授权的片段，不要包含凭据。"></textarea></label>
    <label class="pa-check"><input type="checkbox" name="include">发送上方片段，未勾选只发问题</label>
    ${model.crossChannel ? '<label class="pa-check"><input type="checkbox" name="cross" required>我同意本次跨渠道发送到 ' + escape(model.channel) + '</label>' : ''}
    <label class="pa-check"><input type="checkbox" name="confirm" required>本次请求可能产生费用。我已核对所选范围。</label>
    <div class="pa-inline pa-send"><button class="primary" ${ui.busy ? 'disabled' : ''}>${ui.busy ? '等待回答…' : '确认并发送一次'}</button>${button('cancelAsk', '取消')}</div>
    ${ui.aiResult ? `<div class="pa-answer" role="status" tabindex="-1">${escape(ui.aiResult)}</div>` : ''}
  </form>`;
}
function questions(s, pet) {
  const a = s.assistant,
    answer = ui.question ? answerLocal(s, ui.question, ui.useMemory) : null;
  // A skipped preference stays skipped for this answer even after the host
  // consumes the one-shot flag. A deleted preference is never cached as text.
  if (answer?.memories) answer.memories = answer.memories.filter((m) => ui.usedIds?.includes(m.id));
  return `<section class="pa-scroll pa-single">
    ${heading('问云崽', button('ai', a.aiEnabled ? '关闭可选 AI' : '开启可选 AI'))}
    <div class="pa-summary">${pet({ width: 104 })}<div><h3>先问问本地记录</h3>${hint('本地回答不调用模型。只有逐次确认后，选中的内容才会发给指定模型。')}</div></div>
    ${inline(['现在有几个任务在跑？', '今天做了什么？', '你记得我什么？', '今天得了几颗星星？'].map((q) => button('ask', q, q)).join(''))}
    <form data-form="ask" class="pa-edit">
      <div class="pa-inline"><input name="question" aria-label="问云崽" placeholder="问问任务、交付或成长…" maxlength="500" required autocomplete="off"><button class="primary">本地提问</button></div>
      <label class="pa-check"><input type="checkbox" name="skipMemory">本次不用工作偏好</label>
    </form>
    ${
      answer
        ? `<div class="pa-note" aria-live="polite"><h3>${escape(ui.question)}</h3><p>${escape(answer.text)}</p>
      ${(answer.memories || []).map((m) => hint(m.text + ' · ' + m.source)).join('')}
      ${inline(
        answer.rows
          .slice(0, 8)
          .map((t) => button('details', t.title, t.id))
          .join('') +
          (answer.growth ? button('growth', '查看成长依据') : '') +
          (answer.memories ? button('memories', '查看记忆本') : '') +
          (answer.rest ? button('quiet', '安静一小时') : '') +
          (answer.remind ? button('toAdd', '确认提醒时间') : '') +
          (a.aiEnabled && !ui.ai ? button('prepare', '选择片段交给 AI') : ''),
      )}</div>`
        : ''
    }
    ${a.aiEnabled && ui.ai ? modelForm(a) : ''}
  </section>`;
}
function confirmation() {
  const c = ui.confirm;
  if (c.full)
    return `<dialog class="pa-confirm pa-full" aria-labelledby="pa-full-heading">
    <h2 id="pa-full-heading">任务详情</h2><p>${escape(c.title)}</p>${hint(c.project)}
    ${inline(button('cancel', '收起全文', '', 'primary'))}</dialog>`;
  return `<dialog class="pa-confirm" role="alertdialog" aria-labelledby="pa-confirm-title" aria-describedby="pa-confirm-body">
    <h2 id="pa-confirm-title">${escape(c.title)}</h2>
    <p id="pa-confirm-body">${escape(c.message)}</p>
    ${inline(button('cancel', '取消') + button('confirm', '确认', '', 'primary'))}
  </dialog>`;
}
function markup(s, opts) {
  const a = s.assistant,
    { pet, view, tab } = opts;
  if (!a?.authorized)
    return blank(
      pet,
      '工作记录已收起',
      '验证当前身份后可继续跟进。仍可使用本地养成与小屋。',
      button('growth', '去看成长'),
    );

  if (view === 'quick') return quickPanel(a, a.todos.find((t) => t.id === a.selected) || a.todos[0], pet);
  if (tab === 'memory') return memory(a, pet);
  if (tab === 'ask') return questions(s, pet);
  if (tab === 'review') return review(s, pet);
  return sources(a, tab, pet);
}

function currentTask(a, tab, view) {
  if (view === 'quick') return a.todos.find((t) => t.id === a.selected) || a.todos[0];
  const data = tab === 'calendar' ? a.reminders : tab === 'inbox' ? a.inbox : a.todos;
  const rows = data.filter(
    (t) =>
      (!ui.filter || ui.filter === t.project) &&
      (!ui.status || ui.status === t.status) &&
      [t.title, t.projectName].join(' ').toLowerCase().includes(ui.search.toLowerCase()),
  );
  return rows.find((t) => t.id === a.selected) || rows[0];
}

export function renderPA(container, s, opts) {
  const a = s.assistant || { authorized: false };
  const scope = JSON.stringify([a.id, a.authorized, a.projects?.map((p) => p.id).sort()]);
  if (!ui || scope !== currentScope) {
    leavePA();
    currentScope = scope;
    ui = reset();
  }
  const { view, tab, act, open, toast } = opts;
  const key = view + ':' + tab;
  ui.latest = s;
  const scopeKey = JSON.stringify([
    a.memories?.map((m) => [m.id, m.at]),
    a.memoryPaused,
    a.models,
    a.project,
  ]);
  if (ui.privacyKey !== scopeKey) {
    cancelModel();
    ui.ai = false;
    ui.privacyKey = scopeKey;
  }
  const stamp = JSON.stringify([
    key,
    a,
    s.growth?.xp,
    s.growth?.stars,
    s.growth?.fed,
    s.growth?.today?.rounds,
  ]);
  if (renderStamp === stamp && container.querySelector('.pa')) return;
  renderStamp = stamp;
  const redraw = () => {
    if (ui !== session || ui.key !== key || !container.isConnected) return;
    renderStamp = '';
    renderPA(container, ui.latest, opts);
  };
  const session = ui;
  if (ui.key !== key) {
    cancelModel();
    ui.ai = false;
    ui.editing = '';
    ui.confirm = null;
    ui.key = key;
  }
  if (!a.aiEnabled) {
    cancelModel();
    ui.ai = false;
  }
  for (const id of ui.drafts.keys()) if (!a.todos?.some((t) => t.id === id)) ui.drafts.delete(id);
  const row = currentTask(a.authorized ? a : { todos: [], reminders: [], inbox: [] }, tab, view);
  if (ui.lastId !== row?.id) {
    if (ui.confirm?.full) ui.confirm = null;
    if (['edit', 'link', 'reply'].includes(ui.editing)) ui.editing = '';
    ui.lastId = row?.id;
  }
  events?.abort();
  events = new AbortController();
  const { signal } = events;
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      if (ui.confirm || ui.editing || ui.ai) {
        event.preventDefault();
        if (ui.ai) {
          cancelModel();
          ui.ai = false;
          ui.focus = '[data-pa=prepare]';
        } else closeForm();
        redraw();
      }
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden && ui.busy) {
        cancelModel();
        ui.ai = false;
        redraw();
      }
    },
    { signal },
  );
  const old = container.querySelector('.pa');
  const focus = old?.contains(document.activeElement) ? document.activeElement : null;
  const priorName = focus?.name;
  const priorAction = focus?.dataset?.pa;
  const caret = focus?.selectionStart;
  const scroll = Array.from(old?.querySelectorAll('.pa-scroll') || [], (e) => e.scrollTop);
  const active = old?.dataset.page === key;
  const sameRow = old?.dataset.selected === row?.id;
  const previous = active
    ? Array.from(old.querySelectorAll('form'), (form) => [
        form.dataset.form,
        form.dataset.key,
        Array.from(form.elements, (e) => [e.name, e.value, e.checked]),
      ])
    : [];
  container.innerHTML = `<div class="pa ${view === 'quick' ? 'pa-float' : ''}" data-page="${escape(key)}">${markup(s, opts)}${ui.confirm ? confirmation() : ''}</div>`;
  const root = container.querySelector('.pa');
  root.dataset.selected = row?.id || '';
  opts.paint?.(s);
  for (const form of root.querySelectorAll('form')) {
    const before = previous.find(([name, id]) => name === form.dataset.form && id === form.dataset.key);
    if (!before || form.dataset.form === 'mark') continue;
    for (const [name, value, checked] of before[2]) {
      const input = form.elements.namedItem(name);
      if (!input || name === 'model' || (!ui.busy && ['cross', 'confirm'].includes(name))) continue;
      input.value = value;
      if (input.type === 'checkbox') input.checked = checked;
    }
  }
  if (ui.busy) {
    for (const field of root.querySelectorAll('[data-form=model] :is(input,select,textarea)'))
      field.disabled = true;
  }
  for (const select of root.querySelectorAll('select')) {
    const showFullValue = () => {
      select.title = select.selectedOptions[0]?.textContent || '';
    };
    showFullValue();
    select.addEventListener('change', showFullValue, { signal });
  }
  if (active) {
    root.querySelectorAll('.pa-scroll').forEach((el, i) => {
      if (!el.classList.contains('pa-detail') || sameRow) el.scrollTop = scroll[i] || 0;
    });
    const next = Array.from(root.querySelectorAll('input,select,textarea,button')).find((el) =>
      priorName
        ? el.name === priorName
        : priorAction && el.dataset.pa === priorAction && el.dataset.value === focus.dataset.value,
    );
    next?.focus({ preventScroll: true });
    if (caret != null && next?.setSelectionRange) next.setSelectionRange(caret, caret);
  }
  const dialog = root.querySelector('.pa-confirm');
  if (dialog) {
    dialog.addEventListener(
      'cancel',
      (e) => {
        e.preventDefault();
        closeForm();
        redraw();
      },
      { signal },
    );
    dialog.showModal();
  }
  if (ui.focus) {
    const el = root.querySelector(ui.focus);
    ui.focus = '';
    el?.focus();
    el?.scrollIntoView({ block: 'nearest' });
  }
  const report = (e) => {
    if (ui === session) toast(e?.message || '操作未完成，请重试');
  };
  const run = async (action, finish = true) => {
    const snapshot = await act({ type: 'assistant', action });
    if (!snapshot || ui !== session || ui.key !== key) return;
    if (finish) {
      ui.editing = '';
      ui.confirm = null;
    }
    renderStamp = '';
    if (ui.key === key && container.isConnected) renderPA(container, snapshot, opts);
    return snapshot;
  };
  const set = (type, data = {}) => run({ type, ...data });
  const choose = async (id) => {
    if (id && id !== a.selected) await set('select', { id });
  };
  const visit = async (id, destination) => {
    ui.status = '';
    ui.filter = '';
    ui.search = '';
    await choose(id);
    if (ui === session) open(destination, 'tasks');
  };
  const prompt = async (question, useMemory = true) => {
    cancelModel();
    ui.question = question.trim();
    ui.useMemory = useMemory;
    ui.ai = false;
    const answer = answerLocal(s, ui.question, useMemory);
    ui.usedIds = answer.memories?.map((m) => m.id);
    redraw();
    if (answer.memories && useMemory)
      await run({ type: 'used', ids: answer.memories.map((m) => m.id) }, false);
  };
  function closeForm() {
    ui.editing = '';
    ui.confirm = null;
    ui.focus = ui.back;
    ui.back = '';
  }
  const click = async (el) => {
    const action = el.dataset.pa,
      value = el.dataset.value;
    const id = row?.id;
    const update = (type, data = {}) => set(type, { id, ...data });
    const confirm = (message, cmd) => {
      ui.back = '[data-pa=' + action + ']';
      ui.confirm = { message, action: cmd, title: el.textContent.trim() + '？' };
      ui.focus = '[data-pa=cancel]';
      redraw();
    };
    switch (action) {
      case 'cancel':
        closeForm();
        return redraw();
      case 'full':
        ui.back = '[data-pa=full]';
        ui.confirm = { full: true, title: row.title, project: row.projectName };
        ui.focus = '[data-pa=cancel]';
        return redraw();
      case 'confirm':
        return run(ui.confirm.action);
      case 'reset':
        ui.status = '';
        ui.filter = '';
        ui.search = '';
        return redraw();
      case 'toAdd':
        return open('panel', 'tasks');
      case 'memories':
        return open('panel', 'memory');
      case 'growth':
        return open('panel', 'growth');
      case 'details':
        return visit(value, 'panel');
      case 'quick':
        return visit(value, 'quick');
      case 'select':
        return set('select', { id: value });
      case 'locate': {
        const t = a.todos.find((item) => item.id === value);
        if (!t?.sourceId) return toast('原会话已不可用');
        const result = await act({ type: 'locate', id: t.sourceId });
        if (result && !t.personal) await run({ type: 'visited', id: t.id }, false);
        return;
      }
      case 'reply':
      case 'edit':
      case 'link':
      case 'new':
      case 'watch':
      case 'memory':
        ui.back = '[data-pa=' + action + ']';
        ui.editing = action;
        ui.memory = value;
        ui.focus =
          action === 'reply' ? '[name=text]' : action === 'watch' ? '[name=project]' : 'form.pa-edit input';
        return redraw();
      case 'undo':
        return update('undo');
      case 'mark':
        return update('mark', { status: value });
      case 'morning':
      case 'afternoon':
      case 'clearDue':
        return update('edit', {
          due: action === 'clearDue' ? null : nextDay(action === 'morning' ? 10 : 15),
        });
      case 'mute':
        return update('mute', { enabled: !row?.muted });
      case 'remove':
        return confirm('删除这条个人待办和提醒，保留原会话及交付文件。', { type: 'remove', id: value });
      case 'dismiss':
        return confirm('仅移除工作书签，原会话和文件将保留。', { type: 'dismiss', id: value });
      case 'draft':
        ui.focus = 'textarea[name=draft]';
        if (!ui.drafts.has(id)) {
          const prefs = formatHints(row, a.preferences);
          setDraft(row, composeDraft(row, prefs));
          if (prefs.length || a.memories.some((m) => m.skip))
            return run({ type: 'used', ids: prefs.map((m) => m.id) }, false);
        }
        return redraw();
      case 'discard':
        ui.drafts.delete(id);
        return redraw();
      case 'draftInsert': {
        const draft = ui.drafts.get(id);
        if (!draft?.text.trim()) return toast('请先写入草稿');
        await window.yunzai.draft({ id: row.sourceId, ...draft });
        toast('已放入原会话，未发送');
        return;
      }
      case 'unwatch':
        return set('unwatch', { project: value });
      case 'stop':
        return confirm('停止所有项目自动核对，保留你指定的提醒。', { type: 'unwatch', all: true });
      case 'pause':
        return set('pause', { enabled: !a.memoryPaused });
      case 'suggestions':
        return set('suggestions', { enabled: !a.suggestions });
      case 'suggest':
        return set('suggestion', { id: a.suggestion?.id, choice: value });
      case 'skip':
        return set('skip', { id: value });
      case 'forget':
        return confirm('忘掉这条偏好，不影响个人提醒、原文件和成长。', { type: 'forget', id: value });
      case 'clearProject':
        return confirm('清空该项目的工作偏好、建议和交付书签。原会话、活动请求和个人待办会保留。', {
          type: 'forget',
          project: value,
        });
      case 'ask':
        return prompt(value);
      case 'ai':
        cancelModel();
        ui.ai = false;
        return set('ai', { enabled: !a.aiEnabled });
      case 'prepare':
        ui.ai = true;
        ui.focus = 'textarea[name=prompt]';
        return redraw();
      case 'cancelAsk':
        cancelModel();
        ui.ai = false;
        ui.focus = '[data-pa=prepare]';
        return redraw();
      case 'quiet':
        return act({ type: 'settings', patch: { quietUntil: Date.now() + 3600000 } });
    }
  };
  const submit = async (form) => {
    const data = Object.fromEntries(new FormData(form));
    const id = row?.id;
    const time = (key) => (data[key] ? new Date(data[key]).getTime() : null);
    switch (form.dataset.form) {
      case 'todo': {
        const changes = { title: data.title, due: time('due') };
        if (ui.editing === 'edit') return set('edit', { ...changes, id });
        ui.filter = '';
        ui.status = '';
        ui.search = '';
        return set('add', {
          ...changes,
          project: data.project || row?.project,
          sourceId: ui.editing === 'link' ? row?.sourceId : '',
        });
      }
      case 'reply':
        return set('reply', { id, text: data.text });
      case 'mark':
        return set('mark', { id, status: data.status });
      case 'watch':
        return set('watch', { ...data, weekly: data.weekly === '' ? null : Number(data.weekly) });
      case 'memory': {
        ui.scope = '';
        return set('memory', {
          id: ui.memory || undefined,
          text: data.text,
          expires: time('expires'),
          project: data.project === '*' ? null : data.project,
        });
      }
      case 'ask':
        return prompt(data.question, !data.skipMemory);
      case 'model': {
        if (ui.busy) return;
        const payload = buildQuestion(a, {
          index: Number(data.model),
          prompt: data.prompt,
          snippet: data.snippet,
          include: !!data.include,
          crossConfirmed: !!data.cross,
          confirmed: !!data.confirm,
        });
        const request = {};
        ui.request = request;
        ui.busy = true;
        ui.aiResult = '';
        redraw();
        try {
          const result = await window.yunzai.ask(payload);
          if (ui.request === request) ui.aiResult = result.text;
        } catch {
          if (ui.request === request) ui.aiResult = '暂时无法连接所选模型。本地回答仍可使用。';
        } finally {
          if (ui.request === request) {
            ui.busy = false;
            ui.focus = '.pa-answer';
            redraw();
          }
        }
      }
    }
  };
  root.addEventListener(
    'click',
    (e) => {
      const el = e.target.closest('button[data-pa]');
      if (el) click(el).catch(report);
    },
    { signal },
  );
  root.addEventListener(
    'submit',
    (e) => {
      e.preventDefault();
      submit(e.target).catch(report);
    },
    { signal },
  );
  root.addEventListener(
    'change',
    (e) => {
      const { name, value } = e.target;
      if (name === 'filter' || name === 'scope' || name === 'statusFilter') {
        ui[name === 'statusFilter' ? 'status' : name] = value;
        redraw();
      }
      if (name === 'position' && ui.drafts.has(row?.id)) ui.drafts.get(row.id).position = value;
      if (name === 'model') {
        cancelModel();
        ui.model = Number(value);
        redraw();
      }
    },
    { signal },
  );
  root.addEventListener(
    'input',
    (e) => {
      const { name, value } = e.target;
      if (name === 'draft' && row) setDraft(row, value);
      if (name === 'search' && !e.isComposing) {
        ui.search = value;
        redraw();
      }
      if (['prompt', 'snippet', 'include'].includes(name)) {
        e.target.form.elements.confirm.checked = false;
        if (e.target.form.elements.cross) e.target.form.elements.cross.checked = false;
      }
    },
    { signal },
  );
}
