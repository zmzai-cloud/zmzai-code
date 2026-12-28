// Each main answer comes from a local fixture. Only the exact synthetic pair
// can leave the machine, once per model/id in the live ledger. Never forward DSH input.
import { createServer } from 'node:http';
import { appendFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createBlogGateway } from '../blog-gateway.mjs';
import { createKeychainStore } from '../keychain-store.mjs';
import { startDsh, terminateChild } from '../muzhi-start.mjs';
import { checkChoice, defaultReply, readReplyStream, replyContext, replyPayload } from '../reply-model.mjs';
import { samples } from './reply-samples.mjs';
import { observeRelay, replyTimingSummary } from './reply-timing.mjs';

const [mode,file] = process.argv.slice(2);
if (mode==='--timing' && file) {
  // Offline analysis only. Never restore the account or print raw records.
  const rows=(await readFile(file,'utf8')).split('\n').filter(Boolean).map(line=>JSON.parse(line)).filter(r=>r.status);
  for (const [model,group] of Map.groupBy(rows,r=>r.model)) {
    const warm=group.filter(r=>r.relay?.reused);
    console.log(model,'请求',group.length,'复用连接',warm.length,'耗时单位 ms');
    console.table(replyTimingSummary(group));
  }
  process.exit(0);
}
const compare=mode==='--compare';
const live = mode==='--live' || compare;
if (!(live && file || mode==='--mock' && !file)) throw Error('使用 --mock 或付费评测 --live <记录路径>（默认模型）或 --compare <记录路径>（三个模型）');
const rows = live ? await readFile(file,'utf8').catch(e=>{if(e.code==='ENOENT')return '';throw e;}) : '';
const seen = new Set(rows.split('\n').filter(Boolean).map(line=>{const {id,model}=JSON.parse(line);return model+':'+id;}));
const record = async row => { if(live) await appendFile(file,JSON.stringify(row)+'\n',{mode:0o600}); };
const base = await mkdtemp(join(tmpdir(),'zm-reply-eval-'));
const workspace = join(base,'project');
const routes = [{...defaultReply,effort:'minimal'}];
if (compare || !live) {
  for (const model of ['deepseek-flash','kimi-k3.2-flash']) routes.push({...defaultReply,model,effort:'low'});
}
function* cases() {
  for(let id=1;id<=(live?50:2);id++) {
    for(let i=0;i<routes.length;i++) yield {id,route:routes[(id-1+i)%routes.length]};
  }
}
const main = 'conversation-fixture';
const relayUrl='https://relay.zmzai.cloud/api/v1';
const probe=live ? observeRelay(relayUrl+'/chat/completions') : null;
let child, browser, gateway, active;

function fixedContext([user,assistant]) {
  const parts = text=>[{type:'text',text}];
  const events=[{type:'turn/start',data:{turn:1}},
    {type:'user/message',data:{source:{kind:'user'},content:parts(user)}},
    {type:'assistant/message',data:{message:{source:{provider:defaultReply.provider},content:parts(assistant)}}}];
  return replyContext({eventAt:i=>events[i]},{seq:3,data:{turn:1}},defaultReply.provider);
}

async function recommend(row, payload, res) {
  const {model,id}=row;
  const key=model+':'+id;
  const route=routes.find(r=>r.model===model);
  const context = fixedContext(samples[row.id-1]);
  const body = replyPayload(route,context);
  if (!row.end || seen.has(key) || !isDeepStrictEqual(body,payload)) throw Error('推荐载荷不匹配或重复');
  seen.add(key);
  await record({id:row.id,model,started:Date.now()});
  const start = performance.now();
  row.before = Date.now()-row.end;
  const abort = new AbortController();
  res.on('close',()=>{ if(!res.writableEnded) abort.abort(); });
  try {
    let data;
    if (live) {
      row.relay=probe.begin(start);
      const response = await fetch(gateway.url+'/relay/chat/completions',{
        method:'POST',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(3000)]),redirect:'error',
        headers:{'content-type':'application/json',authorization:'Bearer '+gateway.capability,'x-zmzai-purpose':'suggestion'},
        body:JSON.stringify(body),
      });
      row.requestId=response.headers.get('x-request-id');
      if (!response.ok) {
        row.status='http-'+response.status;
        await response.body?.cancel();
        res.writeHead(response.status).end();
        return;
      }
      if (response.headers.get('content-type')?.includes('text/event-stream')) {
        row.stream=true;
        res.writeHead(200,{'content-type':'text/event-stream'});
        const forwarded=response.body.pipeThrough(new TransformStream({
          transform(chunk,controller) {
            if(!res.writableEnded) res.write(chunk);
            controller.enqueue(chunk);
          },
        }));
        data=await readReplyStream(forwarded,name=>{row[name]=Math.round(performance.now()-start);});
      } else {
        row.stream=false;
        data=await response.json();
      }
    } else {
      res.writeHead(200,{'content-type':'text/event-stream'});
      const content=row.id===2?'SKIP':'这个条件怎么验证？';
      const send=(delta,finish_reason)=>res.write('data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\n\n');
      send({content:content.slice(0,2)},null);
      await delay(150);
      send({content:content.slice(2)},'stop');
      res.write('data: [DONE]\n\n');
      row.stream=true;
      data={choices:[{message:{content},finish_reason:'stop'}]};
    }
    row.input=data.usage?.prompt_tokens;
    row.output=data.usage?.completion_tokens;
    const {text,reason}=data.reason?data:checkChoice(data.choices?.[0],context);
    row.status=reason||'ok';
    row.text=text;
    if(row.stream) res.end();
    else res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(data));
  } catch(e) {
    row.status=Date.now()-row.end>=2950?'timeout':e.name;
    if(res.headersSent) res.destroy();
    else res.writeHead(502).end();
  } finally {
    row.ms=Math.round(performance.now()-start);
  }
}

