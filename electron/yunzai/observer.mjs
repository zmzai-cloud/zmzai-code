// Lives in the DSH process, next to the authoritative append-only session stream.
// Nothing subscribes to history. Never transfer a message, path or tool input.
export const name = 'zmzai-yunzai';
export const inject = ['sessionProjections'];

export function createObserver(emit) {
  const sessions = new Map();
  let sleeping = false;
  const roots = () => [...sessions.values()].filter(s => s.root === s && s.human);
  function publish(s, time, final = false, receipt, reason) {
    if (!s.human) return;
    const summary = receipt?.turn === s.turn ? receipt : null;
    const valid = final && reason === 'completed' && s.answer;
    const passed = valid && summary?.status === 'verified';
    const delivered = valid && ['done','verified'].includes(summary?.status) && summary.deliverables > 0;
    const status = !final ? 'working' : ['cancelled','canceled','aborted','stopped','interrupted'].includes(reason) ? 'stopped'
      : !valid ? 'review' : summary?.status === 'failed' ? 'failed' : delivered ? 'delivered'
      : passed ? 'passed' : summary?.status === 'done' ? 'done' : 'review';
    const running = roots();
    for (const active of running) active.parallel = Math.max(active.parallel,running.length);
    // Only send closed intervals once. Intermediate ticks need the union length
    // and current edge, never the entire history of a long turn.
    const round = {sessionId:s.id, roundId:String(s.turn), valid, passed, delivered, parallelSessions:s.parallel};
    if (final) Object.assign(round, {intervals:s.intervals, completedAt:time, steps:s.steps.size, successfulSteps:s.success.size});
    emit({round, status, final, at:time, since:s.since, elapsed:s.elapsed, startedAt:s.start});
  }
  // Only a final model answer or tool result commits spans. Other attempts
  // remain provisional for the live animation, including across child agents.
  function active(v) {
    if (sleeping) return [];
    const blocked = new Set(v.holds.values());
    if (blocked.has(null)) return []; // an approval without a call identifier
    const spans = v.model ? [v.attempt] : [];
    for (const [id,tool] of v.tools) if (!blocked.has(id)) spans.push(tool.spans);
    return spans;
  }
  function cut(v,time) {
    if (v.begin!=null && time>v.begin) {
      for (const spans of active(v)) {
        const previous = spans.at(-1);
        if (previous?.[1]===v.begin) previous[1]=time;
        else spans.push([v.begin,time]);
      }
    }
    v.begin=time;
  }
  // Recompute only on discarded work and at completion. Subtracting the
  // duration of the failed call would also discard concurrent successful work.
  function elapsed(s,time) {
    const spans=s.intervals.slice();
    for (const v of sessions.values()) {
      if (v.root!==s) continue;
      if (v.model) for (const span of v.attempt) spans.push(span);
      for (const tool of v.tools.values()) for (const span of tool.spans) spans.push(span);
      if (v.begin!=null && time>v.begin && active(v).length) spans.push([v.begin,time]);
    }
    let total=0, edge=0;
    for (const [from,to] of spans.sort((a,b)=>a[0]-b[0])) {
      total+=Math.max(0,to-Math.max(edge,from));
      edge=Math.max(edge,to);
    }
    return total;
  }
  function edge(s,time,reconcile=false) {
    const running = [...sessions.values()].some(v => v.root===s && active(v).length);
    if (reconcile) {
      s.elapsed=elapsed(s,time);
      s.since=running?time:null;
      return true;
    }
    if (running === (s.since !== null)) return false;
    if (running) s.since = time;
    else {
      if (time > s.since) s.elapsed += time - s.since;
      s.since = null;
    }
    return true;
  }
  function sleep(value,time) {
    for (const v of sessions.values()) cut(v,time);
    sleeping = value;
    for (const s of roots()) if (edge(s,time)) publish(s,time);
  }
  function retire(root) {
    for (const [id,thread] of sessions) if (thread.root===root) sessions.delete(id);
  }
  function event(session, {type,time,data}, receipt) {
    const {id,header} = session;
    if (!Number.isSafeInteger(time) || !data || header?.origin === 'side') return;
    if (type === 'turn/start') {
      const previous = sessions.get(id);
      if (!Number.isSafeInteger(data.turn) || previous?.turn >= data.turn) return;
      if (previous?.root === previous && previous) retire(previous);
      const thread = {id,turn:data.turn,model:false,attempt:[],holds:new Map(),tools:new Map()};
      if (header?.origin==='subagent') {
        thread.root=sessions.get(header.parentSession)?.root;
        if (!thread.root) return;
      } else {
        Object.assign(thread,{root:thread, start:time, elapsed:0, since:null, intervals:[], steps:new Set(), success:new Set(), parallel:1});
      }
      sessions.set(id,thread);
      return;
    }
    const v=sessions.get(id);
    if (!v || (data.turn!=null && data.turn!==v.turn)) return;
    const s = v.root, batch = JSON.stringify([id,v.turn,data.step]);
    cut(v,time);
    let reconcile=false;
    switch (type) {
      case 'user/message':
        if (v===s && data.source?.kind==='user' && !s.human) {
          s.human=true;
          publish(s,time);
        }
        return;
      case 'step/start': case 'llm/retry-started':
        reconcile=v.model;
        v.attempt=[];
        v.model=true;
        break;
      case 'assistant/attempt': case 'llm/retry': case 'step/end':
        reconcile=v.model;
        v.attempt=[];
        v.model=false;
        if (type==='step/end' && v.tools.size) {
          v.tools.clear();
          reconcile=true;
        }
        break;
      case 'assistant/message': {
        const parts=data.message?.content;
        if (v===s) s.answer=!data.interrupted && Array.isArray(parts) && parts.some(p=>p.type==='text' && p.text?.trim())
          && !parts.some(p=>p.type==='tool-call');
        if (v.model && !data.interrupted && parts?.length) {
          s.steps.add(batch);
          for (const span of v.attempt) s.intervals.push(span);
        } else if (v.model) reconcile=true;
        v.attempt=[];
        v.model=false;
        break;
      }
      case 'tool/call':
        if (data.callId && !v.tools.has(data.callId) && !['ask_user_question','exit_plan_mode'].includes(data.name))
          v.tools.set(data.callId,{batch,spans:[]});
        break;
      case 'tool/result': {
        const key=data.message?.source?.callId ?? data.message?.toolCallId;
        const tool=v.tools.get(key);
        if (tool) {
          for (const span of tool.spans) s.intervals.push(span);
          if (!data.error && !data.message?.isError && !data.meta?.isError) {
            s.steps.add(tool.batch);
            s.success.add(tool.batch);
          }
          v.tools.delete(key);
        }
        break;
      }
      case 'approval/asked': v.holds.set(data.id,data.callId??null); break;
      case 'approval/decided': v.holds.delete(data.id); break;
      case 'turn/end':
        if (v===s) {
          retire(s);
          edge(s,time,true);
          publish(s,time,true,receipt,data.reason?.kind ?? data.reason);
          return;
        }
        reconcile=v.model || v.tools.size>0;
        sessions.delete(id);
        break;
      default: return;
    }
    if (edge(s,time,reconcile)) publish(s,time);
  }
  return {event,sleep};
}

