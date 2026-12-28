// Embedded into DSH's settings module by rebrand-client.
function ZMConversationSettings() {
  const h = react.createElement, store = window.zmConversation;
  const prefs = react.useSyncExternalStore(store.subscribe, store.read);
  const [saving, setSaving] = react.useState(false);
  const [error, setError] = react.useState('');
  react.useEffect(() => { store.request().catch(()=>setError('模型列表读取失败，请重新打开设置。')); }, [store]);
  const key = m => JSON.stringify([m?.provider,m?.model]);
  const models = prefs.models ?? [];
  const selected = prefs.replyModel ? key(prefs.replyModel) : 'auto';
  const choice = models.find(m=>key(m)===selected);
  const missing = !!prefs.replyModel && !choice;
  const allowed = prefs.replyModel?.crossProvider===true;
  const target = choice && (choice.label===choice.provider ? choice.label : choice.label+' ('+choice.provider+')');
  async function update(patch) {
    setSaving(true);
    try { await store.request(patch); setError(''); }
    catch { setError('对话偏好保存失败，请重试。'); }
    finally { setSaving(false); }
  }
  function toggle(key, title, text) {
    return h('label', { className: 'zm-pref-row' },
      h('span', null, title, h('small', null, text)),
      h('input', { type: 'checkbox', role: 'switch', 'aria-label': title, checked: prefs[key], disabled: saving,
        onChange: e => update({ [key]: e.target.checked }) }));
  }
  function sample(style, label) {
    const board = style === 'board';
    return h('button', { type: 'button', disabled: saving, key: style,
      'aria-pressed': prefs.style === style, onClick: () => update({ style }) },
      h('svg', { viewBox: '0 0 156 52', 'aria-hidden': true },
        h('path', { d: board ? 'M13 12Q32 10 53 13L52 40L12 39ZM103 13L142 11L144 40L102 39Z'
          : 'M18 12h29q6 0 6 6v16q0 6-6 6H18q-6 0-6-6V18q0-6 6-6ZM109 12h29q6 0 6 6v16q0 6-6 6h-29q-6 0-6-6V18q0-6 6-6Z' }),
        h('path', { d: board ? 'M58 26Q75 23 97 26m-8-6 8 6-9 6' : 'M59 26h38m-7-6 7 6-7 6', fill: 'none', stroke: 'currentColor' })), label);
  }
  return h('div', { className: 'zm-conversation-settings' },
    h('h2', null, '对话'),
    prefs.ready ? h(react.Fragment, null,
      toggle('guide', '优先使用视觉化表达', '解释流程、架构和状态时优先使用图表。从下一轮回答生效。'),
      toggle('render', '自动展示 Mermaid 图表', '关闭后显示原始代码，仍可复制。'),
      h('h3', null, '图表风格'),
      h('div', { className: 'zm-style-options' }, sample('default', '默认'), sample('board', '手绘白板')),
      toggle('suggest', '推荐下一条回复', '回答结束后在空输入框中显示一句建议。按 Tab 或点击采纳，编辑后手动发送。'),
      h('div',{className:'zm-suggestion-picker'},
        h('label',{htmlFor:'zm-reply-model'},'推荐回复模型'),
        h('select',{id:'zm-reply-model',value:selected,disabled:saving,
          onChange:e=>{
            if (e.target.value==='auto') return update({replyModel:null});
            const choice=models.find(m=>key(m)===e.target.value);
            if (choice) update({replyModel:{provider:choice.provider,model:choice.model}});
          }},
          h('option',{value:'auto'},'自动 · 当前渠道优先使用 glm-5.3-flash'),
          missing && h('option',{value:selected,disabled:true},prefs.replyModel?.model+' · '+prefs.replyModel?.provider+'（不可用）'),
          ...models.map(m=>h('option',{key:key(m),value:key(m)},m.model+' · '+m.label))),
        prefs.unavailable && h('small',{role:'status'},'当前推荐模型不可用，请重新选择或在模型设置中刷新列表。'),
        !prefs.replyModel && h('small',null,'当前渠道没有 glm-5.3-flash 时，使用本轮回答的模型。'),
        choice && h('div',{className:'zm-reply-consent'},
          h('small',{id:'zm-reply-destination'},allowed
            ? '已允许将其他渠道会话的最近两轮必要文本和相关限制发送给 '+target+'。'
            : '当前仅限同渠道。确认后，本账号其他渠道的会话也会将最近两轮必要文本和相关限制发送给 '+target+'。'),
          h('button',{type:'button',disabled:saving,'aria-describedby':'zm-reply-destination',
            onClick:()=>update({replyModel:{provider:choice.provider,model:choice.model,...(!allowed && {crossProvider:true})}})},
            allowed?'撤销跨渠道授权':'确认允许跨渠道')),
        h('small',null,'推荐只使用最近两轮必要文本和相关限制，不附带文件或工具日志。'),
        h('small',null,'每轮最多额外调用一次，未采纳也可能计费。'),
        h('small',null,'每个会话的最新建议保存在本机。切回或重启后直接恢复，不重复调用。关闭推荐会清除当前账号的建议。')))
      : prefs.failed ? h('button', { onClick: () => update() }, '重新读取对话偏好') : '正在读取…',
    error && h('p', { role: 'alert' }, error));
}
module.exports = { ZMConversationSettings };
