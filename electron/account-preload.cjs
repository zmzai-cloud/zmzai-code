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
  contextBridge.exposeInMainWorld('zmzaiArtifactShare', {
    create: (name, bytes) => ipcRenderer.invoke('code:share-artifact', name, bytes),
  });
  contextBridge.exposeInMainWorld('zmzaiTaskAlerts', {
    report: (kind, id) => ipcRenderer.send('code:task-alert', kind, id),
    onOpen: fn => {
      const listener = (_event, id) => fn(id);
      ipcRenderer.on('code:open-task', listener);
      return () => ipcRenderer.removeListener('code:open-task', listener);
    },
  });
  const actions = new Set(['load','account','activity','billing','diagnostics','copyReport','copyHistory','pair','checkUpdates','autoUpdate','install','rollback','logout','winUpdate','guide','feedback','taskAlerts']);
  contextBridge.exposeInMainWorld('zmzaiSettings', {
    send: (action, value) => { if (actions.has(action)) ipcRenderer.send('code:settings', action, value); },
    subscribe: fn => { const listener = (_event, kind, value) => fn(kind, value); ipcRenderer.on('code:settings-data', listener); return () => ipcRenderer.removeListener('code:settings-data', listener); },
  });
}
