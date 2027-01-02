import { app, session, BrowserWindow, Menu, dialog, shell, Notification, ipcMain, clipboard } from 'electron';
import { serveProxyResolution } from './windows-proxy.mjs';
import { requestReport, historyNote } from './request-report.mjs';
import { spawn } from 'node:child_process';
import { dirname, join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDesktopPolicy } from './desktop-policy.mjs';
import { buildZMZAITheme } from './zmzai-theme.mjs';
import { createShutdown } from './desktop-lifecycle.mjs';
import updater from './electron/updater.cjs';
import { pairingImage } from './electron/go-pairing.mjs';
import { installCompanion } from './electron/yunzai/desktop.mjs';
import { createTaskAlerts } from './electron/task-alerts.mjs';
import { requestArtifactShare, validateArtifact } from './artifact-share.mjs';
import { seedLiveshareRelay } from './liveshare-seed.mjs';

const windows = process.platform === 'win32';
const root = dirname(fileURLToPath(import.meta.url));

// UI previews can run alongside the stable application. Set paths before
// taking the instance lock, seeding a workspace or spawning the backend.
const uiPreview = app.isPackaged && /-ui\.\d+$/.test(app.getVersion());
app.setName(uiPreview ? 'ZMZAI Code Preview' : 'ZMZAI Code');
let windowIcon;
if (windows) {
  app.setAppUserModelId(uiPreview ? 'cloud.zmzai.code.preview' : 'cloud.zmzai.code');
  // Keep the packaged native icon outside app.asar. Development has no generated ICO.
  windowIcon = app.isPackaged ? join(process.resourcesPath, 'icon.ico') : join(root, 'assets', 'icon-mac.png');
}
if (uiPreview) {
  const profile = join(app.getPath('appData'), 'zmzai-code-ui-preview');
  process.env.ZMZAI_DESKTOP_HOME ||= join(profile, 'desktop');
  process.env.ZMZAI_DSH_HOME ||= join(profile, 'sessions');
  process.env.ZMZAI_WORKSPACE ||= join(app.getPath('home'), 'ZMZAI Code Preview', 'default-workspace');
  process.env.ZMZAI_SESSION_EPHEMERAL = '1';
}
const policy = createDesktopPolicy();
let sessionExpired = true;
let companion, window, loginWindow, backend, quitting = false, loggingOut = false, logoutResult, dshOrigin;
const alternateHome = process.env.ZMZAI_DESKTOP_HOME;
if (alternateHome && !isAbsolute(alternateHome)) throw Error('桌面数据目录必须是绝对路径');
app.setPath('userData', alternateHome || join(app.getPath('appData'), 'zmzai-code-desktop'));

const inWorkbench = () => !sessionExpired && !quitting && !loggingOut && !loginWindow && dshOrigin && window && !window.isDestroyed()
  && new URL(window.webContents.getURL()).origin === dshOrigin;
const taskAlerts = createTaskAlerts({
  file: join(app.getPath('userData'), 'task-alerts.json'), Notification,
  background: () => inWorkbench() && !window.isFocused(),
  open(id) {
    if (!inWorkbench()) return;
    restoreWindow();
    window.webContents.send('code:open-task', id);
  },
});

async function stopBackend() {
  const child = backend;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    let finished = false;
    const done = () => { if (finished) return; finished = true; clearTimeout(timer); child.removeListener('exit', done); resolve(); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); done(); }, 8000);
    child.once('exit', done);
    if (process.platform === 'win32' && child.connected) child.send({ type: 'shutdown' });
    else if (!child.kill('SIGTERM')) done();
  });
}
const shutdown = createShutdown({ stopBackend, updater, exit: () => app.exit(0),
  onError: () => dialog.showErrorBox('退出收尾失败', '更新或回滚未能完成。请重新启动后检查当前版本。'),
});

