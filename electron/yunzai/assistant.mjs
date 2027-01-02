// Only explicit personal notes are stored. Work items are re-derived from the
// current account's live, eligible task references on every read.
import { randomUUID } from 'node:crypto';

const DAY = 86400000;
const statusNames = {
  waiting:'等我处理', working:'正在执行', feedback:'等待反馈', failed:'遇到阻塞',
  done:'已经完成', paused:'暂时搁置', delivered:'已交付', passed:'验证通过',
  stopped:'已停止', review:'待核对',
};
const actions = {
  waiting:'回到原会话处理', working:'查看当前进度', failed:'排查后再验证',
  delivered:'查看交付记录', passed:'查看验证依据', done:'查看结果', review:'核对原始记录', stopped:'查看停留位置',
};
const habits = {
  schedule:'待办优先显示提醒时间', handoff:'交接时分开记录反馈和复验', review:'回顾时先看待核对项',
};

export function createAssistant() {
  return {
    id:randomUUID(), selected:'', todos:[], watches:[], memories:[], forgotten:[],
    bookmarks:[], memoryEpoch:randomUUID(), memoryPaused:false, suggestions:true,
    habits:[], suggestion:null, suggestedAt:null, aiEnabled:false,
    morningDay:'', morningIds:[],
  };
}

function check(allowed, message='这条记录已失效，请重新选择') {
  if (!allowed) throw new Error(message);
}
function text(value, max=100) {
  const s = typeof value==='string' ? value.trim() : '';
  check(s && [...s].length<=max && !/[\x00-\x1f\x7f]/.test(s), '请用一行简短文字描述');
  check(!/(?:\bbearer\s+|\bsk-[\w-]{12,}|gh[pousr]_\w+|-----BEGIN |(?:key|password|token|cookie|secret|密码|凭据|密钥|口令|令牌|验证码)\s*[:=：]|https?:\/\/[^/ ]+@)/i.test(s), '请勿记录凭据、令牌或日志');
  return s;
}
function preference(value, expires) {
  const s=text(value,80);
  check(!/(?:允许|可直接|授权|自动|无需确认|同意).*(?:发布|发包|提交|运行|执行|付款|扣费|发送|安装|测试|评测)|(?:付费|预算|额度|凭据|生产环境|staging|审批|授权)/i.test(s), '操作授权和费用不能作为工作偏好');
  check(expires || !/(?:本次|这次|本版|这版|此次|本周|本月|今天|本轮|本次)/.test(s), '临时分工请设置截止时间，或改记为待办');
  return s;
}
function deadline(value, now) {
  if (value==null) return null;
  check(Number.isSafeInteger(value) && value>now && value<now+3650*DAY, '请选择将来十年内的时间');
  return value;
}
function projectOf(ctx, id) {
  const project = ctx.projects.find(p=>p.id===id);
  check(project, '项目不可用，请重新选择');
  return project.id;
}

function distinctNames(rows,field,group) {
  const buckets=new Map();
  for(const row of rows) {
    const key=JSON.stringify([group(row),row[field]]);
    if(!buckets.has(key)) buckets.set(key,[]);
    buckets.get(key).push(row);
  }
  for (const list of buckets.values()) if(list.length>1) {
    list.sort((a,b)=>a.id.localeCompare(b.id));
    list.forEach((row,i)=>{row[field]+=' · '+(i+1)});
  }
  return rows;
}

function projectList(ctx) {
  return distinctNames(ctx.projects.map(({id,name})=>({id,name})),'name',()=>null);
}

