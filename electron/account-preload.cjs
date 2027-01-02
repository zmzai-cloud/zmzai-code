const { contextBridge, ipcRenderer } = require('electron');
if (process.isMainFrame && location.hostname === '127.0.0.1') {
  let currentName = 'ZMZAI 账号';
  const decorate = () => {
    const trigger = document.querySelector('button[aria-label="工作台菜单"]');
    if (!trigger) return;
    trigger.dataset.accountName = currentName;
    trigger.dataset.initial = Array.from(currentName)[0].toUpperCase();
    trigger.title = currentName + ' · 工作台菜单';
  };
  ipcRenderer.on('code:profile', (_event, name) => {
    if (name) currentName = name;
    decorate();
  });
  ipcRenderer.on('code:open-settings', (_event, target) => window.dispatchEvent(new CustomEvent('zmzai-open-settings', { detail: target })));
  window.addEventListener('DOMContentLoaded', () => {
    if (document.querySelector('#login')) return;
    decorate();
    new MutationObserver(records => {
      if (records.some(r => Array.from(r.addedNodes).some(n => n.nodeType===1 &&
          (n.matches('button[aria-label="工作台菜单"]') || n.querySelector('button[aria-label="工作台菜单"]'))))) decorate();
    }).observe(document.body,{childList:true,subtree:true});
  });
  contextBridge.exposeInMainWorld('zmzaiAccount', {
    show: () => ipcRenderer.send('code:account', 'show'),
    logout: () => ipcRenderer.send('code:account', 'logout'),
  });
  // The workbench can only offer a preview. Adoption remains a separate
  // settings-window action. Never expose the companion store to chat HTML.
  contextBridge.exposeInMainWorld('zmzaiPetStudio', {
    preview: (name,bytes) => ipcRenderer.invoke('code:pet-preview',name,bytes),
  });
  ipcRenderer.on('code:compose-pet', async (_event,id,text) => {
    const edit=[...document.querySelectorAll('[data-composer-input][contenteditable=true]')]
      .find(el=>el.getClientRects().length);
    let ok=false;
    try {
      if (!edit || edit.hasAttribute('data-composer-composing') || edit.textContent.trim()) return;
      const data=new DataTransfer();
      data.setData('text/plain',text);
      edit.focus();
      edit.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,cancelable:true,bubbles:true}));
      await new Promise(resolve=>setTimeout(resolve,80));
      ok=edit.textContent.trim()===text.trim();
    } finally { ipcRenderer.send('code:draft-result',id,ok); }
  });
  contextBridge.exposeInMainWorld('zmzaiArtifactShare', {
    create: (name, bytes) => ipcRenderer.invoke('code:share-artifact', name, bytes),
  });
  let epoch='', subscriber;
  ipcRenderer.on('code:observe',(_event,value)=>{
    epoch=value;
    subscriber?.(!!epoch);
  });
  contextBridge.exposeInMainWorld('zmzaiTaskAlerts', {
    onObserve(fn) {
      subscriber=fn;
      if (epoch) fn(true);
      return ()=>{if (subscriber===fn) subscriber=undefined;};
    },
    catalog: value=>{if(epoch) ipcRenderer.send('code:catalog',epoch,value);},
    report: (kind, id) => ipcRenderer.send('code:task-alert', kind, id),
    onOpen: fn => {
      const listener = (_event, id, expected) => fn(id,expected);
      ipcRenderer.on('code:open-task', listener);
      return () => ipcRenderer.removeListener('code:open-task', listener);
    },
  });
  const actions = new Set(['yunzai','load','account','activity','billing','diagnostics','copyReport','copyHistory','pair','checkUpdates','autoUpdate','install','rollback','logout','winUpdate','guide','feedback','taskAlerts']);
  contextBridge.exposeInMainWorld('zmzaiSettings', {
    send: (action, value) => { if (actions.has(action)) ipcRenderer.send('code:settings', action, value); },
    subscribe: fn => { const listener = (_event, kind, value) => fn(kind, value); ipcRenderer.on('code:settings-data', listener); return () => ipcRenderer.removeListener('code:settings-data', listener); },
  });

  // A non-modal local invitation. Do not cover the composer or capture focus.
  ipcRenderer.on('code:invite',(_e,show)=>{
    const existing=document.getElementById('zm-yunzai-invite');
    if (!show) return existing?.remove();
    if (existing || !document.body) return;
    const host=document.createElement('aside');
    host.id='zm-yunzai-invite';
    host.setAttribute('aria-label','云崽领养邀请');
    document.body.append(host);
    const root=host.attachShadow({mode:'open'});
    root.innerHTML=`<style>
    :host{color-scheme:light dark;position:fixed;top:52px;right:24px;z-index:1000;width:min(314px,90vw);font:13px/1.6 system-ui;color:light-dark(#25283a,#f4f4fc)}
    section{position:relative;background:light-dark(#fff,#272730);border:1px solid #8994bf40;border-radius:18px;padding:16px 18px;box-shadow:0 9px 38px #28325e22}
    b{font-size:15px}svg{vertical-align:middle;margin-right:8px}
    p{margin:9px 0 13px;color:light-dark(#666a7a,#c6c7d8)}footer{display:flex;gap:6px;justify-content:flex-end}
    button{appearance:none;border:0;border-radius:10px;padding:7px 13px;font:inherit;cursor:pointer;background:transparent;color:inherit}
    button:hover{background:#8882}button:last-child{background:#545cbd;color:white}
    </style><section><b><svg viewBox="0 0 54 40" width="48" height="36" aria-hidden="true">
    <path d="M11 14 12 3 23 10Q26 9 30 10L40 3 41 15C56 21 47 37 37 35H15C1 38 0 20 11 14Z" fill="#fffdf5" stroke="#253564" stroke-width="2.5" stroke-linejoin="round"/>
    <g fill="#253564"><ellipse cx="19" cy="20" rx="2" ry="3"/><ellipse cx="33" cy="20" rx="2" ry="3"/></g>
    <path d="M23 24q3 4 6 0" stroke="#253564" stroke-width="2" fill="none"/><path fill="#ffcf62" d="m47 2 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z"/></svg>要领养一只云崽吗？</b>
    <p>让桌面上的小伙伴陪你工作。领养后才在本机记录新任务进度和成果，不额外调用模型。可在「设置 → 云崽」中关闭。</p>
    <footer><button>以后再说</button><button>去领养</button></footer></section>`;
    for (const [i,button] of root.querySelectorAll('button').entries()) button.onclick=()=>{
      host.remove();
      ipcRenderer.send('code:settings',i?'yunzai':'yunzai-skip');
    };
    root.addEventListener('keydown',e=>{if(e.key==='Escape')root.querySelector('button').click();});
  });
  ipcRenderer.on('code:insert-draft',async (_event,token,requestId,sessionId,text,prepend)=>{
    // Native paste keeps the Lexical selection, attachments, undo and IME intact.
    let ok=false;
    for(let i=0;token && token===epoch && i<45;i++) {
      const edit=document.querySelector('[data-composer-session="'+CSS.escape(sessionId)+'"] [data-composer-input][contenteditable=true]');
      if (edit?.isContentEditable && edit.getClientRects().length && !edit.hasAttribute('data-composer-composing')) {
        const before=edit.textContent;
        const data=new DataTransfer();
        data.setData('text/plain',before?(prepend?text+'\n':'\n'+text):text);
        edit.focus();
        const range=document.createRange();
        range.selectNodeContents(edit);
        range.collapse(prepend);
        const selection=getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        edit.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,cancelable:true,bubbles:true}));
        await new Promise(resolve=>setTimeout(resolve,80));
        ok=edit.textContent.includes(text.split('\n')[0]) && (!before || edit.textContent.includes(before));
        break;
      }
      await new Promise(resolve=>setTimeout(resolve,60));
    }
    ipcRenderer.send('code:draft-result',requestId,ok);
  });
}