let activeStreams = 0, profile;
let settingsAccount = 0, settingsDiagnostics = 0, settingsPairing = false, lastSettingsReport = '', lastSettingsHistory = '';
function settingsData(kind, value) {
  if (window && !window.isDestroyed() && dshOrigin && new URL(window.webContents.getURL()).origin === dshOrigin) window.webContents.send('code:settings-data', kind, value);
}
function openWorkbenchSettings(target = 'general') {
  if (!window || window.isDestroyed() || !dshOrigin) return;
  restoreWindow();
  window.webContents.send('code:open-settings', target);
}
function settingsUpdate(state = updater.getState()) {
  const messages = { idle:'尚未检查更新。', checking:'正在检查更新…', available:`发现新版本 ${state.version || ''}`, downloading:`正在下载 ${Math.floor(state.percent || 0)}%`, preparing:'正在准备更新…', ready:`${state.version || '新版本'} 已准备好`, current:'当前已是最新版本。', paused:'更新已暂停。', unavailable:'当前运行环境不支持更新。' };
  settingsData('update', { current: app.getVersion(), windows, auto: !windows && updater.autoUpdateEnabled(), available: state.status === 'available', ready: state.status === 'ready', message: state.error || messages[state.status] || state.status, notes: notesText(state) });
}
function notesText(state) {
  return state.releaseNotes?.sections.map(section =>
    [section.title, ...section.items.map(item => '• ' + item)].join('\n')).join('\n\n') || '';
}

async function canRestart() {
  if (!window || window.isDestroyed() || quitting || loggingOut || activeStreams) return false;
  if (!dshOrigin) return true;
  try {
    const busy = await window.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-chat-running], [aria-label="停止生成"], [data-chat-call-id] [data-state="running"]'))`);
    return !busy && !activeStreams;
  } catch { return false; }
}

function updateStatus(state) {
  if (!window || window.isDestroyed() || quitting) return;
  settingsUpdate(state);
  const downloading = state.status === 'downloading';
  if (windows) {
    const item = Menu.getApplicationMenu()?.getMenuItemById('check-updates');
    const preparing = state.status === 'preparing';
    window.setProgressBar(preparing ? 2 : downloading ? state.percent / 100 : -1);
    if (item) {
      item.enabled = !downloading && !preparing && state.status !== 'checking';
      item.label = downloading ? `正在下载更新 ${state.percent}%` : preparing ? '正在准备更新…'
        : state.status === 'checking' ? '正在检查更新…'
        : ['available', 'ready'].includes(state.status) ? `更新至 ${state.version}…` : '检查更新';
    }
    return;
  }
  window.setProgressBar(downloading ? state.percent / 100 : -1);
  const menu = Menu.getApplicationMenu();
  const check = menu?.getMenuItemById('check-updates');
  if (check) check.label = downloading ? `下载更新 ${state.percent}%` : '检查更新';
  const install = menu?.getMenuItemById('install-update');
  if (install) install.label = state.status === 'ready' ? `重启并更新至 ${state.version}` : '重启并更新';
  if (state.status === 'ready' && Notification.isSupported()) {
    const notice = new Notification({ title: `ZMZAI Code ${state.version} 已下载`,
      body: '完成当前任务后，可在应用菜单选择「重启并更新」。', silent: true });
    notice.on('click', () => { if (window && !quitting) openWorkbenchSettings('updates'); });
    notice.show();
  }
}

function reauthenticate(url) {
  if (!window || window.isDestroyed() || !policy.add(url)) return;
  if (loginWindow && !loginWindow.isDestroyed()) { loginWindow.focus(); return; }
  const login = loginWindow = new BrowserWindow({ parent: window, modal: true, width: 460, height: 600, icon: windowIcon,
    title: '登录已过期，请重新登录', webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } });
  login.webContents.setWindowOpenHandler(({ url }) => {
    if (url === 'https://auth.zmzai.cloud/register') void shell.openExternal(url);
    return { action: 'deny' };
  });
  login.webContents.on('will-navigate', (event, value) => {
    if (!policy.allows(value) || new URL(value).origin !== new URL(url).origin) event.preventDefault();
  });
  login.on('closed', () => { if (loginWindow === login) loginWindow = null; });
  void login.loadURL(url);
}

