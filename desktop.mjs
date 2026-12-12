import { app, BrowserWindow, Menu, dialog, shell } from 'electron';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDesktopPolicy } from './desktop-policy.mjs';
import { buildLecternTheme } from './lectern-theme.mjs';
import { createShutdown } from './desktop-lifecycle.mjs';
import updater from './electron/updater.cjs';

app.setName('ZMZAI Code');
const root = dirname(fileURLToPath(import.meta.url));
const policy = createDesktopPolicy();
let window, backend, quitting = false, loggingOut = false, logoutResult, dshOrigin;
app.setPath('userData', join(app.getPath('appData'), 'zmzai-dsh-desktop'));

async function stopBackend() {
  const child = backend;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    let finished = false;
    const done = () => { if (finished) return; finished = true; clearTimeout(timer); child.removeListener('exit', done); resolve(); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); done(); }, 8000);
    child.once('exit', done);
    if (!child.kill('SIGTERM')) done();
  });
}
const shutdown = createShutdown({ stopBackend, updater, exit: () => app.exit(0) });

async function checkUpdates() {
  const state = await updater.check();
  const text = state.status === 'available' ? `发现版本 ${state.version}，正在后台下载。`
    : state.status === 'current' ? '当前已是最新版本。'
      : state.status === 'ready' ? `版本 ${state.version} 已准备好，可重启安装。`
        : state.error || '暂时无法检查更新。';
  if (window && !window.isDestroyed()) await dialog.showMessageBox(window, { type: state.status === 'error' ? 'warning' : 'info', message: '检查更新', detail: text });
}

async function installUpdate() {
  if (updater.getState().status === 'ready') { await updater.install(); return; }
  if (window && !window.isDestroyed()) await dialog.showMessageBox(window, { type: 'info', message: '暂无可安装的更新' });
}

async function rollbackUpdate() {
  if (updater.rollback()) return;
  if (window && !window.isDestroyed()) await dialog.showMessageBox(window, { type: 'info', message: '没有可回滚的上一版本' });
}

function startBackend() {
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
    if ((message?.type === 'login-ready' || message?.type === 'dsh-ready') && typeof message.url === 'string' && policy.add(message.url)) {
      if (message.type === 'dsh-ready') dshOrigin = new URL(message.url).origin;
      if (window && !window.isDestroyed()) void window.loadURL(message.url);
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

function logout() {
  if (!backend?.connected || loggingOut) return;
  loggingOut = true; logoutResult = undefined;
  backend.send({ type: 'logout' });
}

function createWindow() {
  window = new BrowserWindow({ width: 1320, height: 880, minWidth: 820, minHeight: 600, show: false,
    title: 'ZMZAI Code', webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } });
  window.once('ready-to-show', () => window.show());
  window.webContents.on('will-navigate', (event, url) => { if (!policy.allows(url)) event.preventDefault(); });
  window.webContents.on('dom-ready', () => {
    try { if (dshOrigin && new URL(window.webContents.getURL()).origin === dshOrigin) void window.webContents.insertCSS(buildLecternTheme(), { cssOrigin: 'user' }); } catch { /* loading or a closed window */ }
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (policy.external(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  void window.loadURL('data:text/html;charset=utf-8,%3Cmeta%20charset%3Dutf-8%3E%3Ctitle%3E%E5%90%AF%E5%8A%A8%E4%B8%AD%3C%2Ftitle%3E%3Cp%3E%E6%AD%A3%E5%9C%A8%E5%90%AF%E5%8A%A8%E5%B7%A5%E4%BD%9C%E5%8F%B0%E2%80%A6%3C%2Fp%3E');
  window.on('closed', () => { window = null; });
  const template = [
    { label: 'ZMZAI Code', submenu: [{ id: 'logout', label: '退出登录', click: logout }, { type: 'separator' }, { id: 'check-updates', label: '检查更新', click: () => { void checkUpdates(); } }, { id: 'install-update', label: '重启并更新', click: () => { void installUpdate(); } }, { id: 'rollback', label: '回滚上一版本', click: () => { void rollbackUpdate(); } }, { type: 'separator' }, { role: 'quit', label: '退出应用' }] },
    { label: '编辑', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: '视图', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }] },
    { label: '窗口', submenu: [{ role: 'minimize' }, { role: 'close' }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  updater.setDataDir(app.getPath('userData'));
  updater.cleanupOnStartup();
  const installError = updater.getState().installError;
  if (installError) {
    const showInstallError = () => { if (window && !window.isDestroyed()) void dialog.showMessageBox(window, { type: 'warning', message: '上次更新未完成', detail: installError }); };
    if (window.isVisible()) showInstallError(); else window.once('show', showInstallError);
  }
  if (updater.configure()) {
    const initial = setTimeout(() => { void updater.check(); }, 5000); initial.unref();
    const periodic = setInterval(() => { void updater.check(); }, 6 * 60 * 60 * 1000); periodic.unref();
  }
  startBackend();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
  app.whenReady().then(createWindow);
  app.on('before-quit', event => { event.preventDefault(); quitting = true; void shutdown(); });
  app.on('window-all-closed', () => app.quit());
}