function taskRows(state, ctx) {
  const projects = new Map(projectList(ctx).map(p=>[p.id,p.name]));
  const positions = new Map(state.bookmarks.map(b=>[b.id,b]));
  const sources = new Map();
  for (const t of ctx.tasks) {
    if (!projects.has(t.project) || !Object.hasOwn(actions,t.status)) continue;
    const id='source:'+t.id;
    const tag=positions.get(id);
    const last=Math.max(t.at||0,tag?.last||0);
    if (tag?.dismissed || (t.status==='delivered' && ctx.now-last>=7*DAY)) continue;
    const row={
      id, project:t.project, projectName:projects.get(t.project), title:t.title||'未命名会话',
      status:t.status, at:t.at, sourceId:t.id, personal:false, muted:tag?.muted===true,
      owner:t.status==='waiting'?'我':'原会话', next:actions[t.status],
      statusName:statusNames[t.status], source:({approval:'请求授权',question:'问题待答','plan-review':'方案确认'})[t.kind]||'会话状态',
    };
    sources.set(id,row);
  }
  const items = state.todos.filter(t=>projects.has(t.project)).map(t=>{
    const next={waiting:'由我处理',working:'继续跟进',feedback:'等待有来源的回信',failed:'排查阻塞',paused:'可随时恢复',done:'可撤销标记'};
    const link=sources.get('source:'+t.sourceId);
    const {undo,...fields}=t;
    return {
      ...fields, canUndo:!!undo, sourceId:link?.project===t.project ? link.sourceId : '',
      projectName:projects.get(t.project), personal:true, next:next[t.status], statusName:statusNames[t.status],
      owner:t.status==='feedback'?'对方':t.status==='paused'?'暂缓':'我',
      source:t.managed?'管家核对':t.reply?'本人补充反馈':'本人记录',
    };
  });
  return distinctNames([...sources.values(), ...items],'title',t=>t.project).sort((a,b)=>priority(a)-priority(b) ||
    (a.due||Infinity)-(b.due||Infinity) || b.at-a.at);
}
function priority(t) {
  if (['done','paused','passed','stopped'].includes(t.status)) return 5;
  if (!t.personal && t.status==='waiting') return 0;
  if (t.due) return 1;
  if (['failed','review'].includes(t.status)) return 2;
  if (t.status==='delivered') return 4;
  return 3;
}

export function assistantView(state,ctx) {
  const authorized=ctx.authorized===true;
  const projects=authorized ? projectList(ctx) : [];
  const valid=id=>authorized && (id===null || projects.some(p=>p.id===id));
  const todos=authorized ? taskRows(state,ctx) : [];
  const memories=state.memories.filter(m=>valid(m.project) && (!m.expires || m.expires>ctx.now));
  const preferences=memories.filter(m=>!state.memoryPaused && !m.skip && (m.project===null || m.project===ctx.project));
  const active=items=>items.filter(t=>!['paused','done'].includes(t.status));
  const aiEnabled=authorized && state.aiEnabled;
  return {
    authorized, id:authorized?state.id:'', projects, project:valid(ctx.project)?ctx.project:projects[0]?.id,
    todos, selected:todos.find(t=>t.id===state.selected)?.id||todos[0]?.id||'',
    reminders:active(todos).filter(t=>t.due).sort((a,b)=>a.due-b.due),
    morning:state.morningDay===ctx.day?active(todos).filter(t=>state.morningIds.includes(t.id)&&priority(t)<4):[],
    inbox:todos.filter(t=>t.reply || t.status==='delivered').sort((a,b)=>b.at-a.at),
    watches:state.watches.filter(w=>valid(w.project)).map(({seen,...w})=>w),
    memories, preferences, memoryPaused:state.memoryPaused, suggestions:state.suggestions,
    suggestion:state.suggestion && valid(state.suggestion.project) ? state.suggestion : null,
    aiEnabled, models:aiEnabled ? (ctx.models||[]).map(({model,channel,crossChannel})=>({model,channel,crossChannel})) : [],
    timezone:ctx.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
    today:ctx.day,
  };
}

function noteHabit(state,ctx,project,kind) {
  if (state.memoryPaused || !state.suggestions) return;
  let h=state.habits.find(r=>r.kind===kind && r.project===project);
  if (!h) {
    h={kind,project,days:[]};
    state.habits.push(h);
  }
  if (!h.closed && !h.days.includes(ctx.day) && h.days.length<3) h.days.push(ctx.day);
}
function remember(state,ctx,{id,project,expires,text:value},source='主动记录') {
  const old=state.memories.find(m=>m.id===id);
  if (id) check(old && (old.project===null || projectOf(ctx,old.project)) && (!old.expires||old.expires>ctx.now));
  const until=deadline(expires,ctx.now);
  const fields={text:preference(value,until), project:project===null ? null : projectOf(ctx,project??ctx.project),
    expires:until, at:ctx.now, usedAt:null, skip:false, source};
  if (old) Object.assign(old,fields);
  else state.memories.push({id:randomUUID(), created:ctx.now, ...fields});
  state.memoryEpoch=randomUUID();
}
function forget(state,ctx,a) {
  if (a.id) {
    const m=state.memories.find(m=>m.id===a.id);
    check(m && (m.project===null || projectOf(ctx,m.project)));
    state.memories=state.memories.filter(r=>r.id!==a.id);
  } else {
    const project=projectOf(ctx,a.project);
    state.memories=state.memories.filter(m=>m.project!==project);
    state.habits=state.habits.filter(h=>h.project!==project);
    if(state.suggestion?.project===project) state.suggestion=null;
    for (const t of ctx.tasks.filter(t=>t.project===project && ['delivered','review','stopped'].includes(t.status))) {
      bookmark(state,t).dismissed=true;
    }
  }
  state.memoryEpoch=randomUUID();
}

