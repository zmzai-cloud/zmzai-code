import { createHash } from 'node:crypto';
import { changeCompanion, companionView, renameCompanion } from './library.mjs';
import { createGrowth, growthView, settle, interact, roundKey } from './growth.mjs';
import { createHome, homeView, decorate } from './home.mjs';
import { createAssistant, assistantAction, assistantView, tickAssistant, bookmarkTime } from './assistant.mjs';

const minute = 60_000, week = 7 * 24 * 60 * minute;
const order = ['waiting','failed','delivered','passed','working','review','done','stopped'];
const labels = { approval:'有一项等你点头', question:'有个问题等你回答', 'plan-review':'有份方案等你确认',
  failed:'有一项测试失败了', review:'有一项还要核对', passed:'这轮测试通过啦', delivered:'收到一份交付啦',
  done:'这一轮忙完了', stopped:'电脑合上啦', working:'一起开工啦' };
const dayOf = t => {
  const d=new Date(t);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
};
const key = (...values)=>createHash('sha256').update(JSON.stringify(values)).digest('base64url');
const short = (text,max)=>Array.from(new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(text),v=>v.segment).slice(0,max).join('');

export function createProfile() {
  return {invited:false,adopted:false,enabled:false,companionId:'cloud',creations:[],settings:{
    name:'云崽',size:190,position:null,hidden:false,bubbles:true,reducedMotion:false,quietUntil:0,
    focus:false,focusProject:'',focusUntil:0,mutedProjects:[],shortcut:'',
  }, growth:createGrowth(),home:createHome(),assistant:createAssistant(),refs:[],lastOrdinary:0,companionDay:'',count:0};
}

export function visibleBounds(area,size,position) {
  const width=size, height=Math.round(size*260/320)+78;
  const clamp=(n,a,b)=>Math.round(Math.max(a,Math.min(b,n)));
  return {width,height,x:clamp(position?.x ?? area.x+area.width-width-20,area.x,area.x+area.width-width),
    y:clamp(position?.y ?? area.y+area.height-height-20,area.y,area.y+area.height-height)};
}

// Electron can register ordinary editing keys globally even if another app
// uses them locally. Accept only the exact combinations offered in Settings.
export function isPanelShortcut(value) {
  return typeof value==='string' && /^Control\+Alt\+Shift\+[A-Z]$/.test(value);
}

function preferences(profile,patch,projects) {
  const settings=profile.settings;
  if (!patch || typeof patch!=='object') throw Error('设置无效');
  for (const [k,v] of Object.entries(patch)) {
    if (['hidden','focus','bubbles','reducedMotion'].includes(k) && typeof v==='boolean') settings[k]=v;
    else if (k==='size' && [144,190,270].includes(v)) settings.size=v;
    else if (['quietUntil','focusUntil'].includes(k) && Number.isSafeInteger(v) && v>=0) settings[k]=v;
    else if (k==='name' && typeof v==='string') renameCompanion(profile,v);
    else if (k==='focusProject' && (v==='' || projects.some(p=>p.id===v))) settings[k]=v;
    else if (k==='mutedProjects' && Array.isArray(v)) settings[k]=projects.filter(p=>v.includes(p.id)).map(p=>p.id);
    else if (k==='shortcut' && (v==='' || isPanelShortcut(v))) settings[k]=v;
    else throw Error('请检查云崽设置或快捷键');
  }
}

