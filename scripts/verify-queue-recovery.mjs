// Isolated real DSH driver, local SSE responses, no account or user history.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile, rename } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { resumeNativeQueue } from '@zmzai/go-bridge/lib/native-queue.mjs';

async function until(label,check) {
  const end=Date.now()+25000;
  do {
    const result=await check();
    if(result) return result;
    await delay(50);
  } while(Date.now()<end);
  throw Error('等待超时 '+label);
}
const read=path=>readFile(path,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;});
export const inject=['sessionController','workspaceRegistry','typertGateway'];
export function apply(ctx,{base}) {
  async function run() {
    const c=ctx.sessionController;
    await until('启动',()=>read(join(base,'ready')));
    const workspace=await ctx.workspaceRegistry.initializeDefault(async()=>join(base,'project'));
    const {sessionId}=await c.create({workspaceId:workspace.id});
    const state=()=>c.state({sessionId},AbortSignal.timeout(5000));
    async function prompt(text) {
      const reply=await c.prompt({sessionId,requestId:crypto.randomUUID(),mode:'queue',content:[{type:'text',text}]},AbortSignal.timeout(5000));
      assert.equal(reply.accepted,true);
    }
    await prompt('RC5-HOLD');
    await until('首轮请求',()=>read(join(base,'waiting')));
    await prompt('RC5-REMOVE');
    await prompt('RC5-KEEP');
    const original=(await state()).queue.map(row=>row.id);
    assert.equal(original.length,2);
    await c.updateQueue({sessionId,itemId:original[0],action:{kind:'remove'}});
    await c.cancel({sessionId});
    await until('停止',async()=>!(await state()).running);
    const pending=(await state()).queue.map(row=>row.id);
    assert.deepEqual(pending,[original[1]]);
    const resume=itemIds=>resumeNativeQueue(c,ctx.get('agents'),{sessionId,itemIds});
    assert.equal((await resume(original)).code,'queue-conflict');
    assert.equal((await resume(pending)).accepted,true);
    await until('原队首完成',async()=>{
      const s=await state();
      return !s.running && s.queue.length===0;
    });
    assert.equal((await resume(pending)).code,'queue-conflict');
    const {records}=await c.events({address:{kind:'session',sessionId},maxMessages:30},AbortSignal.timeout(5000));
    const events=records.map(r=>r.event).filter(Boolean);
    const ends=events.filter(e=>e.type==='turn/end').map(e=>e.data.reason.kind);
    assert.equal(ends.length,2);
    assert.notEqual(ends[0],'completed');
    assert.equal(ends[1],'completed');
    return {ends,remaining:(await state()).queue.length};
  }
  const file=join(base,'result');
  run().catch(error=>({error:error.stack})).then(async value=>{
    await writeFile(file+'.tmp',JSON.stringify(value));
    await rename(file+'.tmp',file);
  });
}

if (import.meta.main) {
  const base=await mkdtemp(join(tmpdir(),'rc5-native-'));
  const workspace=join(base,'project');
  const calls=[];
  let child;
  const server=createServer(async(req,res)=>{
    if(req.url!=='/relay/chat/completions'||req.headers.authorization!=='Bearer fixture') return res.writeHead(404).end();
    let body='';
    for await(const chunk of req) body+=chunk;
    const id=JSON.stringify(JSON.parse(body).messages).match(/RC5-(?:HOLD|REMOVE|KEEP)/g)?.at(-1);
    calls.push(id);
    res.writeHead(200,{'content-type':'text/event-stream'});
    res.flushHeaders();
    if(id==='RC5-HOLD') {await writeFile(join(base,'waiting'),'1');return;}
    for(const [delta,finish_reason] of [[{role:'assistant',content:'已核对'},null],[{},'stop']]) {
      res.write('data: '+JSON.stringify({model:'fixture',choices:[{index:0,delta,finish_reason}]})+'\n\n');
    }
    res.end('data: [DONE]\n\n');
  });
  for(const key of Object.keys(process.env)) if(!/^(PATH|LANG|LC_ALL|SystemRoot|WINDIR)$/i.test(key)) delete process.env[key];
  Object.assign(process.env,{HOME:base,USERPROFILE:base,TMPDIR:base,TEMP:base,TMP:base});
  const {startDsh,terminateChild}=await import('../muzhi-start.mjs');
  try {
    await mkdir(workspace);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    await startDsh({models:[{model:'fixture'}]},{url:'http://127.0.0.1:'+server.address().port,capability:'fixture'},{
      workspace,homeDir:join(base,'dsh'),tempDir:base,goBridgeDir:join(base,'no-go'),onChild:c=>{child=c;},
      extraPatch:[{id:'session-title-llm',disabled:true},{insert:[{id:'rc5-queue',name:import.meta.url,inject,config:{base}}]}],
    });
    await writeFile(join(base,'ready'),'1');
    const result=JSON.parse(await until('队列结果',()=>read(join(base,'result'))));
    if(result.error) throw Error(result.error);
    assert.deepEqual(calls,['RC5-HOLD','RC5-KEEP']);
    console.log({calls,...result});
  } finally {
    if(child) await terminateChild(child);
    server.close();server.closeAllConnections();
    await rm(base,{recursive:true,force:true,maxRetries:3});
  }
}