function bookmark(state,t) {
  const id='source:'+t.id;
  let b=state.bookmarks.find(r=>r.id===id);
  if (!b) {
    b={id,project:t.project,at:t.at};
    state.bookmarks.push(b);
  }
  return b;
}
function personal(state,ctx,id) {
  const t=state.todos.find(t=>t.id===id);
  check(t,'只能修改个人待办，请回原会话处理任务');
  projectOf(ctx,t.project);
  return t;
}
function add(state,ctx,a) {
  const project=projectOf(ctx,a.project??ctx.project);
  if (a.sourceId) check(taskRows(state,ctx).some(t=>!t.personal && t.sourceId===a.sourceId && t.project===project));
  const item={id:randomUUID(),title:text(a.title),project,status:'waiting',at:ctx.now,created:ctx.now,
    sourceId:a.sourceId||'',due:deadline(a.due,ctx.now),muted:false,noticeAt:null};
  state.todos.unshift(item);
  state.selected=item.id;
  if (item.due) noteHabit(state,ctx,project,'schedule');
  return item;
}
function change(state,ctx,a) {
  const t=personal(state,ctx,a.id);
  if (a.type==='remove') {
    state.todos=state.todos.filter(r=>r!==t);
    state.forgotten.push(t.id);
    return;
  }
  if (a.type==='undo') {
    check(t.undo);
    Object.assign(t,t.undo,{undo:null,at:ctx.now});
    if (t.due && t.due<=ctx.now) t.noticeAt=ctx.now;
    return;
  }
  const {title,status,due,noticeAt,reply=null}=t;
  const fields={at:ctx.now,managed:false,undo:{title,status,due,noticeAt,reply}};
  if (a.type==='edit') {
    if (Object.hasOwn(a,'title')) fields.title=text(a.title);
    if (Object.hasOwn(a,'due')) {
      fields.due=deadline(a.due,ctx.now);
      fields.noticeAt=null;
      if (fields.due) noteHabit(state,ctx,t.project,'schedule');
    }
  } else if (a.type==='mark') {
    check(['waiting','working','feedback','failed','paused','done'].includes(a.status));
    if (a.status===t.status) return;
    fields.status=a.status;
    if (a.status==='feedback') noteHabit(state,ctx,t.project,'handoff');
    if (a.status==='done') fields.due=null;
    if (a.status!=='done') fields.reply=null;
    if (t.status==='paused' && t.due<=ctx.now) fields.noticeAt=ctx.now;
  } else {
    check(t.status==='feedback','请先标记为已交接');
    fields.reply=text(a.text,160);
    fields.status='done';
    fields.due=null;
  }
  Object.assign(t,fields);
}

function watchedTasks(ctx,w) {
  return ctx.tasks.filter(t=>t.project===w.project && t.status===w.event);
}
function stopWatching(state,a) {
  const keep=t=>!a.all && t.project!==a.project;
  state.watches=state.watches.filter(keep);
  // A time explicitly assigned by the user becomes a personal reminder.
  state.todos=state.todos.filter(t=>{
    if(!t.managed || keep(t)) return true;
    if(t.due || t.status==='done') {t.managed=false;return true;}
    return false;
  });
}
function watch(state,ctx,a) {
  const project=projectOf(ctx,a.project);
  const title=text(a.title,60);
  const time=a.time||null, event=a.event||null, weekly=a.weekly??null;
  check(!time || typeof time==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time),'请选择复查时间');
  check(!event || ['waiting','failed','delivered','review','passed'].includes(event));
  check(time||event,'请选择复查时间或条件');
  check(weekly===null || time && Number.isInteger(weekly) && weekly>=0 && weekly<=6);
  const start=a.start || '00:00', end=a.end || '23:59';
  check([start,end].every(t=>typeof t==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)) &&
    start<=end && (!time || start<=time && time<=end),'请选择同一天内的工作时段，并将复查时间放在时段内');
  const w={project,title,time,event,weekly,start,end,last:ctx.now,created:ctx.now};
  w.seen=watchedTasks(ctx,w).map(t=>[t.id,t.at]);
  stopWatching(state,{project});
  state.watches.push(w);
}

