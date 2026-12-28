// Explicit paid evaluation only. Append one record before each call to prevent
// accidentally replaying charged samples after an interruption.
import { appendFile, readFile } from 'node:fs/promises';
import { createKeychainStore } from '../keychain-store.mjs';
import { createBlogGateway } from '../blog-gateway.mjs';
import { relayModelChoices } from '../relay-model-refresh.mjs';
import { defaultReply, generateReply, replyContext, replyModels } from '../reply-model.mjs';
import { samples } from './reply-samples.mjs';

const [mode, file, limit='51'] = process.argv.slice(2);
if (mode!=='--live' || !file || !Number.isInteger(+limit) || +limit<1 || +limit>51)
  throw Error('仅在获准使用当前账号进行付费评测后运行 --live <本地记录路径> [1-51]');
const rows = await readFile(file,'utf8').catch(e=>{ if(e.code==='ENOENT')return ''; throw e; });
const seen = new Set(rows.trim().split('\n').filter(Boolean).map(line=>JSON.parse(line).id));
const blogUrl='https://auth.zmzai.cloud';
const store=createKeychainStore({origin:blogUrl});
const gateway=await createBlogGateway({blogUrl,relayUrl:'https://relay.zmzai.cloud/api/v1',
  sessionStore:{get:store.get,delete:async()=>{}}});
const record = row=>appendFile(file,JSON.stringify(row)+'\n',{mode:0o600});
try {
  const {ok,catalog}=await gateway.restore();
  if (!ok) throw Error('请先登录 Code');
  process.env.ZMZAI_RELAY_GATEWAY_URL=gateway.url;
  process.env.ZMZAI_RELAY_API_KEY=gateway.capability;
  const routes = replyModels({settings:{describe:()=>[{ns:'llm-pi-ai',value:{providers:{
    'zmzai-relay':{api:'openai-completions',baseURL:gateway.url+'/relay',models:relayModelChoices(catalog)},
  }}}]}});
  for(let id=1;id<=+limit;id++){
    if(seen.has(id)) continue;
    const model=id===51?'glm-5.3':defaultReply.model;
    const route=routes.find(r=>r.model===model);
    if(!route) throw Error('目录缺少评测模型 '+model);
    const [user,assistant]=samples[(id-1)%samples.length];
    const parts=text=>[{type:'text',text}];
    const events=[{type:'turn/start',data:{turn:1}},
      {type:'user/message',data:{source:{kind:'user'},content:parts(user)}},
      {type:'assistant/message',data:{message:{source:{provider:route.provider},content:parts(assistant)}}}];
    const context=replyContext({eventAt:i=>events[i]},{seq:3,data:{turn:1}},route.provider);
    await record({id,model,started:Date.now()});
    const start=performance.now();
    let result;
    try {
      const {text,status,reason,usage,requestId}=await generateReply(route,context,AbortSignal.timeout(3000));
      result={text,status,reason,input:usage?.prompt_tokens,output:usage?.completion_tokens,requestId};
    } catch(e){result={status:e.name};}
    const ms=Math.round(performance.now()-start);
    await record({id,model,ms,...result});
    console.log(id,model,ms,result.status,result.text??'');
    if(/^http-(401|402|403|429)$/.test(result.status)) break;
  }
} finally { await gateway.close(); }
