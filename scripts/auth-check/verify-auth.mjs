// Offline only. Run via run.sh, which creates an empty home and limits outbound traffic to localhost.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdir, readFile, symlink, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {dirname,join,resolve} from 'node:path';
import {execFileSync, spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';

const [auth, ref] = process.argv.slice(2);
const code=resolve(import.meta.dirname,'../..'), temp=process.env.TMPDIR;
assert(temp && temp===process.env.HOME && temp===process.cwd() &&
  /^\/private\/tmp\/zmzai-code-auth\.[a-zA-Z0-9]{8}$/.test(temp), 'Use sh scripts/auth-check/run.sh');
const git=(...args)=>execFileSync('git',['--no-optional-locks','-C',auth,...args],{encoding:'utf8'});
const commit=git('rev-parse','--verify','--end-of-options',ref+'^{commit}').trim();
assert.match(commit,/^[\da-f]{40}$/);
const reqAuth=createRequire(join(auth,'package.json'));
const {MongoClient}=reqAuth('mongoose').mongo;
const bcrypt=reqAuth('bcryptjs');
const reqCode=createRequire(join(code,'package.json'));
const {Session}=await import(reqCode.resolve('@deepseek-ai/dsh-session-store'));
const {ArraySessionData}=await import(reqCode.resolve('@deepseek-ai/dsh-session-data'));
const {buildSessionHeader}=await import(reqCode.resolve('@deepseek-ai/dsh-session'));
const {createBlogGateway}=await import(join(code,'blog-gateway.mjs'));
const {accountSettings}=await import(join(code,'model-settings.mjs'));
const {apply}=await import(join(code,'conversation-options.mjs'));
const nonce=()=>randomBytes(32).toString('hex');
const kids=[];
async function launch(command,args,opts={}) {
  const child=spawn(command,args,{cwd:temp,detached:true,stdio:'ignore',...opts});
  await once(child,'spawn');
  kids.push(child);
  return child;
}
async function port() {
  const holder=createServer();
  holder.listen(0,'127.0.0.1');
  await once(holder,'listening');
  const {port}=holder.address();
  await new Promise(r=>holder.close(r));
  return port;
}
async function startAuth() {
  const site=join(temp,'site');
  const files=['app/api/login/route.ts','app/api/me/route.ts','app/api/logout/route.ts','providers/auth/session.ts',
    'providers/auth/redirect.ts','providers/database/mongodb/connection.ts','config/env.ts','package.json','tsconfig.json','next.config.ts'];
  for(const file of files){
    const path=join(site,file);
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path,git('show',commit+':'+file));
  }
  await mkdir(join(site,'node_modules'));
  for(const name of ['@types','@zmzai','bcryptjs','mongoose','react','react-dom','next','zod','typescript']){
    await symlink(join(auth,'node_modules',name),join(site,'node_modules',name));
  }
  // The pid and storage path must both identify our child before any inserts.
  const db=join(temp,'db'), dbPort=await port();
  await mkdir(db);
  const mongod=await launch('mongod',['--dbpath',db,'--bind_ip','127.0.0.1','--port',String(dbPort),
    '--nounixsocket','--wiredTigerCacheSizeGB','0.25','--logpath',join(temp,'mongo.log')]);
  const uri='mongodb://127.0.0.1:'+dbPort+'/auth_check?directConnection=true';
  client=new MongoClient(uri,{serverSelectionTimeoutMS:10000});
  await client.connect();
  const settings=await client.db().admin().command({getCmdLineOpts:1});
  assert.equal(settings.parsed.storage.dbPath,db);
  assert.equal((await client.db().admin().command({serverStatus:1})).pid,mongod.pid);
  assert.equal(mongod.exitCode,null);
  const sessions=client.db().collection('sessions');
  const users=client.db().collection('users'), identities={};
  for(const name of ['A','B']){
    const email=name.toLowerCase()+'@auth-scope.test', password=nonce();
    const {insertedId}=await users.insertOne({name,email,passwordHash:await bcrypt.hash(password,10),
      status:'active',role:'user',emailVerified:true,createdAt:new Date(),updatedAt:new Date()});
    identities[name]={id:String(insertedId),email,password};
  }
  const p=await port(), origin='http://127.0.0.1:'+p;
  const server=await launch(process.execPath,[reqAuth.resolve('next/dist/bin/next'),'dev','-H','127.0.0.1','-p',String(p)],{
    cwd:site,env:{...process.env,NEXT_TELEMETRY_DISABLED:'1',NEXT_IGNORE_INCORRECT_LOCKFILE:'1',APP_URL:origin,
      MONGODB_URI:uri,AUTH_SECRET:nonce(),GITHUB_CLIENT_ID:'disabled',GITHUB_CLIENT_SECRET:nonce(),EMAIL_PROVIDER:'console'}});
  for(let i=0;i<100;i++){
    assert.equal(server.exitCode,null,'Next stopped before becoming ready');
    const r=await fetch(origin+'/api/me',{signal:AbortSignal.timeout(30000)}).catch(()=>null);
    if(r){
      assert.equal(r.status,401,'unauthenticated /api/me');
      console.log('PASS Auth '+commit.slice(0,7)+' real Next login/me/logout, isolated Mongo, two synthetic bcrypt users');
      return {origin,sessions,identities};
    }
    await delay(100);
  }
  throw Error('local Next startup timeout');
}
async function shutdown() {
  await client?.close().catch(()=>{});
  for (const child of kids.reverse()){
    if (child.exitCode!==null||child.signalCode!==null) continue;
    const exited=once(child,'exit');
    process.kill(-child.pid,'SIGTERM');
    await Promise.race([exited,delay(4000,undefined,{ref:false})]);
    if (child.exitCode===null&&child.signalCode===null) {
      process.kill(-child.pid,'SIGKILL');
      await exited;
    }
  }
}
let client;
try {
 const authServer=await startAuth();
 await run(authServer);
} finally { await shutdown(); }

