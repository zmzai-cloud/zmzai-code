// Real Electron / DSH processes, throwaway profiles, loopback fixtures only.
import { _electron } from 'playwright';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
const dir=await mkdtemp(join(tmpdir(),'zmzai-yunzai-'));
const model='yunzai-fixture', calls=[];
let question=false, expire=false;
const fixture=createServer(async(req,res)=>{
  let raw='';
  for await(const buf of req) raw+=buf;
  const json=value=>res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(value));
  if(req.url==='/api/login'){
    res.setHeader('Set-Cookie','muzhi_session=local; Path=/; HttpOnly');
    return json({ok:true});
  }
  if(req.url==='/api/me') return json({user:{id:'local-1',email:'local@example.invalid',name:'工作间'}});
  if(req.url==='/models')return json({models:[{model,maxInputTokens:64000}]});
  if(req.url==='/chat/completions'){
    const data=JSON.parse(raw);
    calls.push(data);
    if (expire) return res.writeHead(401).end();
    if(!data.stream)return json({choices:[{message:{content:'仅供参考'}}]});
    res.writeHead(200,{'content-type':'text/event-stream'});
    const wait=question && data.tools?.some(t=>t.function.name==='ask_user_question');
    if (wait) question=false;
    const tool={index:0,id:'test-question',type:'function',function:{name:'ask_user_question',arguments:JSON.stringify({
      questions:[{id:'pick',question:'请选择归档方式',options:[{label:'保留本地',description:'本机保存'},{label:'暂不保存',description:'不保存'}]}]
    })}};
    const part=wait?{role:'assistant',tool_calls:[tool]}:{role:'assistant',content:'这是本地验收答复。'};
    for(const [delta,finish_reason] of [[part,null],[{},wait?'tool_calls':'stop']]){
      res.write('data: '+JSON.stringify({model,object:'chat.completion.chunk',choices:[{delta,finish_reason,index:0}],usage:{prompt_tokens:50,completion_tokens:12,total_tokens:62}})+'\n\n');
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    return res.end('data: [DONE]\n\n');
  }
  res.writeHead(404).end();
});
await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+fixture.address().port;
const workspace=join(dir,'example');
await mkdir(workspace);
let app,page;
const output=process.env.YUNZAI_SCREENSHOTS;
async function capture(w,name){
  if(!output)return;
  await mkdir(output,{recursive:true});
  await w.waitForTimeout(220);
  await w.screenshot({path:join(output,name+'.png'),animations:'disabled'});
}
async function launch(){
  const env={...process.env,HOME:dir,AUTH_URL:url,BLOG_URL:url,RELAY_URL:url,RELAY_MODEL:model,ZMZAI_SESSION_EPHEMERAL:'1',
    ZMZAI_GO_SERVER:url,ZMZAI_WORKSPACE:workspace,ZMZAI_DSH_HOME:join(dir,'dsh'),ZMZAI_DESKTOP_HOME:join(dir,'desktop')};
  delete env.ZMZAI_CUSTOM_PROVIDERS;
  delete env.ELECTRON_RUN_AS_NODE;
  app=await _electron.launch({env, ...(process.env.PACKAGED_EXEC ? {executablePath:process.env.PACKAGED_EXEC} : {args:['.']})});
  app.on('window',w=>w.on('pageerror',e=>console.error('window error',e.message.slice(0,120))));
  page=await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>console.error(e.message.slice(0,180)));
  await page.locator('#email').fill('local@example.invalid');
  await page.locator('#password').fill('example-test-password');
  await page.locator('#submit').click();
  const next=page.getByRole('button',{name:'继续',exact:true}).first();
  await next.or(page.locator('[data-composer-input]').last()).first().waitFor({timeout:40000});
  if(!await next.isVisible())await next.waitFor({timeout:1700}).catch(()=>{});
  if(await next.isVisible())await next.click();
  await page.locator('[data-composer-input][contenteditable=true]').last().waitFor();
  await page.waitForTimeout(600);
}
const openWindow=async view=>{
  for (let i=0;i<150;i++){
    const w=app.windows().find(p=>p.url().endsWith('?view='+view));
    if (w) {
      await w.waitForFunction(()=>!!window.yunzai);
      return w;
    }
    await new Promise(r=>setTimeout(r,80));
  }
  throw Error('窗口未就绪 '+view);
};
const state=w=>w.evaluate(()=>window.yunzai.get());
async function until(w,ready){
  for(let i=0;i<100;i++){
    if(ready(await state(w))) return;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw Error('未收到预期的云崽状态');
}
const act=(w,action)=>w.evaluate(a=>window.yunzai.act(a),action);
// Optional macOS round-trip. Both ZIPs must be trusted local builds with
// ephemeral login support. The installer never targets /Applications here.
async function upgrade() {
  const { installLocal }=await import('../install-local.mjs');
  const { default:mac }=await import('../electron/mac-install.cjs');
  const { readFile,writeFile }=await import('node:fs/promises');
  const { execFileSync }=await import('node:child_process');
  const target=join(dir,mac.APP),profile=join(dir,'desktop');
  const base=process.env.YUNZAI_UPGRADE_FROM,source=process.env.YUNZAI_UPGRADE_TO;
  const appFile=name=>join(target,'Contents/Resources/app',name);
  const alert=join(profile,'task-alerts.json');
  const stop=async()=>{await app.close();app=null;};
  const check=async expected=>{
    assert.equal(JSON.parse(await readFile(appFile('package.json'))).version,expected);
    assert.ok((await readFile(appFile('desktop.mjs'),'utf8')).includes('ZMZAI_DESKTOP_HOME'));
    assert.ok((await readFile(appFile('muzhi-start.mjs'),'utf8')).includes('ZMZAI_SESSION_EPHEMERAL'));
    await launch();
  };
  const history=async()=>{
    const answer=page.getByText('这是本地验收答复。',{exact:true}).first();
    if (!await answer.isVisible()) await page.getByText(/隔离升级/).first().click();
    await answer.waitFor();
    assert.equal(JSON.parse(await readFile(alert)).failed,true);
  };
  process.env.PACKAGED_EXEC=join(target,'Contents/MacOS/ZMZAI Code');
  await installLocal({target,profile,source:base,version:'1.3.2'});
  await check('1.3.2');
  await page.evaluate(()=>window.zmzaiSettings.send('taskAlerts',{kind:'failed',enabled:true}));
  const editor=page.locator('[data-composer-input][contenteditable=true]').last();
  await editor.click();await page.keyboard.insertText('隔离升级');await editor.press('Enter');
  await page.getByText('这是本地验收答复。',{exact:true}).first().waitFor();
  await history();
  await stop();
  console.log('PASS 1.3.2 旧会话和通知设置已建立');
  const version='1.4.0-rc.5';
  await installLocal({target,profile,source,version,mode:'update'});
  await check(version);
  await history();
  assert.equal(app.windows().length,1);
  await page.locator('#zm-yunzai-invite button').last().click();
  const setting=await openWindow('settings');
  await setting.locator('[data-cmd=adopt]').click();
  const pet=await openWindow('pet');
  assert.equal((await state(pet)).growth.xp,0);
  await act(setting,{type:'settings',patch:{name:'升级小猫'}});
  await stop();
  console.log('PASS 1.4.0-rc.5 升级保留原会话和通知设置，领养不补历史账');
  const preference={temp:join(profile,'test-pref.tmp'),path:join(profile,'test-pref.json')};
  await writeFile(preference.temp,'{}');
  execFileSync('/bin/sh',['-c',mac.macInstallScript({root:target,profile,mode:'rollback',version:'1.3.2',preference})],
    {timeout:180000,env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin'}});
  await check('1.3.2');
  await history();
  assert.equal(app.windows().length,1);
  await stop();
  console.log('PASS 1.3.2 回滚后仍可打开旧会话');
  await installLocal({target,profile,source,version,mode:'update'});
  await check(version);
  await history();
  const again=await openWindow('pet');
  assert.equal((await state(again)).settings.name,'升级小猫');
  assert.equal((await state(again)).growth.xp,0);
  assert.equal(await page.locator('#zm-yunzai-invite').count(),0);
  console.log('PASS 恢复新版后保留领养状态、昵称和原会话');
}
async function workflow() {
  await launch();
  assert.equal(app.windows().length,1);
  assert.equal(calls.length,0);
  await page.locator('#zm-yunzai-invite').waitFor({timeout:4500});
  console.log('PASS 首次进入无额外模型调用与桌宠');
  await capture(page,'01-invite');
  await page.locator('#zm-yunzai-invite button').last().click();
  const settings=await openWindow('settings');
  await settings.locator('#yz-name').waitFor();
  const waitForArt=(w,selector)=>w.waitForFunction(selector=>{
    const canvases=document.querySelectorAll(selector);
    return canvases.length && [...canvases].every(c=>{
      const data=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let n=0;
      for(let i=3;i<data.length;i+=4) if(data[i]>160) n++;
      return n>c.width*c.height*0.035;
    });
  },selector,{timeout:5000});
  const series=async id=>{
    const button=settings.locator('[data-series='+id+']');
    if(['classic','anime'].includes(id) && await button.isHidden())
      await settings.locator('[data-more-series]').click();
    await button.click();
  };
  assert.equal(await settings.locator('[data-series=studio]').getAttribute('aria-pressed'),'true');
  assert.ok(await settings.locator('[data-series=classic]').isHidden());
  assert.ok(await settings.locator('[data-series=anime]').isHidden());
  assert.equal(await settings.locator('[data-partner]').count(),9);
  assert.equal(await settings.locator('[data-partner=studio-nimbus]').getAttribute('aria-pressed'),'true');
  assert.equal(await settings.locator('#yz-name').inputValue(),'Nimbus');
  await waitForArt(settings,'.ys-stage canvas, [data-partner] canvas');
  await capture(settings,'02-adopt');
  await settings.locator('[data-language]').click();
  assert.equal(await settings.locator('.yz-studio').getAttribute('lang'),'en');
  await capture(settings,'02-adopt-en');
  await settings.locator('[data-language]').click();
  assert.equal(await settings.locator('.yz-studio').getAttribute('lang'),'zh-CN');
  for(const group of ['pixel','wind','ink']){
    await series(group);
    assert.equal(await settings.locator('[data-partner]').count(),4);
    await waitForArt(settings,'[data-partner] canvas');
    await capture(settings,'02-'+group);
  }
  await series('classic');
  assert.equal(await settings.locator('[data-partner]').count(),12);
  await series('anime');
  assert.equal(await settings.locator('[data-partner]').count(),16);
  await settings.locator('[data-partner=sakura]').click();
  await capture(settings,'02-anime');
  await series('classic');
  await settings.locator('[data-partner=dragon]').click();
  await settings.locator('[data-mode=create]').click();
  await settings.locator('#yz-description').fill('薄荷绿的小龙，额头有星星');
  await settings.locator('[data-compose]').click();
  await settings.locator('[data-pose=working]').click();
  await settings.locator('#yz-name').fill('棉花');
  await capture(settings,'02-create');
  await settings.locator('[data-cmd=adopt]').click();
  let pet=await openWindow('pet');
  await pet.locator('canvas').waitFor();
  assert.equal((await state(pet)).settings.name,'棉花');
  assert.equal((await state(pet)).growth.xp,0);
  const original=(await state(pet)).companion;
  assert.equal(original.design.species,'dragon');
  assert.equal(original.design.mark,'star');
  for(const id of ['studio-nimbus','pixel-garden','wind-crane','ink-cat']){
    await settings.locator('[data-cmd=partners]').click();
    await series(id.split('-')[0]);
    await settings.locator('[data-partner='+id+']').click();
    await settings.locator('[data-save]').click();
    const kind=id.startsWith('studio-')?'original':'art';
    await until(pet,s=>s.companion.design[kind]===id);
    await waitForArt(pet,'#actor canvas');
    assert.equal((await state(settings)).creations.length,1);
    await capture(pet,'02-'+id);
  }
  await settings.locator('[data-cmd=partners]').click();
  await series('anime');
  await settings.locator('[data-partner=luna]').click();
  await settings.locator('[data-save]').click();
  await until(pet,s=>s.companion.id==='luna' && s.companion.design.style==='anime');
  await capture(pet,'02-mage');
  await settings.locator('[data-cmd=partners]').click();
  await settings.locator('[data-mode=import]').click();
  const picture=await settings.evaluate(()=>{
    const c=document.createElement('canvas');c.width=160;c.height=160;
    const ctx=c.getContext('2d');
    ctx.fillStyle='#ea8c40';ctx.beginPath();ctx.arc(80,80,57,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#28375c';ctx.fillRect(54,65,9,15);ctx.fillRect(97,65,9,15);
    ctx.lineWidth=4;ctx.strokeStyle='#28375c';ctx.beginPath();ctx.arc(80,86,15,0,Math.PI);ctx.stroke();
    return c.toDataURL().split(',')[1];
  });
  await settings.locator('input[type=file]').setInputFiles({name:'小橘.png',mimeType:'image/png',buffer:Buffer.from(picture,'base64')});
  await settings.locator('[data-pose=waiting]').click();
  await settings.getByText(/已识别透明图片/).waitFor();
  await capture(settings,'02-import');
  await settings.locator('[data-save]').click();
  await until(pet,s=>!!s.companion.design.sprite);
  await pet.waitForFunction(()=>{
    const c=document.querySelector('#actor canvas');
    const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    for (let i=0;i<pixels.length;i+=4) if (pixels[i]===234&&pixels[i+1]===140&&pixels[i+2]===64) return true;
    return false;
  },null,{timeout:5000});
  await capture(pet,'04-imported');
  await settings.locator('[data-cmd=partners]').click();
  await settings.locator('[data-partner="'+original.id+'"]').click();
  await settings.locator('[data-save]').click();
  await until(pet,s=>s.companion.id===original.id);
  assert.equal((await state(settings)).creations.length,2);
  assert.equal(calls.length,0);
  console.log('PASS 9 款原创、12 款原画、12 款经典、16 款日漫、中英切换、文字搭配、透明图导入与同步，未调用模型');
  assert.match(await settings.locator('[data-cmd=partners]').evaluate(b=>b.parentNode.textContent),/内置 49 款/);
  await capture(settings,'03-settings');
  await capture(pet,'04-pet');
  for(const width of [144,270,190]) {
    await settings.locator('[data-cmd=size][data-id="'+width+'"]').click();
    await until(pet,s=>s.settings.size===width);
    await pet.waitForFunction(n=>window.innerWidth===n,width);
    if (width!==190) await capture(pet,'04-pet-'+width);
  }
  await settings.locator('[data-cmd=hide]').click();
  await until(settings,s=>s.settings.hidden);
  await settings.locator('[data-cmd=hide]').click();
  pet=await openWindow('pet');
  await pet.locator('canvas').waitFor();
  await page.bringToFront();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('zmzai-open-settings',{detail:'yunzai'})));
  const manage=page.getByRole('button',{name:'管理云崽'});
  await manage.waitFor();
  await capture(page,'03-workbench');
  await manage.click();
  assert.equal(await openWindow('settings'),settings);
  await page.bringToFront();
  await page.keyboard.press('Escape');
  await manage.waitFor({state:'hidden'});
  console.log('PASS 工作台设置入口、三档尺寸、隐藏和重新显示');
  await act(settings,{type:'open',view:'panel',tab:'tasks'});
  const panel=await openWindow('panel');
  await until(panel,s=>s.assistant.authorized);
  console.log('PASS 领养、透明桌宠、独立面板、账号隔离');
  const editor=page.locator('[data-composer-input]').last();
  await page.bringToFront();
  await editor.click();
  await page.keyboard.insertText('请用一句话说明验收结果');
  await editor.press('Enter');
  await page.getByText('这是本地验收答复。',{exact:true}).first().waitFor();
  await until(panel,s=>s.growth.xp>0);
  const settled=await state(panel);
  assert.equal(settled.growth.xp,8);
  assert.equal(settled.growth.stars,1);
  assert.equal(settled.tasks.length,1);
  assert.equal(settled.tasks[0].status,'done');
  console.log('PASS 真实 DSH 执行一轮获得 8 点 1 星');
  await act(panel,{type:'open',view:'panel',tab:'growth'});
  await capture(panel,'05-growth');
  await act(panel,{type:'open',view:'panel',tab:'tasks'});
  await act(panel,{type:'growth',action:{type:'feed',expectedFed:0,count:1}});
  await act(panel,{type:'open',view:'home'});
  const home=await openWindow('home');
  assert.equal((await state(home)).growth.fed,1);
  await act(home,{type:'assistant',action:{type:'add',project:settled.tasks[0].project,title:'交接测试包'}});
  assert.ok((await state(panel)).assistant.todos.some(t=>t.title==='交接测试包'));
  await act(panel,{type:'open',view:'quick'});
  const quick=await openWindow('quick');
  assert.equal((await state(quick)).growth.stars,0);
  await capture(quick,'06-quick');await capture(home,'07-home');await capture(panel,'08-panel');
  console.log('PASS 喂星、小屋、浮窗与助理面板同步');
  await editor.click();
  await page.keyboard.insertText('已有输入');
  const n=calls.length;
  await panel.evaluate(id=>window.yunzai.draft({id,text:'检查结果',position:'append'}),settled.tasks[0].id);
  assert.match(await editor.innerText(),/已有输入[\s\S]*检查结果/);
  assert.equal(calls.length,n);
  console.log('PASS 草稿回填保留原文且不自动发送');
  await act(panel,{type:'assistant',action:{type:'ai',enabled:true}});
  const answer=await panel.evaluate(model=>window.yunzai.ask({model,channel:'zmzai-relay',confirmed:true,crossConfirmed:true,prompt:'请给出一个小建议',snippets:[]}),model);
  assert.equal(answer.text,'仅供参考');
  assert.equal(calls.length,n+1);
  console.log('PASS 一次授权的本地模拟问答');
  await app.close();app=null;
  await launch();
  const restored=await openWindow('pet');
  assert.equal((await state(restored)).growth.fed,1);
  assert.deepEqual((await state(restored)).companion,original);
  assert.equal((await state(restored)).growth.xp,8);
  await act(restored,{type:'open',view:'settings'});
  const again=await openWindow('settings');
  assert.equal(calls.length,n+1);
  await act(again,{type:'open',view:'panel',tab:'tasks'});
  const pa=await openWindow('panel');
  const editor2=page.locator('[data-composer-input]').last();
  await page.bringToFront();await editor2.click();
  await editor2.fill('请我选择归档方式');await editor2.press('End');await editor2.press('Space');
  question=true;
  await page.getByRole('button',{name:'发送消息'}).first().click();
  const card=page.locator('[data-question-key]').last();
  await card.waitFor();
  await until(pa,s=>s.status==='waiting');
  const waiting=await state(pa);
  assert.equal(waiting.growth.xp,8);
  await capture(pa,'09-pending-panel');await capture(restored,'10-pending-pet');
  await pa.bringToFront();
  const main=await app.browserWindow(page);
  await main.evaluate(w=>w.minimize());
  await page.waitForTimeout(460);
  assert.equal(await main.evaluate(w=>w.isMinimized()),true);
  assert.equal((await state(restored)).bubbleTarget,waiting.leadId);
  await restored.locator('#say').click({timeout:3000});
  for(let i=0;i<30 && await main.evaluate(w=>w.isMinimized());i++)await page.waitForTimeout(70);
  assert.equal(await main.evaluate(w=>w.isMinimized()),false);
  await card.waitFor();
  console.log('PASS 主窗口最小化，点击桌宠气泡恢复并定位');
  await capture(page,'11-return');
  await card.getByText('保留本地',{exact:true}).first().click();
  await page.waitForTimeout(300);
  if(await card.isVisible())await page.keyboard.press('Enter');
  await until(pa,s=>s.growth.xp===10);
  await assert.rejects(act(pa,{type:'locate',id:waiting.leadId}));
  console.log('PASS 真实 DSH 等待问题、回到原会话、答复、失效入口撤回');
  expire=true;
  await pa.evaluate(model=>window.yunzai.ask({model,channel:'zmzai-relay',confirmed:true,crossConfirmed:true,prompt:'模拟过期',snippets:[]}),model).catch(()=>{});
  for(let i=0;i<60&&!app.windows().some(w=>w!==page && w.url().startsWith('http://'));i++)await page.waitForTimeout(100);
  const login=app.windows().find(w=>w!==page && w.url().startsWith('http://'));
  assert.ok(login,'没有出现重新登录窗口');
  await login.close();
  await act(restored,{type:'open',view:'settings'});
  const offline=await openWindow('settings');
  await act(offline,{type:'settings',patch:{size:144}});
  await page.waitForTimeout(450);
  const suspended=await state(offline);
  assert.equal(suspended.assistant.authorized,false);
  assert.equal(suspended.assistant.todos.length,0);
  assert.equal(suspended.growth.xp,10);
  console.log('PASS 登录失效和关闭登录弹框后不泄露私有任务，仍可本地互动');
  await act(offline,{type:'enable',enabled:false});
  await page.waitForTimeout(350);
  assert.ok(!app.windows().some(p=>p.url().endsWith('?view=pet')));
  assert.equal(await page.locator('#zm-yunzai-invite').count(),0);
  console.log('PASS 重启恢复，不回填旧账，停用后清理桌宠');
}
try {
  if (process.env.YUNZAI_UPGRADE_FROM && process.env.YUNZAI_UPGRADE_TO) await upgrade();
  else await workflow();
} catch (e) {
  if (page && !page.isClosed()) await capture(page,'failure');
  console.log('fixture',calls.length,question);
  if (page && !page.isClosed()) console.log('工作台弹窗',await page.locator('[role=dialog]').allTextContents().catch(()=>[]));
  const w=app?.windows().find(p=>p.url().endsWith('?view=panel'));
  if (w) {const s=await state(w).catch(()=>null); console.log('status',s?.status,s?.growth.xp,s?.tasks.map(t=>t.status));}
  throw e;
} finally {
  await app?.close().catch(()=>{});
  fixture.closeAllConnections();
  fixture.close();
  await rm(dir,{recursive:true,force:true,maxRetries:5});
}
