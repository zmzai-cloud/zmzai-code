import test from 'node:test';
import assert from 'node:assert/strict';
import { choices, ask } from './electron/yunzai/chat.mjs';
const models=[{channel:'zmzai-relay', model:'m',crossChannel:true},{channel:'demo2',model:'m2',crossChannel:true}];
const input={channel:'demo2',model:'m2',prompt:'解释这个结果',snippets:[{id:'manual',label:'手动选取',text:'选中内容'}],confirmed:true,crossConfirmed:true};
test('云崽问答只列可识别渠道的模型，强制用户确认，丢弃未选数据和密钥',async()=>{
  assert.deepEqual(choices([{id:'m'}],JSON.stringify([{name:'demo2',apiKey:'secret',models:[{id:'m2'}]},{name:'../invalid',models:[{id:'bad'}]}])),models);
  const sent=[];
  const gateway={url:'http://127.0.0.1:1234',capability:'local'};
  const post=async (url,opts)=>{sent.push([url,JSON.parse(opts.body)]);return Response.json({choices:[{message:{content:'仅供参考'}}]});};
  for (const change of [{channel:'no'},{model:'no'},{confirmed:false},{crossConfirmed:false},{prompt:''}])
    await assert.rejects(ask(gateway,models,{...input,...change},undefined,post));
  assert.equal(sent.length,0);
  const result=await ask(gateway,models,{...input,history:'secret'},undefined,post);
  assert.deepEqual(result,{text:'仅供参考'});
  assert.equal(sent[0][0],'http://127.0.0.1:1234/custom/demo2/chat/completions');
  assert.match(JSON.stringify(sent),/选中内容/);
  assert.doesNotMatch(JSON.stringify(sent),/secret|tools/);
});