export function assistantAction(state,a,ctx) {
  check(ctx.authorized===true, '当前身份无法访问工作记录');
  switch(a.type) {
    case 'add': return add(state,ctx,a);
    case 'mark': case 'edit': case 'remove': case 'undo': case 'reply':
      return change(state,ctx,a);
    case 'select': case 'mute': case 'dismiss': case 'visited': {
      const row=taskRows(state,ctx).find(t=>t.id===a.id);
      check(row);
      if (a.type==='select') state.selected=row.id;
      else if (row.personal) {
        check(a.type==='mute');
        personal(state,ctx,row.id).muted=a.enabled===true;
      } else {
        const tag=bookmark(state,ctx.tasks.find(t=>t.id===row.sourceId));
        if (a.type==='dismiss') {
          check(['delivered','review','stopped'].includes(row.status),'请回原会话处理');
          tag.dismissed=true;
        } else if(a.type==='visited') tag.last=ctx.now;
        else tag.muted=a.enabled===true;
      }
      break;
    }
    case 'watch':return watch(state,ctx,a);
    case 'unwatch': {
      if(a.all!==true) projectOf(ctx,a.project);
      stopWatching(state,{all:a.all===true,project:a.project});
      break;
    }
    case 'memory':return remember(state,ctx,a);
    case 'forget':return forget(state,ctx,a);
    case 'pause':state.memoryPaused=a.enabled===true; state.suggestion=null;break;
    case 'suggestions':state.suggestions=a.enabled===true; state.suggestion=null; state.habits=[];break;
    case 'skip': {
      const m=assistantView(state,ctx).memories.find(m=>m.id===a.id);
      check(m);
      m.skip=true;
      break;
    }
    case 'used': {
      if(state.memoryPaused) break;
      for (const m of assistantView(state,ctx).memories) {
        if (m.project!==null && m.project!==ctx.project) continue;
        if (m.skip) m.skip=false;
        else if (Array.isArray(a.ids) && a.ids.includes(m.id)) m.usedAt=ctx.now;
      }
      break;
    }
    case 'suggestion': {
      const s=state.suggestion;
      check(s && s.id===a.id && ['all','project','dismiss'].includes(a.choice));
      projectOf(ctx,s.project);
      if (a.choice!=='dismiss') remember(state,ctx,{text:s.text, project:a.choice==='all'?null:s.project},'三天使用习惯，已确认');
      state.suggestion=null;
      break;
    }
    case 'ai':state.aiEnabled=a.enabled===true;break;
    default:throw new Error('请回到对应应用确认操作');
  }
}

// Align a recurrence to local wall time, then collapse skipped periods into
// one check. Calendar arithmetic keeps the selected hour across DST changes.
function scheduled(w,now) {
  if (!w.time) return false;
  const point=new Date(now),[h,m]=w.time.split(':').map(Number);
  point.setHours(h,m,0,0);
  if (+point>now) point.setDate(point.getDate()-1);
  if(w.weekly!==null) point.setDate(point.getDate()-(point.getDay()-w.weekly+7)%7);
  return +point>w.last;
}
function dueChecks(state,ctx) {
  const checks=[];
  for (const w of state.watches) {
    if (!ctx.projects.some(p=>p.id===w.project)) continue;
    const sources=watchedTasks(ctx,w);
    // Live approvals and blockers can be resolved before the next check.
    if (!w.time) state.todos=state.todos.filter(t=>!(t.managed && t.project===w.project && t.sourceId &&
      !sources.some(s=>s.id===t.sourceId)));
    const d=new Date(ctx.now);
    const clock=[d.getHours(),d.getMinutes()].map(n=>String(n).padStart(2,'0')).join(':');
    if(clock<w.start || clock>w.end) continue;
    const seen=new Map(w.seen);
    const hit=sources.find(t=>seen.get(t.id)!==t.at);
    w.seen=sources.map(t=>[t.id,t.at]);
    const time=scheduled(w,ctx.now);
    if (!time && !hit) continue;
    w.last=ctx.now;
    const current=state.todos.find(t=>t.managed && t.project===w.project && !t.due);
    if(current && current.status==='paused') continue;
    const item=current||{id:randomUUID(),created:ctx.now,project:w.project,managed:true};
    Object.assign(item,{title:w.title,status:'waiting',sourceId:hit?.id||'',at:ctx.now,review:time && w.weekly!==null,undo:null,reply:null});
    if (!current) state.todos.unshift(item);
    if (item.review) noteHabit(state,ctx,w.project,'review');
    checks.push(item);
  }
  return checks;
}
function quiet(t,ctx) {
  const s=ctx.settings||{};
  return s.focus || s.quietUntil>ctx.now || t.muted || s.mutedProjects?.includes(t.project) ||
    s.focusUntil>ctx.now && (!s.focusProject || t.project!==s.focusProject);
}

