import { app, BrowserWindow, Menu, dialog, shell, Notification, ipcMain, clipboard } from 'electron';
import { requestReport, historyNote } from './request-report.mjs';
import { spawn } from 'node:child_process';
import { dirname, join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDesktopPolicy } from './desktop-policy.mjs';
import { buildZMZAITheme } from './zmzai-theme.mjs';
import { createShutdown } from './desktop-lifecycle.mjs';
import updater from './electron/updater.cjs';
import { windowsUpdatePrompt } from './electron/windows-update.mjs';

const windows = process.platform === 'win32';

app.setName('ZMZAI Code');
const root = dirname(fileURLToPath(import.meta.url));
const policy = createDesktopPolicy();
let window, loginWindow, backend, quitting = false, loggingOut = false, logoutResult, dshOrigin;
const alternateHome = process.env.ZMZAI_DESKTOP_HOME;
if (alternateHome && !isAbsolute(alternateHome)) throw Error('桌面数据目录必须是绝对路径');
app.setPath('userData', alternateHome || join(app.getPath('appData'), 'zmzai-code-desktop'));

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

const checkWindows = windowsUpdatePrompt({
  updater, current: app.getVersion(), canRestart,
  isVisible: () => window && !window.isDestroyed() && window.isVisible() && !window.isMinimized() && !loginWindow,
  show: options => {
    if (window && !window.isDestroyed() && !quitting) return dialog.showMessageBox(window, options);
  },
});

function updateStatus(state) {
  if (!window || window.isDestroyed() || quitting) return;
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
    notice.on('click', () => { if (window && !quitting) void installUpdate(); });
    notice.show();
  }
}

async function checkUpdates() {
  if (windows) return checkWindows(true);
  const state = await updater.check({ manual: true });
  const text = state.status === 'available' ? `发现版本 ${state.version}，正在后台下载。`
    : state.status === 'checking' ? '正在检查更新…'
    : state.status === 'downloading' ? `正在下载版本 ${state.version}，已完成 ${Math.floor(state.percent)}%。`
    : state.status === 'paused' ? '更新下载已暂停。'
    : state.status === 'current' ? '当前已是最新版本。'
      : state.status === 'ready' ? `版本 ${state.version} 已准备好，可重启安装。`
        : state.error || '暂时无法检查更新。';
  if (window && !window.isDestroyed()) await dialog.showMessageBox(window, { type: state.status === 'error' ? 'warning' : 'info', message: '检查更新', detail: [text, notesText(state)].filter(Boolean).join('\n\n') });
}

async function installUpdate() {
  if (updater.getState().status === 'ready') {
    if (!window || window.isDestroyed()) return;
    const state = updater.getState();
    const answer = await dialog.showMessageBox(window, {
      message: `重启并更新至 ${state.version}？`,
      detail: [notesText(state), '请先保存工作，并确认所有会话和后台任务已经结束。'].filter(Boolean).join('\n\n'),
      buttons: ['稍后', '重启并更新'], defaultId: 0, cancelId: 0,
    });
    if (answer.response !== 1) return;
    if (!await updater.install(canRestart) && window && !window.isDestroyed()) {
      await dialog.showMessageBox(window, { type: 'warning', message: '更新未安装', detail: updater.getState().error || '工作台正在运行任务或暂时无法确认任务状态，请稍后重试。' });
    }
    return;
  }
  if (window && !window.isDestroyed()) await dialog.showMessageBox(window, { type: 'info', message: '暂无可安装的更新' });
}

async function rollbackUpdate() {
  if (updater.canRollback() && window && !window.isDestroyed()) {
    const result = await dialog.showMessageBox(window, { type: 'question', message: '回滚到上一版本并退出？',
      detail: '请先保存工作。回滚后将暂停自动更新，避免再次安装当前版本。旧版没有自动更新开关时，可从官网获取新版本。',
      buttons: ['取消', '回滚并退出'], defaultId: 0, cancelId: 0 });
    if (result.response !== 1) return;
    if (!await canRestart()) {
      await dialog.showMessageBox(window, { message: '请等待任务结束后再回滚。' });
      return;
    }
    if (updater.rollback()) return;
  }
  if (window && !window.isDestroyed()) await dialog.showMessageBox(window, { type: 'info', message: '没有可回滚的上一版本' });
}

