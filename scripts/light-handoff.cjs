// Embedded into the workspace client at build time. Keep both functions self-contained.
function handoffDraft(sessionId, title, records) {
  const clean = (value, limit) => {
    if (typeof value !== 'string') return '';
    const text = value.slice(0, 4096).replace(/data:image\/[^\s)]+/gi, '[图片已省略]')
      .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*/gi, '[私钥已省略]')
      .replace(/https?:\/\/[^\s<>'"`]*[?@][^\s<>'"`]*/gi, '[含参数的链接已省略]')
      .replace(/\b(?:Bearer|Basic)\s+[^\s,;]+/gi, '[认证信息已省略]')
      .replace(/(?:\b[\w.-]{0,64}(?:api[_-]?key|token|password|passwd|secret|authorization|cookie)|\bkey|密钥|密码|令牌)["']?\s*[:=：]\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi, '[凭据已省略]')
      .replace(/\b(?:sk-|gh[pousr]_|github_pat_|AKIA|xox[baprs]-)[\w-]{8,}/gi, '[密钥已省略]')
      .replace(/[A-Za-z0-9+/=_-]{160,}/g, '[长数据已省略]').trim();
    return text.length > limit ? text.slice(0, limit - 1) + '…' : text;
  };
  const users = [], replies = [], files = new Set();
  let todos = [];
  for (const { event } of records.slice(-600)) {
    const { type, data, surfaceOp } = event;
    if (type === 'tool/call' && ['write', 'edit', 'apply_patch', 'todo_write'].includes(data.name)) {
      if (typeof data.arguments !== 'string' || data.arguments.length > 65536) continue;
      let args;
      try { args = JSON.parse(data.arguments); } catch { continue; }
      if (data.name === 'todo_write') {
        if (Array.isArray(args?.todos)) todos = args.todos.slice(0, 40);
      } else if (data.name === 'apply_patch') {
        for (const match of String(args?.input).matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)) files.add(clean(match[1], 120));
      } else if (args?.file_path) files.add(clean(args.file_path, 120));
      continue;
    }
    if (surfaceOp !== 'append') continue;
    const human = type === 'user/message' && data.source?.kind === 'user';
    if (!human && type !== 'assistant/message') continue;
    const content = human ? data.content : data.message?.content;
    if (!Array.isArray(content)) continue;
    const text = content.filter(part => part.type === 'text').slice(0, 8)
      .map(part => clean(part.text, 1400)).join('\n').trim();
    if (text) (human ? users : replies).push(text);
  }
  const excerpt = (messages, pattern) => messages.flatMap(text => text.split(/[\n。；]+/))
    .filter(line => pattern.test(line)).slice(-3).join('；');
  const plan = done => todos.filter(item => item && (item.status === 'completed') === done)
    .map(item => clean(item.content, 120)).filter(Boolean).join('；');
  const label = clean(title, 96);
  const goal = [...new Set([users[0], users.at(-1)])].filter(Boolean).map(s => clean(s, 280)).join('；');
  const progress = [plan(true), replies.at(-1)].filter(Boolean).map(s => clean(s, 350)).join('；');
  return [
    `轻量续接 · 原会话：${label ? label + ' · ' : ''}${sessionId}`,
    '以下是最近历史的文本摘录，可能不完整，仅供参考；请核实后再继续。',
    ...[
      ['目标', goal, 570],
      ['约束', excerpt(users, /不要|禁止|不可|不能|只[读能需]|必须|保留|不得|避免|不改|must|do not|never/i), 320],
      ['进展', progress, 710],
      ['涉及文件', [...files].slice(-8).join('、') || excerpt(replies, /[\w-]+\.[a-z]{1,8}\b/i), 360],
      ['验证', excerpt(replies, /验证|测试|通过|失败|未跑|test|build|lint/i), 320],
      ['待办', plan(false) || excerpt(replies, /待办|下一步|剩余|尚未|还需|TODO|next step/i), 360],
    ].map(([name, text, limit]) => `${name}：${clean(text, limit).replace(/\s+/g, ' ') || '待补充'}`),
  ].join('\n');
}

function installLightHandoff(ctx, uiWorkspace, notify, makeDraft) {
  const sessions = ctx.get('sessions');
  const workspaceOf = id => ctx.workspaces.list.getSnapshot().items.find(item => item.sessionIds.includes(id));
  const createAccess = id => ctx.remoteAccess.source('workspace', id, 'session/create');
  const readAccess = id => ctx.remoteAccess.source('session', id, 'session/events');
  const zh = () => ctx.locale.bind('workspace')('menu.fork') === '分叉会话';
  const pending = new Set();
  async function run({ sessionId, displayTitle }, workspaceId) {
    if (pending.has(sessionId)) return;
    const signal = ctx.layout.beginNavigation();
    pending.add(sessionId);
    try {
      // Passive, bounded history only: do not activate or migrate the source.
      const page = await ctx.get('remote.session').events({ address: { kind: 'session', sessionId }, maxMessages: 48 }, signal);
      if (signal.aborted) return;
      if (!page.ok || workspaceOf(sessionId)?.workspaceId !== workspaceId) throw Error();
      const prompt = makeDraft(sessionId, displayTitle, page.value.records);
      // startSession/openWorkspace can reuse a blank that already holds a draft.
      const id = await sessions.create({ workspaceId });
      if (signal.aborted) return;
      if (id === sessionId) throw Error();
      await sessions.using(id, { source: 'controllerOperation', signal, facets: { conversation: true } }, ({ binding }) => {
        if (signal.aborted) return;
        const input = ctx.get('conversation')?.input;
        if (input?.requestDraftInitialization(binding, { prompt, whenDraftExists: 'keep' }) !== 'applied') throw Error();
        uiWorkspace.openSession(id);
      });
    } catch {
      if (!signal.aborted) notify({ kind: 'createFailed', message: zh() ? '未能准备续接草稿，请检查会话和工作区权限后重试。' : 'Could not prepare the handoff. Check session and workspace access.' });
    } finally {
      pending.delete(sessionId);
    }
  }
  ctx.effect(() => ctx.contextMenus.register({
    id: 'session.lightHandoff', target: 'session', order: 310,
    observe: ({ sessionId }) => {
      const workspace = workspaceOf(sessionId);
      return [ctx.workspaces.list, ctx.locale, sessions.list, readAccess(sessionId), ...(workspace ? [createAccess(workspace.workspaceId)] : [])];
    },
    resolve: target => {
      const { sessionId } = target;
      const workspace = workspaceOf(sessionId);
      const source = sessions.list.getSnapshot().byId[sessionId];
      if (!workspace || !source || source.blank || source.formatStatus === 'migration-required'
        || !readAccess(sessionId).getSnapshot() || !createAccess(workspace.workspaceId).getSnapshot()) return [];
      return [{ id: 'lightHandoff', label: zh() ? '轻量续接' : 'Lightweight handoff', icon: { key: 'workspace.fork' },
        run: () => run(target, workspace.workspaceId) }];
    },
  }), 'zmzai-code:light-handoff');
}

module.exports = { handoffDraft, installLightHandoff };
