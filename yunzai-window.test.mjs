import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerHooks } from 'node:module';
import { createEngine, createProfile } from './electron/yunzai/engine.mjs';
import { openStore } from './electron/yunzai/store.mjs';

const safe = 'Control+Alt+Shift+Y';
test('面板快捷键拒绝编辑、输入法和窗口键，只接受设置中列出的组合或清空', () => {
  const data = createProfile();
  data.enabled = true;
  const engine = createEngine({ read: () => data, update: (fn) => fn(data) });
  const change = (shortcut) => engine.act({ type: 'settings', patch: { shortcut } });
  change(safe);
  for (const value of [
    'Ctrl+C',
    'CommandOrControl+V',
    'Command+W',
    'Ctrl+Space',
    'Alt+F4',
    'Control+Alt+Y',
    'Shift+K',
    'Control+Alt+Shift+1',
    null,
    [safe],
  ]) {
    assert.throws(() => change(value), /快捷键/);
    assert.equal(data.settings.shortcut, safe);
  }
  change('');
  assert.equal(data.settings.shortcut, '');
});

// Only replace the native window boundary. The Electron controller, state,
// IPC checks and store run unchanged without taking keyboard focus or shortcuts.
async function desktop(t, shortcut = safe) {
  const dir = mkdtempSync(join(tmpdir(), 'yz-window-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const owner = 'a'.repeat(64);
  openStore(dir, owner, createProfile).update((s) => {
    s.enabled = s.adopted = s.invited = true;
    s.settings.shortcut = shortcut;
  });
  const windows = new Map(),
    shortcuts = new Map(),
    powerMonitor = new EventEmitter();
  const ipcMain = new EventEmitter();
  ipcMain.handle = (key, fn) => {
    ipcMain[key] = fn;
  };
  const globalShortcut = {
    register(key, fn) {
      if (shortcuts.has(key)) return false;
      shortcuts.set(key, fn);
      return true;
    },
    unregister(key) {
      shortcuts.delete(key);
    },
  };
  class BrowserWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: {},
      setWindowOpenHandler() {},
      session: { setPermissionRequestHandler() {} },
      send() {},
      isLoadingMainFrame: () => false,
      isDestroyed: () => false,
    });
    async loadURL(url) {
      windows.set(new URL(url).searchParams.get('view'), this);
      this.webContents.mainFrame.url = url;
      this.emit('ready-to-show');
    }
    isDestroyed() {
      return !!this.destroyed;
    }
    destroy() {
      this.destroyed = true;
      this.emit('closed');
    }
    isVisible() {
      return this.visible;
    }
    isMinimized() {
      return !!this.minimized;
    }
    hide() {
      this.visible = false;
    }
    show() {
      this.visible = true;
    }
    showInactive() {
      this.show();
    }
    setIgnoreMouseEvents() {}
    setAlwaysOnTop() {}
    setBounds() {}
  }
  const screen = Object.assign(new EventEmitter(), {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1366, height: 768 } }),
  });
  const mock = { BrowserWindow, Menu: {}, ipcMain, screen, powerMonitor, globalShortcut, dialog: {} };
  const url =
    'data:text/javascript,' +
    encodeURIComponent(
      'export const {' + Object.keys(mock).join(',') + '} = globalThis.yunzaiWindowFixture;',
    );
  const hooks = registerHooks({
    resolve(name, ctx, next) {
      return name === 'electron'
        ? { url: url + '#' + encodeURIComponent(dir), shortCircuit: true }
        : next(name, ctx);
    },
  });
  globalThis.yunzaiWindowFixture = mock;
  let installCompanion;
  try {
    ({ installCompanion } = await import('./electron/yunzai/desktop.mjs?' + encodeURIComponent(dir)));
  } finally {
    hooks.deregister();
    delete globalThis.yunzaiWindowFixture;
  }
  const workbench = new BrowserWindow();
  const companion = installCompanion({ dir, workbench: () => workbench, send() {} });
  t.after(() => companion.reset());
  companion.login(owner, []);
  companion.ready();
  const request = (view, method, action) => {
    const sender = windows.get(view).webContents;
    return ipcMain['yunzai:request']({ sender, senderFrame: sender.mainFrame }, method, action);
  };
  return { companion, windows, powerMonitor, shortcuts, request, workbench, ipcMain };
}