function startBackend() {
  sessionExpired=true;
  companion?.reset();
  taskAlerts.reset();
  activeStreams = 0; profile = null;
  settingsAccount = 0; settingsDiagnostics = 0; settingsPairing = false; lastSettingsReport = ''; lastSettingsHistory = '';
  policy.reset();
  dshOrigin = undefined;
  backend = spawn(process.execPath, [join(root, 'muzhi-start.mjs')], {
    cwd: app.getPath('home'),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ZMZAI_DESKTOP_PROXY_IPC: windows ? '1' : '0' },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    serialization: 'advanced',
  });
  if (windows) serveProxyResolution(backend, origin => session.defaultSession.resolveProxy(origin));
  let stderr = '';
  backend.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-2048); });
  backend.on('message', message => {
    if (message?.type==='yunzai:live' || message?.type==='yunzai:answer') {
      companion.packet(message);
    } else if (message?.type === 'profile') {
      companion.login(message.owner,message.petModels);
      profile = message.profile;
      if (profile && dshOrigin && window && new URL(window.webContents.getURL()).origin === dshOrigin) {
        window.webContents.send('code:profile',profile.name);
      }
    } else if (message?.type === 'auth-browser') {
      const target = new URL(message.url);
      if (target.origin === 'https://auth.zmzai.cloud' && target.pathname === '/desktop') {
        void shell.openExternal(target.href).catch(() => dialog.showErrorBox('无法打开浏览器', '请改用邮箱登录。'));
      }
    } else if (message?.type === 'diagnostics') {
      if (settingsDiagnostics > 0) { settingsDiagnostics--; lastSettingsReport = requestReport(app.getVersion(), message.data); lastSettingsHistory = historyNote(message.history); settingsData('diagnostics', { report: lastSettingsReport, history: lastSettingsHistory }); }
    }
    else if (message?.type === 'large-request' && Notification.isSupported() && dshOrigin) {
      new Notification({ title: '本次请求较大或图片较多', body: '可从会话菜单选择「轻量续接」。在「请求诊断」中查看体积与旧图恢复说明。' }).show();
    } else if (message?.type === 'activity') activeStreams = message.count;
    else if ((message?.type === 'login-ready' || message?.type === 'dsh-ready') && typeof message.url === 'string' && policy.add(message.url)) {
      if (message.type === 'dsh-ready') {
        sessionExpired=false;
        loginWindow?.close();
        dshOrigin = new URL(message.url).origin;
        if (window.isVisible() || window.isMinimized()) restoreWindow();
      }
      for (const id of ['account','logout','zmzai-go','request-diagnostics']) Menu.getApplicationMenu().getMenuItemById(id).enabled = !!dshOrigin;
      if (window && !window.isDestroyed()) {
        void window.loadURL(message.url).catch(error => {
          if (quitting || !window || window.isDestroyed() || error.code === 'ERR_ABORTED') return;
          dialog.showErrorBox('页面加载失败', '无法打开本地页面，请重新启动应用。');
          app.quit();
        });
      }
    } else if (message?.type === 'account') {
      if (settingsAccount > 0) {
        settingsAccount--;
        settingsData('account', {
          name: profile?.name, email: profile?.email, error: message.error,
          balance: Number.isFinite(message.availableMicros) ? (message.availableMicros * 8 / 1e6).toFixed(2) : undefined,
          requests: message.requests, mcpCalls: message.mcpCalls,
          mcpCost: Number.isFinite(message.mcpMicros) ? (message.mcpMicros / 125000).toFixed(6) : undefined,
          tools: Array.isArray(message.tools) ? message.tools.map(t => ({ name: t.name, price: (t.priceMicros / 125000).toFixed(6) })) : [],
        });
      }
    }
    else if (message?.type === 'go-pairing') {
      if (settingsPairing) {
        settingsPairing = false;
        if (message.error) settingsData('go', { error: message.error });
        else void pairingImage(message).then(data => settingsData('go', data)).catch(() => settingsData('go', { error: '二维码生成失败，请稍后重试。' }));
      }
    }
    else if (message?.type === 'session-expired' && !loggingOut) {
      sessionExpired=true;
      taskAlerts.reset();
      companion.suspend();
      settingsAccount = 0;
      settingsData('account', { error: '登录已过期，请重新登录。' });
      reauthenticate(message.url);
    }
    else if (message?.type === 'session-restored') {
      sessionExpired=false;
      if (loginWindow && !loginWindow.isDestroyed()) {
        loginWindow.once('closed',()=>companion.ready());
        loginWindow.close();
      } else companion.ready();
      if (window && !window.isDestroyed()) void dialog.showMessageBox(window, { message: '登录已恢复', detail: '原工作台已保留，可在当前会话中重试未完成的任务。' });
    } else if (message?.type === 'logout-result') logoutResult = message.ok === true;
  });
  backend.on('error', () => { if (!quitting) dialog.showErrorBox('启动失败', '无法启动本地服务，请重试。'); });
  backend.on('exit', code => {
    backend = null;
    if (quitting) return;
    if (loggingOut) {
      loggingOut = false;
      if (!logoutResult) dialog.showErrorBox('退出未完全确认', '本机会话可能已清除，但未能确认远端退出。请检查网络后重试。');
      logoutResult = undefined;
      startBackend();
      return;
    }
    dialog.showErrorBox('本地服务已停止', `请关闭应用后重试。（退出代码 ${code ?? '未知'}）`);
    app.quit();
  });
}