// Same DSH event shape as reply-isolation.test.mjs, with real Auth profiles.
function sessionData(id) {
  const data = new ArraySessionData({header:buildSessionHeader(id), events:[], inheritedEventCount:0});
  return Session.fromData(data, {mode:'create'});
}
function appendTurn(session,turn) {
  const source={kind:'model',provider:'zmzai-relay',model:'main'};
  const content = text => [{type:'text',text}];
  const append={surfaceOp:'append'};
  return session.append([
    ['turn/start',{turn}],
    ['user/message',{role:'user',id:'u'+turn,source:{kind:'user'},content:content('怎样检查缓存？')},append],
    ['assistant/message',{turn,step:turn,stream:[],message:{role:'assistant',id:'a'+turn,source,
      content:content('请先检查命中率。')},usage:{inputTokens:10,outputTokens:2}},append],
    ['turn/end',{turn,reason:{kind:'completed'}}],
  ]);
}


async function run({origin,sessions,identities}) {
  // Code's real Gateway sends its session to the local model/catalog fixture.
  // Each operation verifies that cookie through the compiled Auth /api/me route.
  const home=join(temp,'workbench');
  const calls=[],cookies=new Set(), dirs=new Map();
  let pending,latestCookie,upstreamError;
  const profile = cookie => fetch(origin+'/api/me',{headers:{cookie},redirect:'error'});
  const model=createServer(async(req,res)=>{
    try {
      assert(req.headers.cookie,'Gateway must supply a live session');
      const account=await profile(req.headers.cookie);
      assert.equal(account.status,200);
      const {user}=await account.json();
      const owner=user.name;
      assert.ok(user.id===identities[owner].id);
      res.setHeader('content-type','application/json');
      if(req.url==='/models') return res.end(JSON.stringify({models:[{model:'main'},{model:'glm-5.3-flash'}]}));
      assert.equal(req.url,'/chat/completions');
      let body='';
      for await(const data of req) body+=data;
      const payload=JSON.parse(body);
      calls.push([owner,payload.model,payload.stream?'SSE':'JSON']);
      const text=owner+' 如何复验命中率？';
      const chunk=obj=>'data: '+JSON.stringify(obj)+'\n\n';
      if(payload.stream){
        res.setHeader('content-type','text/event-stream');
        res.write(chunk({choices:[{index:0,delta:{content:text}}]}));
      }
      if(pending){
        const gate=pending;
        pending=undefined;
        res.on('close',()=>gate.cancelled.resolve(!res.writableFinished));
        gate.accepted.resolve();
        await gate.release.promise;
      }
      if(payload.stream) return res.end(chunk({choices:[{index:0,delta:{},finish_reason:'stop'}]})+'data: [DONE]\n\n');
      res.end(JSON.stringify({choices:[{message:{content:text},finish_reason:'stop'}],usage:{prompt_tokens:13,completion_tokens:5}}));
    } catch (error) { upstreamError=error;res.writeHead(500).end(); }
  });
  model.listen(0,'127.0.0.1');
  await once(model,'listening');
  const relayUrl='http://127.0.0.1:'+model.address().port;
  process.env.ZMZAI_GO_SERVER=relayUrl;
  const gateway=await createBlogGateway({blogUrl:origin,relayUrl,allowLoopbackHttp:true,sessionStore:{
    set(cookie){ assert(!cookies.has(cookie));cookies.add(cookie);latestCookie=cookie; },
    delete(){latestCookie=undefined;},
    get(){return latestCookie;},
  }});
  process.env.ZMZAI_RELAY_GATEWAY_URL=gateway.url;
  process.env.ZMZAI_RELAY_API_KEY=gateway.capability;
  async function login(owner) {
    const credentials=identities[owner];
    const auth=await gateway.login(credentials.email,credentials.password);
    assert.ok(auth.ok,'Auth login failed');
    const who=await gateway.profile();
    assert.ok(who.id===credentials.id && who.name===owner);
    assert.equal(await sessions.countDocuments(),cookies.size);
    const catalog=await gateway.models();
    const {dir}=await accountSettings(home,origin,who.id);
    if(dirs.has(owner))assert.ok(dirs.get(owner)===dir);
    dirs.set(owner,dir);
    process.env.ZMZAI_MODEL_HOME=dir;
    let handle,observe,stop;
    const providers={
      'zmzai-relay':{api:'openai-completions',baseURL:gateway.url+'/relay',models:catalog.models.map(m=>({id:m.model}))},
    };
    await apply({
      sessionProjections:{register(){}},systemPrompt:{getSectionOrder:()=>1,section(){}},
      on(name,fn){if (name==='session/event') observe=fn;}, effect(fn){stop=fn();},
      settings:{describe:()=>[{ns:'llm-pi-ai',value:{providers}}]},
      connection:{fetch:{register(spec){handle=spec.fetch;}}},
    });
    async function send(action,params={}) {
      const result=await handle(new Request(origin+'/api/zmzai.conversation',{method:'POST',
        headers:{host:new URL(origin).host,origin,'content-type':'application/json','x-zmzai-conversation':'1'},
        body:JSON.stringify({action,...params})}));
      assert.equal(result.status,200);
      return result.json();
    }
    function deliver(session,events) {
      for (const event of events) observe(session,event);
      return {sessionId:session.id,turn:events.at(-1).data.turn,endedAt:events.at(-1).time,version:0};
    }
    return {send,deliver,stop,dir,owner};
  }
  const restored = async (w,ticket,version=0) => (await w.send('restore',{...ticket,version})).text;
  async function success(w,version=0) {
    const session=sessionData('saved');
    const ticket={...w.deliver(session,appendTurn(session,1)),version};
    assert.equal((await w.send('suggest',ticket)).text,w.owner+' 如何复验命中率？');
    assert.equal(await restored(w,ticket,version),w.owner+' 如何复验命中率？');
    return ticket;
  }
  async function switchWhilePending(w,nextOwner,version=0){
    const session=sessionData('contested');
    const ticket={...w.deliver(session,appendTurn(session,1)),version};
    const gate=pending={accepted:Promise.withResolvers(),release:Promise.withResolvers(),cancelled:Promise.withResolvers()};
    const start=performance.now();
    const response=w.send('suggest',ticket);
    try {
      await Promise.race([gate.accepted.promise,delay(2300,null,{ref:false}).then(()=>{throw upstreamError??Error('No in-flight request')})]);
      const next=await login(nextOwner);
      assert.notEqual(next.owner,w.owner);
      assert.ok(next.dir!==w.dir);
      assert.equal(await Promise.race([gate.cancelled.promise,delay(1000,false,{ref:false})]),true,'old upstream not aborted');
      gate.release.resolve();
      assert.equal((await response).text,'');
      const elapsed=Math.round(performance.now()-start);
      assert.ok(elapsed<3000,'timeout would mask cancellation');
      assert.equal(await restored(w,ticket,version),'');
      assert.equal(await restored(next,ticket),'');
      await w.stop();
      console.log('PASS '+w.owner+' → '+nextOwner+' during '+calls.at(-1)[2]+': '+elapsed+' ms including login, cancelled before timeout, old result and both stale restores empty');
      return next;
    }finally{gate.release.resolve();}
  }
  try {
    // Use the same session and turn numbers in both accounts. Keep the old
    // recommendation service alive until we have tested the cancellation.
    const a=await login('A');
    const choice={provider:'zmzai-relay',model:'main'};
    const version=(await a.send('save',{update:{replyModel:choice}})).revision;
    const aTicket=await success(a,version);
    const b=await switchWhilePending(a,'B',version);
    assert.equal((await b.send('read')).replyModel,null);
    assert.equal(await restored(b,aTicket),'');
    const bTicket=await success(b);
    const a2=await switchWhilePending(b,'A');
    assert.deepEqual((await a2.send('read')).replyModel,choice);
    assert.equal(await restored(a2,bTicket),'');
    assert.equal(await restored(a2,aTicket),'A 如何复验命中率？');
    await a2.stop();
    const b2=await login('B');
    assert.equal((await b2.send('read')).replyModel,null);
    assert.equal(await restored(b2,aTicket),'');
    assert.equal(await restored(b2,bTicket),'B 如何复验命中率？');
    await b2.stop();
    for(const [owner,dir] of dirs){
      const rows=JSON.parse(await readFile(join(dir,'reply-cache.json'),'utf8'));
      assert.deepEqual(rows.map(row=>[row.sessionId,row.text]),[['saved',owner+' 如何复验命中率？']]);
    }
    if(upstreamError)throw upstreamError;
    assert.deepEqual(calls,[['A','main','JSON'],['A','main','JSON'],['B','glm-5.3-flash','SSE'],['B','glm-5.3-flash','SSE']]);
    assert.equal(cookies.size,4);
    console.log('PASS 4 fresh sessions, 2 independent settings directories, 4 model requests, 0 on restore, 1 valid cached reply per account');
    // Replacing the Gateway's in-memory login is distinct from calling logout.
    // Revoke the current session through Code and clean up the others via Auth.
    const current=latestCookie;
    assert.ok((await gateway.logout()).ok);
    assert.equal((await profile(current)).status,401);
    for(const cookie of cookies){
      if(cookie!==current) assert.equal((await fetch(origin+'/api/logout',{method:'POST',headers:{cookie},redirect:'error'})).status,200);
      assert.equal((await profile(cookie)).status,401);
    }
    assert.equal(await sessions.countDocuments(),0);
    console.log('PASS real logout, four revoked test sessions, zero active sessions left');
  } finally {
    await gateway.close();
    model.closeAllConnections();model.close();
  }
}