// Only the desktop parent can opt in. Each subscription has a new epoch so a
// late packet cannot be applied to a new account or after pause/resume.
export function apply(ctx) {
  if (!process.send) return;
  let observer, epoch, off;
  function receive(m) {
    if (m?.type==='yunzai:sleep') return observer?.sleep(m.sleeping,m.at);
    if (m?.type!=='yunzai:observe' || epoch===m.epoch) return;
    off?.();
    off=observer=undefined;
    epoch=m.epoch;
    if (!epoch) return;
    observer=createObserver(event=>{
      if (process.connected) process.send({type:'yunzai:live',epoch,event},()=>{});
    });
    off=ctx.on('session/event',(session,event)=>{
      try {
        let receipt;
        if (event.type==='turn/end') {
          try {
            const p=ctx.sessionProjections.getProjections(session,['zmzaiTask']);
            if (p.asOfSeq===event.seq && !p.meta?.zmzaiTask?.error) receipt=p.values?.zmzaiTask;
          } catch { /* No verified result without a current receipt. */ }
        }
        observer?.event(session,event,receipt);
      } catch { /* The companion must never block a session append. */ }
    });
  }
  process.on('message',receive);
  ctx.effect(()=>()=>{ process.off('message',receive); off?.(); },'zmzai: stop companion');
}