function reauthenticate(url) {
  if (!window || window.isDestroyed() || !policy.add(url)) return;
  if (loginWindow && !loginWindow.isDestroyed()) { loginWindow.focus(); return; }
  const login = loginWindow = new BrowserWindow({ parent: window, modal: true, width: 460, height: 600,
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

// ZMZAI Go 说明与配对入口。说明只用系统对话框；配对码由后端向 Go 服务换取后回传。
async function showZMZAIgo() {
  if (!window || window.isDestroyed()) return;
  restoreWindow();
  const answer = await dialog.showMessageBox(window, { type: 'info', message: 'ZMZAI Go', detail:
    '离开电脑，任务继续。手机打开 go.zmzai.cloud 登录同一个 ZMZAI 账号，就能继续这台电脑上的会话、查看进度、处理授权。\n\n'
    + '· 模型、Relay 计费和付费工具都在这台电脑上执行，手机不接触密钥\n'
    + '· 连接经 TLS 加密，由 ZMZAI Go 服务器中转；这台电脑需要保持开机联网\n'
    + '· 远程终端不开放；每台手机都要扫过这台电脑的配对码，可在手机上随时撤销',
    buttons: ['知道了', '连接手机…'], cancelId: 0, defaultId: 0 });
  if (answer.response === 1 && backend?.connected) backend.send({ type: 'go-pairing' });
}

async function showGoPairing(result) {
  if (!window || window.isDestroyed()) return;
  if (result.error || !/^\d{8}$/.test(result.code ?? '')) {
    return dialog.showMessageBox(window, { type: 'warning', message: '暂时无法生成配对码', detail: result.error || 'Go 服务没有返回配对码，请稍后重试。' });
  }
  await dialog.showMessageBox(window, { type: 'info', message: '用手机连接这台电脑', detail:
    `1. 手机打开 ${result.url?.split('#')[0] ?? 'https://go.zmzai.cloud/pair'}\n`
    + `2. 输入配对码：  ${result.code.slice(0, 4)} ${result.code.slice(4)}\n\n`
    + '配对码 10 分钟内有效，只能使用一次；手机必须登录与这台电脑相同的 ZMZAI 账号。',
    buttons: ['完成', '复制配对码'], cancelId: 0, defaultId: 0 }).then(({ response }) => { if (response === 1) clipboard.writeText(result.code); });
}

async function showAccount(info) {
  if (!window || window.isDestroyed()) return;
  // Same unit conversion used by the Relay dashboard.
  const detail = info.error || (profile ? profile.name+' · '+profile.email+'\n\n':'') + '可用余额  ¥' + (info.availableMicros * 8 / 1e6).toFixed(2)
    + '\n本次登录已成功发起 ' + info.requests + ' 次模型请求，含自动生成标题等请求。'
    + (info.tools ? '\nMCP 工具已成功调用 ' + info.mcpCalls + ' 次，合计 ¥' + (info.mcpMicros / 125000).toFixed(6)
      + '\n' + info.tools.map(t => t.name + '  ¥' + (t.priceMicros / 125000).toFixed(6) + '/次').join('\n') : '')
    + '\n每轮 Token 用量可在消息底部查看，实际费用以 Relay 账单为准。';
  const result = await dialog.showMessageBox(window, { type: 'info', message: '账户与用量', detail,
    buttons: info.error ? ['知道了'] : ['完成','查看用量明细','充值'], cancelId: 0, defaultId: 0 });
  if (result.response > 0) await shell.openExternal('https://relay.zmzai.cloud/dashboard/' + (result.response === 1 ? 'activity' : 'billing'));
}

async function showDiagnostics({ data, history }) {
  if (!window || window.isDestroyed() || quitting) return;
  const report = requestReport(app.getVersion(), data);
  const note = historyNote(history);
  const answer = await dialog.showMessageBox(window, {
    message: '请求诊断', detail: [report, note, '仅复制诊断指标，不含正文、图片、图片标识或密钥。'].filter(Boolean).join('\n\n'),
    buttons: data ? ['关闭', '复制诊断信息', ...(note ? ['复制图片恢复说明'] : [])] : ['关闭'], cancelId: 0, defaultId: 0,
  });
  if (answer.response === 1) clipboard.writeText(report);
  if (answer.response === 2 && note) clipboard.writeText(note);
}

function startBackend() {
  activeStreams = 0; profile = null;
  policy.reset();
  dshOrigin = undefined;
  backend = spawn(process.execPath, [join(root, 'muzhi-start.mjs')], {
    cwd: app.getPath('home'),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let stderr = '';
  backend.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-2048); });
  backend.on('message', message => {
    if (message?.type === 'profile') {
      profile = message.profile;
      if (profile && dshOrigin && window && new URL(window.webContents.getURL()).origin === dshOrigin) {
        window.webContents.send('code:profile',profile.name);
      }
    } else if (message?.type === 'auth-browser') {
      const target = new URL(message.url);
      if (target.origin === 'https://auth.zmzai.cloud' && target.pathname === '/desktop') {
        void shell.openExternal(target.href).catch(() => dialog.showErrorBox('无法打开浏览器', '请改用邮箱登录。'));
      }
    } else if (message?.type === 'diagnostics') void showDiagnostics(message);
    else if (message?.type === 'large-request' && Notification.isSupported() && dshOrigin) {
      new Notification({ title: '本次请求较大或图片较多', body: '可从会话菜单选择「轻量续接」。在「请求诊断」中查看体积与旧图恢复说明。' }).show();
    } else if (message?.type === 'activity') activeStreams = message.count;
    else if ((message?.type === 'login-ready' || message?.type === 'dsh-ready') && typeof message.url === 'string' && policy.add(message.url)) {
      if (message.type === 'dsh-ready') {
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
    } else if (message?.type === 'account') void showAccount(message);
    else if (message?.type === 'go-pairing') void showGoPairing(message);
    else if (message?.type === 'session-expired' && !loggingOut) reauthenticate(message.url);
    else if (message?.type === 'session-restored') {
      loginWindow?.close();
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
    if (!await canRestart()) {
      await dialog.showMessageBox(window,{message:'请先结束正在进行的任务',detail:'完成或停止任务后，再退出登录。'});
      return;
    }
    const answer = await dialog.showMessageBox(window, {
      type:'question', message:profile ? '退出 '+profile.name+' 的登录？' : '退出 ZMZAI Code 登录？',
      detail:'将清除这台电脑上的登录状态，保留本地项目和会话记录。浏览器中的账号不会退出。',
      buttons:['取消','退出登录'], defaultId:0, cancelId:0,
    });
    if (answer.response !== 1 || !backend?.connected || !await canRestart()) return;
  } finally { confirming=false; }
  loginWindow?.close();
  loggingOut = true; logoutResult = undefined;
  backend.send({ type: 'logout' });
}

function createWindow() {
  window = new BrowserWindow({ width: 1320, height: 880, minWidth: 820, minHeight: 600, show: false,
    title: 'ZMZAI Code', webPreferences: { preload: join(root,'electron/account-preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true } });
  // 首次导航由 login-ready 或 dsh-ready 触发，等待正式页面绘制后再显示。
  window.once('ready-to-show', () => window?.show());
  window.webContents.on('will-navigate', (event, url) => { if (!policy.allows(url)) event.preventDefault(); });
  window.webContents.on('dom-ready', () => {
    if (!dshOrigin || new URL(window.webContents.getURL()).origin !== dshOrigin) return;
    if (profile) window.webContents.send('code:profile',profile.name);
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
  ipcMain.on('code:account',(event,action)=>{
    if (!window || !dshOrigin || event.sender!==window.webContents ||
        event.senderFrame!==window.webContents.mainFrame || new URL(event.senderFrame.url).origin!==dshOrigin) return;
    if (action==='show' && backend?.connected) backend.send({type:'account'});
    if (action==='logout') void logout();
  });
  window.on('closed', () => { window = null; });
  updater.setDataDir(app.getPath('userData'));
  const template = [
    { label: 'ZMZAI Code', submenu: [
      { label: '关于 ZMZAI Code', click: () => dialog.showMessageBox(window, { message: 'ZMZAI Code ' + app.getVersion(), detail: process.platform === 'win32' ? 'Windows x64 便携版（未签名）\n退出应用后需要重新登录。' : 'macOS · Apple Silicon 调试版\n使用本地签名，尚未经 Apple 公证。' }) },
      { id: 'account', enabled:false, label: '账户与用量', click: () => { if (backend?.connected) backend.send({ type: 'account' }); } },
      { id: 'request-diagnostics', enabled:false, label: '请求诊断…', click: () => { if (backend?.connected) backend.send({ type: 'diagnostics' }); } },
      { id: 'logout', enabled:false, label: '退出登录', click: logout }, { id: 'zmzai-go', enabled:false, label: 'ZMZAI Go…', click: () => { void showZMZAIgo(); } }, { type: 'separator' }, { id: 'check-updates', label: '检查更新', click: () => { void checkUpdates(); } }, { id: 'automatic-update', label: '自动更新', type: 'checkbox', checked: updater.autoUpdateEnabled(), click: item => {
        if (!updater.setAutoUpdateEnabled(item.checked)) { item.checked = updater.autoUpdateEnabled(); dialog.showErrorBox('设置未保存', '无法保存自动更新偏好，请检查磁盘空间和目录权限。'); }
        else if (item.checked && !alternateHome) void updater.check({ manual: true });
      } }, { id: 'install-update', label: '重启并更新', click: () => { void installUpdate(); } }, { id: 'rollback', label: '回滚上一版本', click: () => { void rollbackUpdate(); } }, { type: 'separator' }, { role: 'quit', label: '退出应用' }] },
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
      if (windows) void checkWindows();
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
  app.whenReady().then(createWindow);
  app.on('before-quit', event => { event.preventDefault(); quitting = true; void shutdown(); });
  app.on('window-all-closed', () => app.quit());
}
