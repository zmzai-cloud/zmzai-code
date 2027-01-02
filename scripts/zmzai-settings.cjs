// 这几段函数在构建时嵌入两个独立的客户端模块。菜单和设置侧栏共用同一份定义。
function zmSections() {
  return [
    ['usage', '账户与用量', 1, 'M20 21v-2a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v2 M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0'],
    ['go', 'ZMZAI Go', 2, 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2 M10 18h4'],
    ['alerts', '任务通知', 3, 'M5 10a7 7 0 1 1 14 0c0 4 1 5 2 7H3c1-2 2-3 2-7 M9 20a4 4 0 0 0 6 0'],
    ...(typeof window!=='undefined' && window.zmzaiTaskAlerts?.catalog ?
      [['yunzai','云崽',5,'M4 11L5 3L10 7H14L19 3L20 11A8 8 0 1 1 4 11M9 12v1m6-1v1M11 16h2']] : []),
    ['diagnostics', '请求诊断', 100, 'M2 12h5l3-9 4 18 3-9h5'],
    ['updates', '版本更新', 101, 'M21 4v6h-6 M3 20v-6h6 M21 10a9 9 0 0 0-16-4 M3 14a9 9 0 0 0 16 4'],
    ['support', '帮助与反馈', 102, 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 4 2.83c-1 .4-1 1-1 2.17 M12 17h.01'],
  ];
}
function zmIcon(path) {
  return react.createElement('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, react.createElement('path', { d: path }));
}

function zmMenu(trigger, shortcut) {
  const h = react.createElement;
  const name = trigger.current?.dataset.accountName || 'ZMZAI 账号';
  const entries = zmSections().map(([id, label, , path]) => ({ id, label, icon: zmIcon(path) }));
  const support = entries.pop();
  return [
    { type: 'label', id: 'profile', text: h('span', { className: 'zm-profile' },
      h('span', { 'aria-hidden': true }, Array.from(name)[0].toUpperCase()),
      h('span', null, h('strong', null, name), h('small', null, 'ZMZAI Code'))) },
    { type: 'separator', id: 'profile-end' },
    ...entries,
    { id: 'settings', label: '设置', shortcut, icon: h(_deepseek_ai_dsh_client_ui_primitives_client.IconSettingsOutlineRegular, { size: 16 }) },
    { type: 'separator', id: 'settings-end' },
    support,
    { id: 'logout', label: '退出登录', icon: h(LogoutIcon), danger: true },
  ];
}

function zmNavigate(openSettings, target) {
  const aliases = { logout: 'usage', checkUpdates: 'updates', autoUpdate: 'updates', installUpdate: 'updates', rollback: 'updates' };
  const id = Object.hasOwn(aliases, target) ? aliases[target] : target;
  const section = zmSections().some(([key]) => key === id) ? 'zm-' + id : 'general';
  // 新分栏挂载时读取一次。若已经位于该分栏，则直接交给当前组件。
  window.zmSettingsIntent = id === target ? null : { id, target };
  openSettings(section);
  window.dispatchEvent(new Event('zm-settings-navigate'));
}

// The active page stays mounted during filtering so unsaved provider fields
// and pending confirmations survive a search. Only render registered sections.
function useZMSettingsNav(rows, onSelect) {
  const h = react.createElement;
  const [query, setQuery] = react.useState('');
  const terms = {
    general: '语言 外观 主题 深色 浅色 字号 字体 权限 工作步骤 快捷键 交互 导入 theme',
    models: '提供商 密钥 api relay 推理',
    'zm-usage': '账号 余额 充值 费用 退出 登录 mcp token',
    'zm-go': '手机 扫码 配对',
    'zm-conversation': '对话 自动展示 mermaid 图表 手绘白板 优先使用视觉化表达 推荐下一条回复 推荐回复模型 glm-5.3-flash',
    'zm-yunzai':'云崽 桌宠 领养 助理 星星 成长 小屋',
    'zm-alerts': '提醒 授权 交付 失败',
    'zm-diagnostics': '诊断 报告 延迟 推荐失败',
    'zm-updates': '升级 回滚',
    'zm-support': '指南 github',
  };
  const choose = id => {
    onSelect(id);
    setQuery('');
  };
  const key = query.trim().toLowerCase();
  const hits = key ? rows.filter(row =>
    [row.label, row.id, terms[row.id]].join(' ').toLowerCase().includes(key)) : rows;
  return render => h(react.Fragment, null,
    h('label', { className: 'zm-settings-search' },
      zmIcon('M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6'),
      h('input', {
        type: 'search', value: query, placeholder: '搜索设置', 'aria-label': '搜索设置',
        autoComplete: 'off', onChange: event => setQuery(event.target.value),
        onKeyDown: event => {
          if (event.nativeEvent.isComposing || !hits.length) return;
          if (event.key === 'Enter' && key) {
            event.preventDefault();
            choose(hits[0].id);
          } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            event.currentTarget.closest('nav').querySelector('button')?.focus();
          }
        },
      })),
    hits.length ? hits.map(row => render(row, choose)) : h('span', { className: 'zm-settings-empty', role: 'status' }, '没有匹配的设置'));
}

function registerZMSettings(ctx) {
  ctx.slots.inject('settings.section', () => ctx.slots.register(
    { name: 'settings.section', id: 'zm-conversation', order: 4, label: () => '对话' }, ZMConversationSettings));
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register(
    { name: 'settings.section.icon', id: 'zm-conversation' },
    () => zmIcon('M5 3h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9l-6 4V5a2 2 0 0 1 2-2M8 9h8M8 13h5')));
  if (!window.zmzaiSettings) return;
  for (const [id, title, order, path] of zmSections()) {
    const key = 'zm-' + id;
    ctx.slots.inject('settings.section', () => ctx.slots.register(
      { name: 'settings.section', id: key, order, label: () => title },
      () => react.createElement(ZMZAISettings, { id, title, key })));
    ctx.slots.inject('settings.section.icon', () => ctx.slots.register(
      { name: 'settings.section.icon', id: key }, () => zmIcon(path)));
  }
}

function ZMZAISettings({ id, title }) {
  const h = react.createElement;
  const [data, setData] = react.useState({});
  const [usage,setUsage] = react.useState([]);
  const [report,setReport] = react.useState();
  const [refresh,setRefresh] = react.useState(0);
  react.useEffect(()=>{
    if (id!=='diagnostics') return;
    let current = true;
    window.zmConversation.diagnostic().then(value=>{if(current)setReport(value);})
      .catch(()=>{if(current)setReport({code:'unavailable'});});
    return ()=>{current=false;};
  },[id,refresh]);
  function replySummary(r) {
    if (r===undefined) return '正在读取推荐诊断…';
    if (!r) return '本次启动后还没有推荐记录。';
    const label = ({
      pending:'正在生成', ok:'已生成可用建议', length:'达到输出上限，已丢弃截断的建议',
      incomplete:'模型未正常结束', empty:'模型未返回正文', skip:'模型未找到合适的追问',
      timeout:'等待超过 3 秒，已放弃', cancelled:'本轮推荐已取消', network:'网络请求失败',
      format:'响应格式不符合要求', oversize:'响应过大', tool:'已过滤工具调用',
      sensitive:'已过滤敏感信息', action:'已过滤操作或授权请求', restricted:'不符合用户限制',
      repeat:'建议重复或过于笼统', consent:'未授权跨渠道，未发送', route:'没有可用的推荐模型，未发送',
      context:'缺少必要的对话上下文，未发送', credential:'无法读取渠道凭据，未发送',
      unavailable:'无法读取推荐诊断',
    })[r.code] ?? (/^http-\d{3}$/.test(r.code) ? '渠道请求失败 · HTTP '+r.code.slice(5) : '未生成建议');
    const info = [r.at && new Date(r.at).toLocaleTimeString('zh-CN'), r.provider, r.model,
      r.elapsedMs!=null && r.elapsedMs+' ms', r.output!=null && '输出 '+r.output+' Token'];
    return [label,info.filter(Boolean).join(' · ')].filter(Boolean).join('\n');
  }
  react.useEffect(()=>{
    if (id !== 'usage') return;
    let current = true;
    window.zmConversation?.usage().then(rows=>{if(current)setUsage(rows);}).catch(()=>{});
    return ()=>{current=false;};
  },[id,data.account]);
  const [confirm, setConfirm] = react.useState('');
  const root = react.useRef(null);
  const send = (action, value) => window.zmzaiSettings.send(action, value);
  react.useLayoutEffect(() => {
    const off = window.zmzaiSettings.subscribe((kind, value) => setData(old => ({ ...old, [kind]: value })));
    const navigate = () => {
      const intent = window.zmSettingsIntent;
      if (intent?.id !== id) return;
      window.zmSettingsIntent = null;
      if (intent.target === 'checkUpdates') send('checkUpdates');
      setConfirm(({ logout: 'logout', installUpdate: 'install', rollback: 'rollback' })[intent.target] || '');
    };
    root.current.parentElement.scrollTop = 0;
    const load = { usage: 'account', go: 'pair', alerts: 'taskAlerts', diagnostics: 'diagnostics', updates: 'load' }[id];
    if (load) send(load);
    navigate();
    window.addEventListener('zm-settings-navigate', navigate);
    return () => { off(); window.removeEventListener('zm-settings-navigate', navigate); };
  }, [id]);
  react.useLayoutEffect(() => {
    if (confirm) root.current.querySelector('.zm-settings-confirm')?.scrollIntoView({ block: 'nearest' });
  }, [confirm, data.update?.ready]);
  react.useEffect(() => {
    if (!data.go?.expiresAt) return;
    const timer = setTimeout(() => setData(old => ({ ...old, go: { error: '配对码已过期，请重新生成。' } })), Math.max(0, data.go.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [data.go?.expiresAt]);
  const account = data.account || {}, update = data.update || {}, go = data.go || {};
  const button = (label, action, extra = {}) => h('button', { type: 'button', onClick: () => send(action), ...extra }, label);
  const row = (label, detail, control) => h('div', { className: 'zm-settings-row', key: label }, h('div', null, h('strong', null, label), h('p', null, detail)), control);
  const card = (...children) => h('div', { className: 'zm-settings-card' }, ...children);
  const ask = (id, label) => h('button', { type: 'button', 'data-confirm': id, onClick: () => setConfirm(id) }, label);
  const confirmation = confirm && h('div', { className: 'zm-settings-confirm', role: 'alert' },
    h('p', null, ({ logout: '退出后将清除本机登录状态，保留项目和会话。', install: '请先保存工作并结束后台任务，确认后重启更新。', rollback: '回滚后将退出并暂停自动更新，请先保存工作。', winUpdate: '确认后下载更新并重启，请先保存工作。' })[confirm]),
    confirm === 'rollback' && h('p', null, '回滚只替换应用。RC7 及更早版本无法读取升级后的工作区。若要退回这些版本，请取消回滚，将升级前的快照还原到独立目录，再用旧版打开。'),
    h('div', { className: 'zm-settings-buttons' }, h('button', { type: 'button', onClick: () => setConfirm('') }, '取消'),
      h('button', { type: 'button', 'data-confirm': confirm, onClick: () => { send(confirm); setConfirm(''); } }, confirm === 'logout' ? '确认退出' : '确认')));
  return h('div', { ref: root, className: 'zm-settings', 'data-zmzai-settings': id },
    h('h2', null, title),
    id === 'usage' && h(react.Fragment, null,
      h('div', { className: 'zm-identity' },
        h('span', { 'aria-hidden': true }, Array.from(account.name || 'Z')[0].toUpperCase()),
        h('div', null, h('strong', null, account.name || 'ZMZAI 账号'),
          h('p', null, account.email || (account.name ? '已登录' : '正在加载账号信息…'))),
        button('刷新', 'account')),
      account.error ? h('p', { className: 'zm-settings-error', role: 'alert' }, account.error)
        : h('div', { className: 'zm-usage' },
          row('可用余额', typeof account.balance === 'string' ? h('b', { className: 'zm-balance' }, '¥' + account.balance) : '正在加载…',
            h('div', { className: 'zm-settings-buttons' }, button('用量明细', 'activity'), button('充值', 'billing', { className: 'zm-primary' }))),
          h('h3', null, '本次登录用量'),
          h('dl', { className: 'zm-usage-stats' }, ...[
            ['Relay 请求（不含推荐）', account.requests],
            ['MCP 调用', account.mcpCalls ?? 0],
            ['MCP 费用', '¥' + (account.mcpCost || '0.000000')],
          ].map(([label, value]) => h('div', { key: label },
            h('dt', null, label), h('dd', null, Number.isFinite(account.requests) ? value : '—'))))),
      usage.length>0 && h('div',{ className:'zm-reply-usage' },
        h('h3',null,'本次工作台模型用量'),
        ...usage.map(r=>h('div',{key:JSON.stringify([r.kind,r.provider,r.model])},
          h('strong',null,r.kind==='suggestion'?'推荐回复':'主对话'),
          h('span',null,r.model+' · '+(r.provider==='zmzai-relay'?'ZMZAI Relay':r.provider)),
          h('span',null,r.requests+' 次'),
          h('small',null,r.metered ? '输入 '+r.input+' / 输出 '+r.output+' Token'+(r.metered<r.requests?'（部分返回）':''):'未返回 Token'),
          r.last && h('small',null,'最近一次 '+new Date(r.last).toLocaleTimeString('zh-CN')+(r.requestId?' · '+r.requestId:'')))),
        h('p',null,'含未采纳的建议。实际费用请对照用量明细或自定义提供商账单。')),
      !!account.tools?.length && h('div', { className: 'zm-tool-prices' },
        h('h3', null, '工具单价'),
        h('dl', null, ...account.tools.map(tool => h('div', { key: tool.name },
          h('dt', null, h('code', null, tool.name)), h('dd', null, '¥' + tool.price + ' / 次'))))),
      h('div', { className: 'zm-signout' }, confirmation || row('本机登录', '退出后保留本地项目和会话。', ask('logout', '退出登录')))),
    id === 'go' && card(
      row('连接手机', '使用与电脑相同的账号，继续会话和处理授权。', button(go.busy ? '正在生成…' : '重新生成', 'pair', { disabled: !!go.busy })),
      go.error && h('p', { className: 'zm-settings-error', role: 'alert' }, go.error),
      go.image && h('div', { className: 'zm-settings-pair' }, h('img', { src: go.image, alt: 'ZMZAI Go 手机配对二维码' }), h('div', null, h('strong', null, '使用手机相机扫码'), h('p', null, '或访问 go.zmzai.cloud/pair 输入配对码'), h('code', null, `${go.code.slice(0,4)} ${go.code.slice(4)}`), h('p', null, '仅可使用一次，到期后请重新生成。'), h('button', { type: 'button', onClick: async () => {
        let notice;
        try { await navigator.clipboard.writeText(go.code); notice = '配对码已复制。'; }
        catch { notice = '复制失败，请手动输入配对码。'; }
        setData(old => ({ ...old, notice }));
      } }, '复制配对码')))),
    id === 'yunzai' && card(
      row('云崽 · 桌面伙伴','陪你一起做任务，喂星星、布置小屋，跟进待办。领养后才记录新任务的进度与成果。',button('管理云崽','yunzai')),
      row('本机数据','日常陪伴不调用模型。工作记忆和可选 AI 对话由你控制，可随时暂停、隐藏或关闭。',null)),
    id === 'alerts' && h(react.Fragment, null,
      card(...[
        ['approval', '待授权', '需要你确认操作时提醒。两秒内已处理的请求会自动跳过。'],
        ['failed', '测试失败', '本轮结束时，仍有测试未通过。'],
        ['delivered', '已交付', '有新的交付文件可查看。'],
      ].map(([kind, label, detail]) => row(label, detail, h('button', {
        type: 'button', role: 'switch', 'aria-label': label, 'aria-checked': !!data.taskAlerts?.[kind],
        disabled: !data.taskAlerts?.supported,
        onClick: () => send('taskAlerts', { kind, enabled: !data.taskAlerts[kind] }),
      })))),
      h('p', { role: 'status' }, data.taskAlerts?.supported === false ? '当前系统不支持桌面通知。'
        : '仅在 Code 窗口处于后台时提醒。请在系统设置中允许通知。通知隐藏项目名和会话内容，点按可回到原会话。'),
      h('p', null, '如需手机提醒，请在 ZMZAI Go 的「我的」中开启任务通知。')),
    id === 'diagnostics' && h(react.Fragment, null,
      card(row('最近一次推荐回复', '含自定义渠道。只在本次工作台运行期间保留，不含对话正文。',
        h('button',{type:'button',onClick:()=>setRefresh(n=>n+1)},'刷新推荐诊断')),
        h('pre',{className:'zm-settings-report zm-reply-diagnostic',role:'status'},replySummary(report))),
      card(
      row('最近一次 Relay 请求', '只显示诊断指标，不包含正文、图片或密钥。', button('刷新', 'diagnostics')),
      h('pre', { className: 'zm-settings-report' }, data.diagnostics?.report || data.diagnostics?.error || '正在加载诊断信息…'),
      h('div', { className: 'zm-settings-inline' }, button('复制诊断信息', 'copyReport', { disabled: !data.diagnostics?.report }), data.diagnostics?.history && button('复制图片恢复说明', 'copyHistory')))),
    id === 'updates' && card(
      row('当前版本', update.current || '正在加载…', button('检查更新', 'checkUpdates')),
      row('更新状态', update.message || '尚未检查更新。', update.available && update.windows ? ask('winUpdate', '下载并重启') : update.ready ? ask('install', '重启并更新') : null),
      (confirm === 'install' && update.ready || confirm === 'winUpdate' && update.available) && confirmation,
      update.notes && h('pre', { className: 'zm-settings-report' }, update.notes),
      update.windows === false && row('自动更新', update.auto ? '已开启' : '已关闭', h('button', { type: 'button', role: 'switch', 'aria-label': '自动更新', 'aria-checked': !!update.auto, onClick: () => send('autoUpdate', !update.auto) })),
      update.windows === false && row('回滚上一版本', '回滚前请结束正在运行的任务。', ask('rollback', '回滚')),
      confirm === 'rollback' && update.windows === false && confirmation),
    id === 'support' && card(
      row('使用指南', '了解工作台与常用功能。', button('查看指南', 'guide')),
      row('问题反馈', '在 GitHub 反馈问题或建议。', button('前往 GitHub', 'feedback'))),
    data.notice && h('p', { className: 'zm-settings-notice', role: 'status' }, data.notice));
}

module.exports = { zmSections, zmIcon, zmMenu, zmNavigate, useZMSettingsNav, registerZMSettings, ZMZAISettings };