const fixture = createServer(async(req,res)=>{
  if (req.url!=='/relay/chat/completions' || req.headers.authorization!=='Bearer fixture' || !active) return res.writeHead(404).end();
  const row=active;
  try {
    let raw='';
    for await (const chunk of req) raw+=chunk;
    const payload=JSON.parse(raw);
    if (req.headers['x-zmzai-purpose']==='suggestion') {
      await recommend(row,payload,res);
      return;
    }
    if (payload.model!==main || row.end) throw Error('意外的主请求');
    res.writeHead(200,{'content-type':'text/event-stream'});
    const send = (delta,finish_reason)=>res.write('data: '+JSON.stringify({
      model:main,object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}],
    })+'\n\n');
    send({role:'assistant',content:samples[row.id-1][1]},null);
    await delay(180); // allow UI to observe the running phase before timing
    row.end=Date.now();
    send({},'stop');
    res.end('data: [DONE]\n\n');
  } catch(e) {
    row.error=e.message;
    res.writeHead(500).end();
  }
});

try {
  if (live) {
    const blogUrl='https://auth.zmzai.cloud';
    const store=createKeychainStore({origin:blogUrl});
    gateway=await createBlogGateway({blogUrl,relayUrl,
      sessionStore:{get:store.get,delete:async()=>{}}});
    const {ok,catalog}=await gateway.restore();
    if (!ok || !routes.every(r=>catalog?.models.some(m=>m.model===r.model && m.allowedReasoningEfforts?.includes(r.effort))))
      throw Error('请检查登录和默认模型推理档位');
  }
  await mkdir(workspace);
  await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
  const app=await startDsh({models:[{model:main,maxInputTokens:100000},...routes.map(r=>({model:r.model,allowedReasoningEfforts:[r.effort]}))]},
    {url:'http://127.0.0.1:'+fixture.address().port,capability:'fixture'},
    {workspace,homeDir:join(base,'dsh'),tempDir:base,goBridgeDir:join(base,'none'),
      onChild:c=>{child=c;},extraPatch:[{id:'session-title-llm',disabled:true}]});
  browser=await chromium.launch({channel:'chrome',args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  const page=await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(app.url);
  await page.getByRole('button',{name:'继续',exact:true}).first().click();
  const selected='[data-row-key^="session:"][aria-selected="true"]';
  let previous;
  for(const {id,route} of cases()) {
    const {model,provider}=route;
    if(seen.has(model+':'+id)) continue;
    if(previous) await page.getByRole('button',{name:'新建会话',exact:true}).first().click();
    await page.waitForFunction(([sel,prev])=>{
      const key=document.querySelector(sel)?.dataset.rowKey;
      return key && key!==prev && document.querySelector('[data-composer-input]')?.isContentEditable && !document.querySelector('.zm-next-reply span');
    },[selected,previous]);
    previous=await page.locator(selected).getAttribute('data-row-key');
    await page.evaluate(async replyModel=>{
      const store=window.zmConversation;
      if(store.read().replyModel?.model!==replyModel.model) await store.request({replyModel});
      if(store.read().replyModel.model!==replyModel.model) throw Error('模型切换失败');
    },{model,provider});
    const row=active={id,model};
    const editor=page.locator('[data-composer-input]').last();
    await editor.click();
    await page.keyboard.insertText(samples[id-1][0]);
    const visible=page.evaluate(()=>new Promise(resolve=>{
      const start=performance.now();
      function frame() {
        const el=document.querySelector('.zm-next-reply span');
        if (el?.checkVisibility({opacityProperty:true,visibilityProperty:true}) && el.getBoundingClientRect().width)
          return resolve({at:Date.now(),text:el.textContent});
        if(performance.now()-start>4600) return resolve(null);
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }));
    await editor.press('Enter');
    const found=await visible;
    if(row.error || !row.status) throw Error(id+' '+(row.error||'缺少推荐请求'));
    if(found) {
      if(found.text!==row.text) throw Error('灰字和模型结果不一致');
      row.visible=found.at-row.end;
    } else if(row.status==='ok') row.status='not-visible';
    if (!live && row.status!==(id===2?'skip':'ok')) throw Error('模拟结果与预期不符');
    await record(row);
    console.log(id,model,row.status,row.ms,row.visible??'-',row.text??'');
    if (/^http-(401|402|403|429)$/.test(row.status)) break;
  }
} finally {
  probe?.close();
  await browser?.close();
  if(child) await terminateChild(child);
  fixture.close();
  fixture.closeAllConnections();
  await gateway?.close();
  await rm(base,{recursive:true,force:true,maxRetries:3});
}
