// Embedded into DSH's settings module by rebrand-client.
function ZMConversationSettings() {
  const h = react.createElement, store = window.zmConversation;
  const prefs = react.useSyncExternalStore(store.subscribe, store.read);
  const [saving, setSaving] = react.useState(false);
  const [error, setError] = react.useState('');
  react.useEffect(() => { store.request().catch(()=>setError('模型列表读取失败，请重新打开设置。')); }, [store]);
  const key = m => JSON.stringify([m?.provider,m?.model]);
  const models = prefs.models ?? [];
  const selected = key(prefs.replyModel);
  const missing = !models.some(m=>key(m)===selected);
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
        h('select',{id:'zm-reply-model',value:selected,disabled:saving || !models.length,
          onChange:e=>{
            const choice=models.find(m=>key(m)===e.target.value);
            if (choice) update({replyModel:{provider:choice.provider,model:choice.model}});
          }},
          missing && h('option',{value:selected,disabled:true},prefs.replyModel?.model+' · '+prefs.replyModel?.provider+'（不可用）'),
          ...models.map(m=>h('option',{key:key(m),value:key(m)},m.model+' · '+m.label))),
        prefs.unavailable && h('small',{role:'status'},'当前推荐模型不可用，请重新选择或在模型设置中刷新列表。'),
        h('small',null,'仅在主模型与推荐模型的提供商相同时生效。只发送最近两轮文本和相关限制，不附带文件或工具日志。'),
        h('small',null,'每轮最多额外调用一次，未采纳也可能计费。关闭上方开关可停止调用。')))
      : prefs.failed ? h('button', { onClick: () => update() }, '重新读取对话偏好') : '正在读取…',
    error && h('p', { role: 'alert' }, error));
}
module.exports = { ZMConversationSettings };