test('旧存档禁止注册危险键，切换失败保留原快捷键，关闭后释放', async (t) => {
  const { companion, shortcuts, request } = await desktop(t, 'CommandOrControl+V');
  assert.equal(shortcuts.size, 0);
  companion.open('settings');
  assert.equal((await request('settings', 'get')).data.shortcutUnavailable, true);
  const change = (shortcut) => request('pet', 'act', { type: 'settings', patch: { shortcut } });
  await change(safe);
  assert.equal(shortcuts.has(safe), true);
  assert.equal((await request('settings', 'get')).data.shortcutUnavailable, false);
  const rejected = await request('settings', 'act', {
    type: 'settings',
    patch: { shortcut: 'Control+Alt+Shift+U', size: 0 },
  });
  assert.ok(rejected.error);
  assert.deepEqual([...shortcuts.keys()], [safe]);
  const taken = 'Control+Alt+Shift+Z';
  shortcuts.set(taken, 'other');
  assert.match((await change(taken)).error, /占用/);
  assert.equal(shortcuts.get(taken), 'other');
  assert.equal((await request('pet', 'get')).data.settings.shortcut, safe);
  await change('');
  assert.deepEqual([...shortcuts.keys()], [taken]);
});

test('重复锁定、解锁仅恢复之前可见的窗口，保留全屏静音，锁定期间不响应窗口唤出', async (t) => {
  const { companion, windows, shortcuts, powerMonitor, request } = await desktop(t);
  companion.open('panel');
  companion.open('home');
  windows.get('panel').minimized = true;
  windows.get('panel').hide();
  companion.focus(true);
  const previous = shortcuts.get(safe);
  powerMonitor.emit('lock-screen');
  powerMonitor.emit('lock-screen');
  assert.equal(shortcuts.size, 0);
  assert.equal(windows.get('home').isVisible(), false);
  previous();
  companion.open('settings');
  assert.equal(windows.has('settings'), false);
  powerMonitor.emit('unlock-screen');
  assert.equal(windows.get('home').isVisible(), true);
  assert.equal(windows.get('panel').isVisible(), false);
  assert.equal(windows.get('pet').isVisible(), true);
  assert.equal(shortcuts.has(safe), true);
  const pat = () => request('pet', 'act', { type: 'pet' });
  assert.equal((await pat()).data.bubble, '');
  companion.focus(false);
  assert.ok((await pat()).data.bubble);
});

test('伙伴创建只从设置窗口写入，图片必须由当前档案持有，不能用任意摘要读取', async t => {
  const {companion,request}=await desktop(t,'');
  companion.open('settings');
  const action={type:'companion',action:{type:'create',name:'薄荷',design:{species:'dragon',body:'#a5e5ca',accent:'#348770',mark:'star'}}};
  assert.ok((await request('pet','act',action)).error);
  const created=await request('settings','act',action);
  assert.equal(created.data.companion.name,'薄荷');
  assert.ok((await request('settings','sprite','0'.repeat(64))).error);
  const fake={...action,imageBytes:new Uint8Array([1,2,3])};
  assert.ok((await request('settings','act',fake)).error);
  assert.equal((await request('settings','get')).data.creations.length,1);
  assert.equal((await request('pet','get')).data.companion.design.species,'dragon');
});

test('会话只能提议预览，不允许子框架、其他窗口、锁屏或错误格式打开工坊', async t=>{
  const { request, workbench, windows, powerMonitor, ipcMain } = await desktop(t,'');
  const sender = workbench.webContents;
  const offer=(frame,bytes)=>ipcMain['code:pet-preview']({sender,senderFrame:frame},'墨点',bytes);
  assert.ok(offer({},new Uint8Array()).error);
  assert.match(offer(sender.mainFrame,new Uint8Array()).error,/动作图/);
  assert.ok((await request('pet','composePet','一只飞鸟')).error);
  assert.ok((await request('pet','takePetDraft','未知')).error);
  powerMonitor.emit('lock-screen');
  assert.match(offer(sender.mainFrame,new Uint8Array()).error,/会话/);
  assert.equal(windows.has('settings'),false);
});