let confirming = false;
function restoreWindow() {
  if (!window || window.isDestroyed() || quitting) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

async function logout() {
  if (!backend?.connected || loggingOut || !dshOrigin || confirming || quitting) return;
  confirming = true;
  try {
    if (!await canRestart() || !backend?.connected) {
      settingsData('notice', '请先结束正在进行的任务，再退出登录。');
      return;
    }
  } finally { confirming = false; }
  loginWindow?.close();
  loggingOut = true; logoutResult = undefined;
  taskAlerts.reset();
  companion.reset();
  backend.send({ type: 'logout' });
}

function createWindow() {
  window = new BrowserWindow({ width: 1320, height: 880, minWidth: 820, minHeight: 600, show: false, icon: windowIcon,
    title: 'ZMZAI Code', webPreferences: { preload: join(root,'electron/account-preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true } });
  companion = installCompanion({
    dir: join(app.getPath('userData'),'yunzai'), windowIcon,
    workbench:()=>inWorkbench()?window:null, restoreWindow,
    send:message=>{if(backend?.connected) backend.send(message,()=>{});},
    systemAlert:kind=>!!(inWorkbench() && !window.isFocused() && Notification.isSupported() && taskAlerts.settings()[kind]===true),
  });
  window.on('enter-full-screen',()=>companion.focus(true));
  window.on('leave-full-screen',()=>companion.focus(false));
  // 首次导航由 login-ready 或 dsh-ready 触发，等待正式页面绘制后再显示。
  window.once('ready-to-show', () => window?.show());
  window.webContents.on('will-navigate', (event, url) => { if (!policy.allows(url)) event.preventDefault(); });
  window.webContents.on('did-start-navigation', (_event, _url, sameDocument, mainFrame) => {
    if (mainFrame && !sameDocument) {
      taskAlerts.reset();
      if (!dshOrigin || !URL.canParse(_url) || new URL(_url).origin!==dshOrigin) companion.suspend();
    }
  });
  window.webContents.on('dom-ready', () => {
    if (!dshOrigin || new URL(window.webContents.getURL()).origin !== dshOrigin) return;
    if (profile) window.webContents.send('code:profile',profile.name);
    companion.ready();
    void window.webContents.insertCSS(buildZMZAITheme(), {cssOrigin:'user'}).catch(()=>{});
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (policy.external(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.on('close', event => {
    if (quitting) return;
    event.preventDefault();
    if (process.platform === 'darwin') {
      if (window.isFullScreen()) {
        window.once('leave-full-screen',()=>window?.hide());
        window.setFullScreen(false);
      } else window.hide();
    }
    else window.minimize();
  });
  ipcMain.on('code:task-alert', (event, kind, id) => {
    if (!inWorkbench() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame
      || new URL(event.senderFrame.url).origin !== dshOrigin) return;
    taskAlerts.report(kind, id);
  });
  ipcMain.on('code:account',(event,action)=>{
    if (!window || !dshOrigin || event.sender!==window.webContents ||
        event.senderFrame!==window.webContents.mainFrame || new URL(event.senderFrame.url).origin!==dshOrigin) return;
    if (action === 'show' || action === 'logout') openWorkbenchSettings(action === 'show' ? 'usage' : 'logout');
  });
  let sharingArtifact = false;
  ipcMain.handle('code:share-artifact', async (event, name, bytes) => {
    const trusted = () => window && !window.isDestroyed() && dshOrigin &&
      event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame &&
      new URL(event.senderFrame.url).origin === dshOrigin;
    const child = backend;
    if (!trusted() || !child?.connected) return { error: '工作台已断开，请重新打开。' };
    if (sharingArtifact) return { error: '正在创建另一条分享链接。' };
    sharingArtifact = true;
    try {
      validateArtifact(name, bytes);
      const { response } = await dialog.showMessageBox(window, {
        type: 'question',
        message: '分享这个产物？',
        detail: `${name}\n将上传一份快照。持有链接并登录 ZMZAI 的人可以查看，链接 7 天后失效。`,
        buttons: ['取消', '创建并复制链接'],
        defaultId: 1,
        cancelId: 0,
      });
      if (response !== 1) return { cancelled: true };
      if (!trusted() || backend !== child || !child.connected || loggingOut) return { error: '工作台已断开，请重试。' };
      const url = await requestArtifactShare(child, name, bytes);
      if (!trusted() || backend !== child || loggingOut) return { error: '工作台已切换。' };
      clipboard.writeText(url);
      return { url };
    } catch (error) {
      return { error: error.message };
    } finally {
      sharingArtifact = false;
    }
  });
  ipcMain.on('code:settings', async (event, action, value) => {
    if (!window || !dshOrigin || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || new URL(event.senderFrame.url).origin !== dshOrigin) return;
    try {
      if (action === 'yunzai' && inWorkbench()) companion.open('settings');
      else if (action === 'load') settingsUpdate();
      else if (action === 'taskAlerts') {
        if (value) taskAlerts.set(value.kind, value.enabled);
        settingsData('taskAlerts', taskAlerts.settings());
      }
      else if (action === 'account' || action === 'diagnostics') {
        if (!backend?.connected) return settingsData(action, { error: '本地服务暂不可用。' });
        if (action === 'account') settingsAccount++;
        else settingsDiagnostics++;
        backend.send({ type: action });
      } else if (action === 'pair' && !settingsPairing) {
        if (!backend?.connected) return settingsData('go', { error: '本地服务暂不可用，请稍后重试。' });
        settingsPairing = true;
        settingsData('go', { busy: true });
        backend.send({ type: 'go-pairing' });
      } else if (action === 'activity' || action === 'billing') {
        await shell.openExternal('https://relay.zmzai.cloud/dashboard/' + action);
      } else if (action === 'guide' || action === 'feedback') {
        await shell.openExternal('https://github.com/zmzai-cloud/zmzai-code' + (action === 'guide' ? '#readme' : '/issues'));
      } else if (action === 'copyReport' && lastSettingsReport) {
        clipboard.writeText(lastSettingsReport);
        settingsData('notice', '诊断信息已复制。');
      } else if (action === 'copyHistory' && lastSettingsHistory) {
        clipboard.writeText(lastSettingsHistory);
        settingsData('notice', '图片恢复说明已复制。');
      } else if (action === 'checkUpdates') {
        await updater.check({ manual: true });
        settingsUpdate();
      } else if (action === 'autoUpdate' && !windows && typeof value === 'boolean') {
        if (!updater.setAutoUpdateEnabled(value)) settingsData('notice', '自动更新设置未保存。');
        else if (value && !alternateHome) void updater.check({ manual: true });
        settingsUpdate();
      } else if (action === 'logout') await logout();
      else if (action === 'install') {
        if (updater.getState().status !== 'ready' || !await updater.install(canRestart))
          settingsData('notice', updater.getState().error || '更新未安装，请先结束正在运行的任务。');
      } else if (action === 'rollback' && !windows) {
        if (!await canRestart() || !updater.canRollback() || !updater.rollback())
          settingsData('notice', '无法回滚，请检查是否有任务运行或可用的上一版本。');
      } else if (action === 'winUpdate' && windows) {
        const current = updater.getState();
        if (current.status !== 'available' || !await canRestart()) return settingsData('notice', '请先结束正在运行的任务并重新检查更新。');
        const result = await updater.download(current.version);
        if (result.status !== 'ready' || result.version !== current.version || !await updater.install(canRestart))
          settingsData('notice', updater.getState().error || '更新未安装。');
      }
    } catch { settingsData('notice', '操作未能完成，请稍后重试。'); }
  });
  window.on('closed', () => { window = null; });
  updater.setDataDir(app.getPath('userData'));
  const template = [
    { label: 'ZMZAI Code', submenu: [
      { label: '关于 ZMZAI Code', click: () => openWorkbenchSettings('updates') },
      { id: 'account', enabled: false, label: '账户与用量', click: () => openWorkbenchSettings('usage') },
      { id:'yunzai',label:'云崽',submenu:[
        {label:'云崽设置与领养',click:()=>companion.open('settings')},
        {label:'打开助理面板',click:()=>companion.open('panel','tasks')},
        {label:'打开浮窗',click:()=>companion.open('quick')},
        {label:'打开小屋',click:()=>companion.open('home')},
      ]},
      { id: 'request-diagnostics', enabled: false, label: '请求诊断', click: () => openWorkbenchSettings('diagnostics') },
      { id: 'logout', enabled: false, label: '退出登录', click: () => openWorkbenchSettings('logout') },
      { id: 'zmzai-go', enabled: false, label: 'ZMZAI Go', click: () => openWorkbenchSettings('go') },
      { type: 'separator' },
      { id: 'check-updates', label: '检查更新', click: () => openWorkbenchSettings('checkUpdates') },
      { id: 'automatic-update', label: '自动更新', click: () => openWorkbenchSettings('autoUpdate') },
      { id: 'install-update', label: '重启并更新', click: () => openWorkbenchSettings('installUpdate') },
      { id: 'rollback', label: '回滚上一版本', click: () => openWorkbenchSettings('rollback') },
      { type: 'separator' }, { role: 'quit', label: '退出应用' }] },
    { label: '编辑', submenu: [{ role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' }, { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' }] },
    { label: '视图', submenu: [{ role: 'reload', label: '重新加载' }, { role: 'togglefullscreen', label: '切换全屏' }] },
    { label: '窗口', submenu: [{ role: 'minimize', label: '最小化' }, { role: 'close', label: '关闭窗口' }] },
  ];
  if (process.platform === 'win32') {
    const hidden = new Set(['automatic-update', 'install-update', 'rollback']);
    template[0].submenu = template[0].submenu.filter(item => !hidden.has(item.id));
    template[0].submenu = template[0].submenu.filter((item, i, items) =>
      item.type !== 'separator' || items[i - 1]?.type !== 'separator');
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  updater.subscribe(updateStatus);
  updater.cleanupOnStartup();
  const installError = updater.getState().installError;
  if (installError) {
    const showInstallError = () => { if (window && !window.isDestroyed()) void dialog.showMessageBox(window, { type: 'warning', message: '上次更新未完成', detail: installError }); };
    if (window.isVisible()) showInstallError(); else window.once('show', showInstallError);
  }
  if (!alternateHome && updater.configure()) {
    const automaticCheck = () => {
      if (quitting) return;
      if (windows) void updater.check();
      else if (updater.autoUpdateEnabled()) void updater.check();
    };
    const initial = setTimeout(automaticCheck, 5000); initial.unref();
    const periodic = setInterval(automaticCheck, 6 * 60 * 60 * 1000); periodic.unref();
  }
  startBackend();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', restoreWindow);
  app.on('activate', restoreWindow);
  app.whenReady().then(async () => {
    await seedLiveshareRelay();
    createWindow();
  });
  app.on('before-quit', event => { event.preventDefault(); quitting = true; companion?.reset(); taskAlerts.reset(); void shutdown(); });
  app.on('window-all-closed', () => app.quit());
}