// One engine per signed-in desktop identity. Live work is never accepted from
// the window. The catalog only supplies currently accessible navigation targets.
export function createEngine(store,{clock=Date.now,models=[],systemAlert=()=>false,hasSprite}={}) {
  let available=false, projects=[], selected='', rows=new Map(), effect, bubble, lastActive=clock(), focus=false;
  const work=new Map(), pending=new Map(), requests=new Map(), deliveries=new Set();
  let dueAt=0, nextTick=0,serial=0,held=false;
  const timezone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  function enabled(){return store.read().enabled;}
  function silent(project) {
    const s=store.read().settings;
    return focus || !s.bubbles || s.hidden || s.focus || s.quietUntil>clock() || s.mutedProjects.includes(project)
      || (s.focusUntil>clock() && (!s.focusProject || s.focusProject!==project));
  }
  function speak(text,project='',id='',priority=0,tab='tasks') {
    if (!text || silent(project) || (bubble?.until>clock() && bubble.priority>priority)) return;
    const request=requests.get(id);
    const target=id && (request ? key(project,id,work.get(id)?.round.roundId ?? String(rows.get(id)?.turn||0),request.key)
      : store.read().refs.find(t=>t.sessionId===id && t.project===project)?.id);
    bubble={text:short(text,24),project,id,priority,target,tab,until:clock()+6000};
  }
  function clear() {
    available=false; rows.clear(); projects=[]; selected='';
    work.clear(); pending.clear(); requests.clear(); deliveries.clear(); dueAt=nextTick=0;
    bubble=effect=undefined; held=false;
  }
  function tasks(data=store.read()) {
    if (!available || !data.enabled) return [];
    const current=new Map();
    const result=[];
    for (const [sessionId,r] of rows) {
      const request=requests.get(sessionId), live=work.get(sessionId);
      if (!request && !live) continue;
      const turn=live?.round.roundId ?? String(r.turn||0);
      current.set(sessionId,turn);
      result.push({sessionId,roundId:turn,status:request?'waiting':'working',at:request?.at||live.at,
        requestId:request?.key||'',kind:request?.kind,id:key(r.project,sessionId,turn,request?.key||'')});
    }
    for (const ref of data.refs) {
      const r=rows.get(ref.sessionId);
      if (!r || ref.project!==r.project || (current.has(ref.sessionId) && ref.status!=='delivered')) continue;
      if (ref.status!=='delivered' && r.turn && r.turn>Number(ref.roundId)) continue;
      if (clock()-bookmarkTime(data.assistant,ref)>=week) continue;
      result.push(ref);
    }
    const names=new Map(projects.map(p=>[p.id,p.name]));
    return result.map(t=>{
      const r=rows.get(t.sessionId);
      return {...t,title:r.title,project:r.project,projectName:names.get(r.project)};
    }).sort((a,b)=>order.indexOf(a.status)-order.indexOf(b.status) || b.at-a.at);
  }
  function context(data=store.read(),growth=growthView(data.growth,clock())) {
    return {now:clock(),day:dayOf(clock()),timezone,models,projects,project:selected||projects[0]?.id,
      tasks:tasks(data),authorized:available&&data.enabled,settings:data.settings,growth};
  }
  function catalog(input) {
    if (!enabled() || !Array.isArray(input?.rows) || !Array.isArray(input.projects)) return;
    const names=new Map();
    for (const p of input.projects) if (typeof p?.id==='string' && p.id && typeof p.name==='string') names.set(p.id,p.name.slice(0,200));
    names.set('ungrouped','未分组');
    projects=[...names].map(([id,name])=>({id,name}));
    const next=new Map();
    for (const r of input.rows) {
      if (!r || typeof r.sessionId!=='string' || !r.sessionId || r.sessionId.length>128 || !names.has(r.project)) continue;
      const id=r.sessionId;
      const row={project:r.project,title:typeof r.title==='string'?r.title.slice(0,180):'未命名会话',turn:Number.isSafeInteger(r.turn)?r.turn:0};
      next.set(id,row);
      if (['approval','question','plan-review'].includes(r.kind) && typeof r.requestId==='string' && r.requestId) {
        if (requests.get(id)?.key!==r.requestId && (available || work.has(id))) {
          requests.set(id,{key:r.requestId,kind:r.kind,at:clock()});
          if (!systemAlert(r.kind,id)) speak(labels[r.kind],r.project,id,3);
        }
      } else if (requests.delete(id) && bubble?.id===id) bubble=undefined;
    }
    selected=next.get(input.selected)?.project || (names.has(input.project)?input.project:'');
    for (const id of rows.keys()) if (!next.has(id) || rows.get(id).project!==next.get(id).project) {
      work.delete(id); requests.delete(id); for (const [k,p] of pending) if (p.round.sessionId===id) pending.delete(k);
      deliveries.delete(id);
      if (bubble?.id===id) bubble=undefined;
    }
    rows=next;
    available=true;
    for (const [k,packet] of pending) if (rows.has(packet.round.sessionId)) {pending.delete(k);event(packet,true);}
    if (store.read().refs.some(t=>!rows.has(t.sessionId)||rows.get(t.sessionId).project!==t.project)) {
      store.update(d=>{d.refs=d.refs.filter(t=>rows.get(t.sessionId)?.project===t.project);});
    }
    if (!nextTick) tick();
  }
  function event(packet,buffered=false) {
    if (!enabled() || !packet?.round) return;
    const {round,at,final,status}=packet;
    const {sessionId:id,roundId}=round;
    const row=rows.get(id);
    if (!row) {
      // A new session can emit a complete short answer before its first catalog update.
      const k=roundKey(round);
      if (pending.get(k)?.final && !final) return;
      if (!pending.has(k) && pending.size>=512) pending.delete(pending.keys().next().value);
      pending.set(k,packet);
      return;
    }
    const old=work.get(id);
    const prior=old && Number(old.round.roundId)>Number(roundId) || row.turn>Number(roundId);
    if (prior) {
      // A late receipt must never retire or change the pose of a later turn.
      if (final && (buffered || store.read().growth.roundDays[roundKey(round)]))
        store.update(d=>settle(d.growth,round));
      return;
    }
    if (!final) {
      if (old?.round.roundId!==roundId) {
        deliveries.delete(id);
        if (bubble?.id===id) bubble=undefined;
        lastActive=clock();
      }
      work.set(id,packet);
      const total=new Set([...work.keys()].map(k=>rows.get(k)?.project)).size;
      for (const w of work.values()) w.parallelProjects=Math.max(total,w.parallelProjects||0);
      return;
    }
    const existing=store.read().refs.find(v=>v.sessionId===id&&v.roundId===roundId);
    const ref={id:key(row.project,id,roundId,''),sessionId:id,project:row.project,roundId,status,at};
    const changed=store.update(d=>{
      const fixed=round.passed && d.refs.some(t=>t.sessionId===id&&t.status==='failed');
      const r=settle(d.growth,{...round,parallelProjects:old?.parallelProjects||1,fixed});
      if (existing && !r.changed) return false;
      d.refs=d.refs.filter(v=>clock()-bookmarkTime(d.assistant,v)<week && (v.sessionId!==id || (v.status==='delivered'&&v.roundId!==roundId)));
      d.refs.unshift(ref);
      return true;
    });
    work.delete(id);
    requests.delete(id);
    if (!changed) return;
    lastActive=clock();
    if (bubble?.id===id) bubble=undefined;
    if (silent(row.project) || systemAlert(status,id)) return;
    if (status==='delivered') {
      deliveries.add(id);
      dueAt ||= clock()+5000;
    } else if (['passed','failed','review'].includes(status)) speak(labels[status],row.project,id,2);
    else if (status==='done' && clock()-store.read().lastOrdinary>=30*minute) {
      speak(labels.done,row.project,id);
      store.update(d=>{d.lastOrdinary=clock();});
    }
  }
  function tick() {
    if (!enabled()) return;
    const now=clock();
    if (dueAt && now>=dueAt) {
      const ids=[...deliveries].filter(id=>rows.has(id)&&!silent(rows.get(id).project));
      if (ids.length) speak(ids.length===1?labels.delivered:'收到 '+ids.length+' 份交付啦',rows.get(ids[0]).project,ids.length===1?ids[0]:'',2);
      deliveries.clear();dueAt=0;
    }
    if (available && now>=nextTick) {
      nextTick=now+30_000;
      const response=store.update(d=>{
        d.refs=d.refs.filter(r=>now-bookmarkTime(d.assistant,r)<week);
        return tickAssistant(d.assistant,context(d));
      });
      if (response.bubble) speak(response.bubble,response.due[0]?.project||response.morning[0]?.project,'',1,response.due.length?'calendar':'tasks');
      const live=[...work.values()].find(w=>w.elapsed+(w.since===null?0:now-w.since)>=30*minute);
      const state=store.read();
      if (live && !requests.size && !response.bubble && now-state.lastOrdinary>=30*minute &&
        (state.companionDay!==dayOf(now)||state.count<3) && !silent(rows.get(live.round.sessionId)?.project)) {
        const person=state.growth.personality?.main;
        speak(({爱钻研:'这页先夹好，歇一会儿？',念旧:'我陪你休息一会儿吧',机灵:'起来活动一下，我帮你看着',爱献宝:'给你泡了一杯虚拟咖啡'})[person]||'一起伸个懒腰吧',rows.get(live.round.sessionId).project);
        store.update(d=>{d.count=d.companionDay===dayOf(now)?d.count+1:1; d.companionDay=dayOf(now); d.lastOrdinary=now;});
      }
    }
  }
  function snapshot(view) {
    const data=store.read(),now=clock();
    const growth=growthView(data.growth,now);
    const ctx=context(data,growth);
    const active=ctx.tasks.filter(t=>t.status==='waiting'||t.status==='working'||now-t.at<(t.status==='failed'?10*minute:16000));
    const first=active[0];
    const running=active.filter(t=>t.status==='working').length;
    let ms=0;
    for (const w of work.values()) ms=Math.max(ms,w.elapsed+(w.since===null || requests.has(w.round.sessionId)?0:now-w.since));
    const status=first?.status || (now-lastActive>=10*minute?'sleep':'idle');
    const actions=active.filter(t=>['waiting','failed','delivered','review','passed'].includes(t.status));
    const showing=bubble && (held||bubble.until>now) && !silent(bubble.project) ? bubble : null;
    const snap={now,companion:companionView(data),enabled:data.enabled,invited:data.invited,adopted:data.adopted,settings:{...data.settings},growth,
      minutes:Math.floor(ms/minute),running,status,leadId:actions.length===1?actions[0].id:'',effect,
      bubble:showing?.text||'',bubbleTab:showing?.tab||'',
      bubbleTarget:showing?.target && ctx.tasks.some(t=>t.id===showing.target)?showing.target:''};
    if (view==='settings') snap.creations=data.creations ?? [];
    if (view==='pet') {
      delete snap.settings.mutedProjects;
      delete snap.settings.focusProject;
      return snap;
    }
    return {...snap,home:homeView(data.home,growth),assistant:assistantView(data.assistant,ctx),projects,tasks:ctx.tasks};
  }
  function locate(id) {
    const target=tasks().find(t=>t.id===id);
    if (!target) throw Error('任务已变化，请刷新后重新选择');
    return {sessionId:target.sessionId,requestId:target.requestId||'',turn:rows.get(target.sessionId).turn};
  }
  function act(a) {
    const result=store.update(d=>{
      if (a.type==='skip' && !d.adopted) { d.invited=true;return; }
      if (a.type==='adopt' && !d.adopted) {
        if (a.companionId!==undefined && a.design!==undefined) throw Error('请选择一种伙伴来源');
        changeCompanion(d,a.design!==undefined
          ? {type:'create',design:a.design,name:a.name}
          : {type:'choose',id:a.companionId===undefined?'cloud':a.companionId,name:a.name},hasSprite);
        d.enabled=d.adopted=d.invited=true;
        return;
      }
      if (a.type==='enable' && d.adopted && typeof a.enabled==='boolean') {
        d.enabled=a.enabled;
        return;
      }
      if (!d.enabled) throw Error('请先开启云崽');
      switch (a.type) {
        case 'reset':d.settings.position=null;d.settings.hidden=false;return;
        case 'settings':return preferences(d,a.patch,projects);
        case 'companion':return changeCompanion(d,a.action,hasSprite);
        case 'growth':case 'pet': {
          const outcome=interact(d.growth,a.type==='pet'?{type:'pet'}:a.action,clock());
          if (a.action?.type==='feed' && !outcome.changed) throw Error('星星余额已变化，请再确认一次');
          return outcome;
        }
        case 'home':return decorate(d.home,a.action,growthView(d.growth,clock()));
        case 'assistant':return assistantAction(d.assistant,a.action,context(d));
        default:throw Error('无法执行这项操作');
      }
    });
    if (!enabled()) clear();
    if (a.type==='settings') {
      if (bubble && silent(bubble.project)) bubble=undefined;
      deliveries.clear();dueAt=0;
    }
    if (result?.motion) {
      lastActive=clock();
      effect={id:++serial,action:result.motion};
      if (result.motion==='pet' && !requests.size) speak(({爱钻研:'等一下，眼镜歪啦',念旧:'嗯，还是这里最舒服',机灵:'嘿嘿，抓不到我吧',爱献宝:'送你一朵小花'})[store.read().growth.personality?.main]||'我在呢');
    }
    return result;
  }
  return {catalog,event,tick,act,locate,snapshot,context,clear,enabled,
    hold(value){held=value && bubble?.until>clock();if (!value && bubble && clock()>=bubble.until) bubble=undefined;},
    focus(value){focus=value;if(value){bubble=undefined; deliveries.clear();dueAt=0;}},
    wakeIn(){return Math.max(50,Math.min(30_000,(nextTick||Infinity)-clock(),(dueAt||Infinity)-clock(),(!held&&bubble?.until>clock()?bubble.until:Infinity)-clock()));}};
}