export function tickAssistant(state,ctx) {
  const result={bubble:'',due:[],morning:[]};
  if (ctx.authorized!==true) return result;
  const valid=project=>ctx.projects.some(p=>p.id===project);
  state.memories=state.memories.filter(m=>!m.expires || m.expires>ctx.now);
  state.bookmarks=state.bookmarks.filter(b=>ctx.tasks.some(t=>'source:'+t.id===b.id && t.project===b.project));
  if (!state.memoryPaused && state.suggestions && !state.suggestion &&
      (state.suggestedAt===null || ctx.now-state.suggestedAt>=7*DAY)) {
    const h=state.habits.find(h=>h.days.length>=3 && !h.closed && valid(h.project));
    if(h) {
      h.closed=true;
      state.suggestion={id:randomUUID(),project:h.project,text:habits[h.kind]};
      state.suggestedAt=ctx.now;
    }
  }
  const checks=dueChecks(state,ctx);
  for (const t of state.todos) {
    if (!valid(t.project) || !t.due || t.noticeAt || t.due>ctx.now || ['paused','done'].includes(t.status)) continue;
    t.noticeAt=ctx.now;
    if (ctx.now-t.due<DAY) checks.push(t);
  }
  result.due=checks.filter(t=>!quiet(t,ctx)).map(({id,title,project})=>({id,title,project}));
  if (state.morningDay!==ctx.day) {
    const rows=taskRows(state,ctx).filter(t=>priority(t)<4 && !quiet(t,ctx) && (!t.due || ctx.now-t.due<DAY)).slice(0,3);
    result.morning=rows;
    state.morningDay=ctx.day;
    state.morningIds=rows.map(t=>t.id);
  }
  if (result.due.length) result.bubble='有 '+result.due.length+' 件事到时间啦';
  else if(result.morning.length) result.bubble='有 '+result.morning.length+' 件事可以接着看';
  return result;
}

export function restoreAssistant(current,backup,ctx) {
  check(ctx.authorized===true && current.id && current.id===backup?.id,'请核对云崽档案与当前账号');
  const next=structuredClone(current);
  // Never import AI consent, watches, source authority, stale suggestions or old
  // preferences after a mutation. Revalidate all incoming personal data.
  if(current.memoryEpoch===backup.memoryEpoch) {
    for (const m of backup.memories) {
      if (m.expires && m.expires<=ctx.now || next.memories.some(t=>t.id===m.id)) continue;
      if (m.project!==null && !ctx.projects.some(p=>m.project===p.id)) continue;
      remember(next,ctx,{text:m.text,project:m.project,expires:m.expires},'个人备份');
    }
  }
  for (const t of backup.todos) {
    if (t.managed || current.forgotten.includes(t.id) || next.todos.some(r=>r.id===t.id)) continue;
    if(!ctx.projects.some(p=>t.project===p.id)) continue;
    const item=add(next,ctx,{project:t.project,title:t.title,due:t.due>ctx.now?t.due:null});
    item.id=text(t.id,64);
    item.muted=t.muted===true;
    if(['waiting','feedback','done','working','failed','paused'].includes(t.status)) item.status=t.status;
    if(t.reply) item.reply=text(t.reply,160);
  }
  for (const t of next.todos) if (t.due<=ctx.now && t.due) t.noticeAt=ctx.now;
  next.morningDay=ctx.day;
  next.morningIds=[];
  return next;
}

// A visit extends only the file bookmark. It never keeps an approval or an
// obsolete task result alive beyond the host's own validity window.
export function bookmarkTime(state,ref) {
  const visit=ref.status==='delivered' && state.bookmarks.find(b=>b.id==='source:'+ref.id && b.project===ref.project);
  return Math.max(ref.at,visit?.last||0);
}
