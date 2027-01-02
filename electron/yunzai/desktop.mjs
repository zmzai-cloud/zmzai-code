import { BrowserWindow, Menu, ipcMain, screen, powerMonitor, globalShortcut, dialog } from 'electron';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { createEngine, createProfile, isPanelShortcut, visibleBounds } from './engine.mjs';
import { openStore } from './store.mjs';
import { createSprites } from './sprites.mjs';
import { crc32 } from 'node:zlib';
import { spriteInfo } from './ui/sprite.js';
import { spriteIds } from './library.mjs';

const root=dirname(fileURLToPath(import.meta.url));
const dimensions={quick:[370,405,335,365],panel:[860,625,420,460],home:[980,715,640,530],settings:[820,666,430,460]};
const titles={quick:'浮窗',panel:'个人助理',home:'小屋',settings:'设置'};
const tabs=new Set(['tasks','calendar','memory','ask','inbox','review','growth','forms','outfit','stars','ledger','personality','cards']);
const isWindow=w=>w && !w.isDestroyed();

export function installCompanion({dir,workbench,restoreWindow,send,systemAlert,windowIcon}) {
  const windows=new Map();
  let observing,deadline=0;
  let profile,store,sprites,engine,epoch='',timer,drag,shortcut='',question,insert,locked=false,fullScreen=false;
  function trusted(e) {
    const source=[...windows.values()].find(row=>isWindow(row.win) && row.win.webContents===e.sender);
    if (source && e.senderFrame===e.sender.mainFrame && source.url===e.senderFrame?.url) return source;
  }
  function state(row) {
    const snapshot=engine.snapshot(row.view);
    if (row.view==='settings') {
      snapshot.shortcutUnavailable=!!snapshot.settings.shortcut && !shortcut;
      if(row.preview) snapshot.previewId=row.preview.id;
    }
    return {...snapshot,tab:row.tab};
  }
  function cancel() {
    if (!question) return;
    send({type:'yunzai:cancel'});
    clearTimeout(question.timeout);
    question.reject(Error('已取消本次问答'));
    question=undefined;
  }
  function stopInsert() {
    if (!insert) return;
    clearTimeout(insert.timeout);
    insert.reject(Error('未确认草稿写入，请核对当前会话'));
    insert=undefined;
  }
  function close(view) {
    const row=windows.get(view);
    if (row && isWindow(row.win)) row.win.destroy();
    windows.delete(view);
  }
  function subscribe(value) {
    if (value===!!epoch) return;
    epoch=value?randomUUID():'';
    send({type:'yunzai:observe',epoch});
    if (value) observing=workbench()?.webContents;
    if (observing && !observing.isDestroyed()) observing.send('code:observe',epoch);
    if (!value) observing=undefined;
    if (!epoch) {cancel();stopInsert();}
  }
  function unregister() {
    if (shortcut) globalShortcut.unregister(shortcut);
    shortcut='';
  }
  function register(value) {
    return !locked && isPanelShortcut(value) && globalShortcut.register(value,()=>{
      if (!locked && shortcut===value && engine?.enabled()) open('panel','tasks');
    });
  }
  function reset() {
    clearTimeout(timer);timer=undefined;
    cancel();stopInsert();subscribe(false);unregister();
    for (const view of windows.keys()) close(view);
    engine=store=sprites=profile=undefined;
    drag=undefined;
  }
  function fault() {
    reset();
    console.warn('云崽已暂停，请在设置中核对本地存档。');
  }
  function protect(fn) {try {fn();}catch{fault();}}
  function refresh() {
    if (!engine) return;
    for (const row of windows.values()) if (isWindow(row.win) && !row.win.webContents.isLoadingMainFrame())
      row.win.webContents.send('yunzai:update',state(row));
    if (engine.enabled() && !locked) {
      const delay=engine.wakeIn(), next=Date.now()+delay;
      if (timer && deadline<=next) return;
      clearTimeout(timer);
      deadline=next;
      timer=setTimeout(()=>protect(()=>{timer=undefined; engine.tick(); refresh();}),delay);
      timer.unref();
    } else {clearTimeout(timer);timer=undefined;}
  }
  function bounds(position=store.read().settings.position) {
    const display=position?screen.getDisplayNearestPoint(position):screen.getPrimaryDisplay();
    return visibleBounds(display.workArea,store.read().settings.size,position);
  }
  function reposition() {
    const win=windows.get('pet')?.win;
    if (isWindow(win)) win.setBounds(bounds());
  }
  function open(view,tab,preview) {
    if (locked) return;
    if (!engine) {
      if (workbench()) void dialog.showMessageBox(workbench(),{message:'云崽暂不可用',detail:'请确认登录状态和本机数据目录后重试。'});
      return;
    }
    if (view!=='settings' && !engine.enabled()) view='settings';
    const pet=view==='pet';
    if (!pet && !Object.hasOwn(dimensions,view)) throw Error('未知窗口');
    if (pet && store.read().settings.hidden) return;
    const existing=windows.get(view);
    if (isWindow(existing?.win)) {
      if (preview) existing.preview=preview;
      if (tabs.has(tab)) existing.tab=tab;
      if (!pet) {
        if (existing.win.isMinimized()) existing.win.restore();
        existing.win.show();existing.win.focus();
        existing.win.webContents.send('yunzai:update',state(existing));
      }
      return;
    }
    const [width,height,minWidth,minHeight]=dimensions[view]||[];
    const options=pet ? {...bounds(),frame:false,transparent:true,hasShadow:false,
      resizable:false,focusable:false,skipTaskbar:true,alwaysOnTop:true,backgroundColor:'#00000000'} :
      {width,height,minWidth,minHeight,title:'云崽 · '+titles[view],autoHideMenuBar:true};
    if (view==='quick' && windows.has('pet')) {
      const p=windows.get('pet').win.getBounds();
      const area=screen.getDisplayMatching(p).workArea;
      options.x=Math.max(area.x,Math.min(p.x-width-6,area.x+area.width-width));
      options.y=Math.max(area.y,Math.min(p.y+p.height-height,area.y+area.height-height));
    }
    const win=new BrowserWindow({...options,icon:windowIcon,show:false,useContentSize:true,webPreferences:{
      preload:join(root,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,
      partition:'yunzai-local',webSecurity:true,devTools:false,backgroundThrottling:true,
    }});
    const url=pathToFileURL(join(root,'ui','index.html')).href+'?view='+view;
    const row={win,view,tab:tabs.has(tab)?tab:'tasks',url,preview};
    windows.set(view,row);
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('will-navigate',e=>e.preventDefault());
    win.webContents.on('will-attach-webview',e=>e.preventDefault());
    win.webContents.session.setPermissionRequestHandler((_w,_permission,cb)=>cb(false));
    win.on('page-title-updated',e=>e.preventDefault());
    if (pet) {
      win.setAlwaysOnTop(true,'floating');
      win.setIgnoreMouseEvents(true,{forward:true});
    }
    win.once('closed',()=>{
      if (windows.get(view)===row) windows.delete(view);
      if (question?.row===row) cancel();
      if (pet){drag=undefined;engine?.hold(false);}
    });
    win.once('ready-to-show',()=>{
      if (!isWindow(win)) return;
      if (locked) {row.restoreAfterUnlock=pet;return;}
      if (pet) win.showInactive(); else win.show();
    });
    void win.loadURL(url).catch(()=>{if (isWindow(win))win.destroy();});
  }
  function sync() {
    const {enabled,settings}=store.read();
    subscribe(enabled && !!workbench() && !locked);
    if (shortcut!==settings.shortcut || !enabled || locked) {
      unregister();
      if (enabled && register(settings.shortcut)) shortcut=settings.shortcut;
    }
    if (!enabled) for (const name of ['quick','panel','home']) close(name);
    if (!enabled || settings.hidden || locked) close('pet');
    else {open('pet'); reposition();}
    refresh();
  }
  function login(owner,models) {
    if (profile?.owner===owner && engine) { profile.models.splice(0,profile.models.length,...models); return; }
    reset();
    profile={owner,models};
    store=openStore(dir,owner,createProfile);
    sprites=createSprites(dir,owner);
    engine=createEngine(store,{systemAlert,models,hasSprite:id=>sprites.has(id)});
    engine.focus(locked || fullScreen);
  }
  function ready() {
    if (!engine || !workbench()) return;
    if (epoch) {observing=workbench().webContents; observing.send('code:observe',epoch);}
    if (!store.read().invited) {
      workbench().webContents.send('code:invite',true);
      store.update(d=>{d.invited=true;});
    }
    sync();
  }
  function suspend() {
    subscribe(false);
    engine?.clear();
    for(const v of ['quick','panel','settings']) close(v);
    refresh();
  }
  function menu() {
    const command=a=>()=>protect(()=>{engine.act(a);sync();});
    const entry=(label,view,tab)=>({label,click:()=>open(view,tab)});
    const size=store.read().settings.size;
    Menu.buildFromTemplate([
      entry('问云崽','panel','ask'),entry('助理面板','panel','tasks'),entry('提醒','panel','calendar'),entry('记忆本','panel','memory'),
      {type:'separator'},entry('喂星星','panel','growth'),entry('形态图鉴','panel','forms'),entry('装扮','panel','outfit'),entry('云崽小屋','home'),
      {type:'separator'},{label:'大小',submenu:[144,190,270].map((n,i)=>({type:'radio',checked:size===n,label:['迷你','标准','放大'][i],
        click:command({type:'settings',patch:{size:n}})}))},
      entry('云崽设置','settings'),{label:'回到右下角',click:command({type:'reset'})},
      {label:'仅隐藏桌宠',click:command({type:'settings',patch:{hidden:true}})},
      {label:'停用云崽',click:command({type:'enable',enabled:false})},
    ]).popup();
  }
  async function backup(a,row) {
    const active=engine, section=a.section;
    if (!['life','work'].includes(section)||!active.enabled()||!workbench()) throw Error('请先开启云崽并确认账号');
    const restore=a.type==='restore';
    const options={filters:[{name:'云崽本机备份',extensions:['yunzai']}]};
    const response=restore ? await dialog.showOpenDialog(row.win,{...options,properties:['openFile']})
      : await dialog.showSaveDialog(row.win,{...options,defaultPath:section==='life'?'云崽成长.yunzai':'云崽工作.yunzai'});
    if (response.canceled) return;
    if (active!==engine || !engine.enabled() || !workbench() || !isWindow(row.win)) throw Error('档案已切换');
    if (restore) {cancel();store.restore(section,response.filePaths[0],engine.context());}
    else store.backup(section,response.filePath);
    refresh();
  }
  function locate(id) {
    const w=workbench();
    if (!w || !epoch) throw Error('请重新登录并核对会话');
    const expected=engine.locate(id);
    restoreWindow();
    w.webContents.send('code:open-task',expected.sessionId,expected);
    return expected.sessionId;
  }
  function changeCompanion(row,a) {
    if (row.view!=='settings') throw Error('请在设置里选择伙伴');
    const input=a.type==='adopt'?a:a.action;
    if (!input) throw Error('请重新选择伙伴');
    // Only a confirmed studio action sends bytes. Neither paths nor data URLs
    // are accepted. Never write image data into a profile snapshot.
    try {
      if (a.imageBytes!==undefined) {
        if (a.type!=='adopt' && !['create','edit'].includes(input.type)) throw Error('请重新导入图片');
        const hash=sprites.save(a.imageBytes);
        input.design={sprite:hash};
        delete a.imageBytes;
      } else if (input.design?.sprite && !spriteIds(store.read()).includes(input.design.sprite)) {
        throw Error('找不到原图，请重新导入');
      }
      return engine.act(a);
    } finally {
      // A cleanup failure must not turn a successful adoption into a second attempt.
      try { sprites.prune(spriteIds(store.read())); } catch { console.warn('伙伴图片清理将在下次更换时重试。'); }
    }
  }
  async function act(row,a) {
    const current=engine;
    let result;
    if (a.type==='open') open(a.view,a.tab);
    else if (a.type==='menu') menu();
    else if (a.type==='close') {close(row.view);return;}
    else if (a.type==='locate') locate(a.id);
    else if (a.type==='backup'||a.type==='restore') await backup(a,row);
    else {
      const next=a.type==='settings' && a.patch?.shortcut;
      if (next && next!==shortcut) {
        if (!isPanelShortcut(next)) throw Error('请选择列表中的面板快捷键');
        // Keep the previous binding until both registration and saving succeed.
        if (!register(next)) throw Error('快捷键已被占用，请换一个组合');
        try { result=engine.act(a); }
        catch (err) { globalShortcut.unregister(next); throw err; }
        unregister();
        shortcut=next;
      } else result=['adopt','companion'].includes(a.type)?changeCompanion(row,a):engine.act(a);
      if (a.type==='assistant' && !store.read().assistant.aiEnabled) cancel();
      if (a.type==='skip') {close('settings');return;}
      if (a.type==='adopt') workbench()?.webContents.send('code:invite',false);
      if (['enable','adopt','settings','reset'].includes(a.type)) sync();
      else refresh();
    }
    if (current===engine && windows.get(row.view)===row) return {...state(row),rewards:result?.rewards};
  }
  function ask(row,input) {
    if (!epoch || !workbench() || !engine.enabled() || !store.read().assistant.aiEnabled) throw Error('额外 AI 对话未开启');
    if (!['panel','quick'].includes(row.view) || question) throw Error('请等待上一次回答结束');
    const requestId=randomUUID();
    return new Promise((resolve,reject)=>{
      question={row,requestId,resolve,reject,timeout:setTimeout(cancel,65000)};
      send({type:'yunzai:ask',requestId,input});
    });
  }
  function draft(input) {
    if (typeof input?.text!=='string'||!input.text.trim()||input.text.length>8000||!['prepend','append'].includes(input.position))
      throw Error('请核对待插入的草稿');
    if (insert) throw Error('正在插入草稿');
    const id=locate(input.id),requestId=randomUUID();
    return new Promise((resolve,reject)=>{
      insert={requestId,resolve,reject,timeout:setTimeout(stopInsert,5000)};
      workbench().webContents.send('code:insert-draft',epoch,requestId,id,input.text,input.position==='prepend');
    });
  }
  function trustedMain(e) {
    const w=workbench();
    return w && e.sender===w.webContents && e.senderFrame===e.sender.mainFrame;
  }
  // A user can start a design before adopting a pet. This preparatory action
  // does not enable observation or require an existing task/bookmark.
  function composePet(row,text) {
    const w=workbench();
    if (!w || row.view!=='settings' || typeof text!=='string' || text.length>500 || insert)
      throw Error('请在工作台打开空白输入框后重试');
    const requestId=randomUUID();
    const draft='/yunzai '+(text.replace(/[\r\n]+/g,' ').trim() || '帮我创造一只桌宠');
    restoreWindow();
    return new Promise((resolve,reject)=>{
      insert={requestId,resolve,reject,compose:true,timeout:setTimeout(stopInsert,5000)};
      w.webContents.send('code:compose-pet',requestId,draft);
    });
  }
  ipcMain.handle('code:pet-preview',(e,name,bytes)=>{
    if (!trustedMain(e) || !engine || locked || typeof name!=='string' || !name.trim() ||
        name.length>64 || /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(name)) return {error:'请重新打开会话预览'};
    const data=store.read();
    if(data.adopted && !data.enabled) return {error:'请先在设置中开启云崽'};
    try {
      const meta=spriteInfo(bytes,crc32);
      if (meta.mime!=='image/png' || !meta.atlas || meta.height!==1872) throw Error();
    } catch {return {error:'动作图不完整，请重新生成'};}
    open('settings',undefined,{id:randomUUID(),name,bytes});
    return {ok:true};
  });
  ipcMain.on('code:draft-result',(e,id,ok)=>{
    if (!trustedMain(e) || !insert || insert.requestId!==id) return;
    if (!ok && insert.compose) {
      clearTimeout(insert.timeout);
      insert.reject(Error('请先保留或发送原草稿，再在空白会话输入框里使用 /yunzai'));
      insert=undefined;
      return;
    }
    if (!ok) return stopInsert();
    clearTimeout(insert.timeout);insert.resolve();insert=undefined;
  });
  ipcMain.on('code:catalog',(e,token,catalog)=>{
    if (epoch && token===epoch && trustedMain(e)) protect(()=>{engine.catalog(catalog);refresh();});
  });
  ipcMain.handle('yunzai:request',async(e,method,input)=>{
    const row=trusted(e);
    if (!engine || !row || locked) return {error:'请重新打开云崽'};
    try {
      if (method==='get') return {data:state(row)};
      if (method==='composePet') {await composePet(row,input);return {};}
      if (method==='takePetDraft') {
        if (row.view!=='settings' || !row.preview || row.preview.id!==input || !workbench())
          throw Error('创作预览已失效，请在会话中重新打开');
        const {name,bytes}=row.preview;
        row.preview=undefined;
        return {data:{name,bytes}};
      }
      if (method==='sprite') {
        const current=state(row);
        if (current.companion?.design?.sprite!==input &&
            !(row.view==='settings' && current.creations?.some(c=>c.design.sprite===input)))
          throw Error('无法访问这张伙伴图片');
        if (typeof input!=='string') throw Error('请重新选择图片');
        return {data:sprites.read(input)};
      }
      if (method==='act') return {data:await act(row,input)};
      if (method==='draft') {await draft(input);return {};}
      if (method==='ask') return {data:await ask(row,input)};
      if (method==='cancel' && question?.row===row) cancel();
      return {};
    } catch (error) {
      return {error:error.code?'本机存档暂不可用，请检查后重试':error.message};
    }
  });
  ipcMain.on('yunzai:pointer',(e,hit)=>{
    const row=trusted(e);
    if (row?.view==='pet' && !drag) row.win.setIgnoreMouseEvents(hit!==true,{forward:true});
  });
  ipcMain.on('yunzai:hold',(e,value)=>{if (trusted(e)?.view==='pet') {engine.hold(!!value); if (!value) protect(refresh);}});
  ipcMain.on('yunzai:drag',(e,phase,x,y)=>{
    const row=trusted(e);
    if (row?.view!=='pet' || ![x,y].every(Number.isFinite)) return;
    const {win}=row;
    if (phase==='start') {const pos=win.getBounds();drag={x:pos.x-x,y:pos.y-y};return;}
    if (!drag) return;
    const pos=bounds({x:Math.round(x+drag.x),y:Math.round(y+drag.y)});
    win.setBounds(pos);
    if (phase==='end') {
      drag=undefined;
      protect(()=>store.update(d=>{d.settings.position={x:pos.x,y:pos.y};}));
    }
  });
  for (const event of ['display-removed','display-metrics-changed']) screen.on(event,()=>protect(reposition));
  for (const name of ['suspend','resume']) powerMonitor.on(name,()=>{
    if (!epoch) return;
    send({type:'yunzai:sleep',sleeping:name==='suspend',at:Date.now()});
    if (name==='resume') protect(()=>{engine.tick();refresh();});
  });
  powerMonitor.on('lock-screen',()=>protect(()=>{
    if (locked) return;
    locked=true;
    stopInsert();
    unregister();
    engine?.focus(true);
    cancel();
    for (const row of windows.values()) {
      row.restoreAfterUnlock=row.win.isVisible() && !row.win.isMinimized();
      if (row.restoreAfterUnlock) row.win.hide();
    }
  }));
  powerMonitor.on('unlock-screen',()=>protect(()=>{
    if (!locked) return;
    locked=false;
    if (engine) {
      engine.focus(fullScreen);
      for (const row of windows.values()) {
        if (row.restoreAfterUnlock) row.win.showInactive();
        row.restoreAfterUnlock=false;
      }
      sync();
    }
  }));
  return {
    reset,open,ready:()=>protect(ready),suspend:()=>protect(suspend),
    login:(owner,models)=>protect(()=>login(owner,models)),
    focus:value=>protect(()=>{fullScreen=!!value;engine?.focus(locked || fullScreen);refresh();}),
    packet:m=>protect(()=>{
      if (m.type==='yunzai:live' && epoch && m.epoch===epoch) {engine.event(m.event);refresh();}
      if (m.type==='yunzai:answer' && question && m.requestId===question.requestId) {
        clearTimeout(question.timeout);
        if (!m.error && workbench() && epoch) question.resolve(m.reply);
        else question.reject(Error('暂时无法获取回答，本地查询仍可用'));
        question=undefined;
      }
    }),
  };
}
