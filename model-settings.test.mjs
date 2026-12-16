import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { accountSettings, writeModelSettings } from './model-settings.mjs';

const origin = 'https://auth.example.test';
const filename = dir => join(dir,'cordis.patch.yml');
const read = async dir => JSON.parse(await readFile(filename(dir),'utf8'));
const patch = () => [
  {id:'agent-default-model', config:{provider:'zmzai-relay',model:'new'}},
  {id:'llm-pi-ai', config:{providers:{'zmzai-relay':{baseURL:'http://127.0.0.1:1234/relay'}}}},
];
async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(),'code-model-test-'));
  t.after(() => rm(home,{recursive:true,force:true}));
  return home;
}

test('按认证站点和稳定账号 ID 分目录，手动登录不会认领旧凭据', async t=>{
  const home = await fixture(t);
  await assert.rejects(accountSettings(home,origin,''),/确认当前账号/);
  const a = await accountSettings(home,origin,'a');
  const a2 = await accountSettings(home,origin,'a',{restored:true});
  const b = await accountSettings(home,origin,'b');
  const other = await accountSettings(home,'https://other.example.test','a');
  assert.deepEqual(a,a2);
  assert.notEqual(a.dir,b.dir);
  assert.notEqual(a.credentials,b.credentials);
  assert.notEqual(a.dir,other.dir);
  assert.equal(a.legacy,false);
});

test('从旧 YAML 保留自定义提供商及默认模型，刷新 Relay 地址，删除后不再导入',async t=>{
  const home = await fixture(t);
  const old = `- id: llm-pi-ai
  config:
    providers:
      zmzai-relay: {baseURL: "http://127.0.0.1:99/relay"}
      team: {baseURL: "https://example.test/v1", apiKeyEnv: TEAM_API_KEY, models: [{id: demo}]}
- id: agent-default-model
  config: {provider: team, model: demo}
`;
  await writeFile(filename(home),old);
  const a=await accountSettings(home,origin,'a',{restored:true});
  const b=await accountSettings(home,origin,'b',{restored:true});
  assert.equal(a.legacy,true);
  assert.equal(b.legacy,false);
  await writeModelSettings(home,a,patch());
  await writeModelSettings(home,b,patch());
  const [selection, llm] = await read(a.dir);
  assert.equal(selection.config.model,'demo');
  assert.equal(llm.config.providers.team.apiKeyEnv,'TEAM_API_KEY');
  assert.equal(llm.config.providers['zmzai-relay'].baseURL,'http://127.0.0.1:1234/relay');
  assert.deepEqual(Object.keys((await read(b.dir))[1].config.providers),['zmzai-relay']);
  await writeFile(filename(a.dir),JSON.stringify(patch()));
  await writeModelSettings(home,a,patch());
  assert.equal((await read(a.dir))[1].config.providers.team,undefined);
  assert.equal(await readFile(filename(home),'utf8'),old);
});

test('旧渠道恢复只使用已匹配的密钥引用，不将密钥写入模型配置',async t=>{
  const home=await fixture(t);
  const a=await accountSettings(home,origin,'a',{restored:true});
  await writeFile(a.credentials,'version: 1\nrefs: {TEAM_API_KEY: fake-private-value}\n',{mode:0o600});
  const provider={name:'team',apiKey:'fake-private-value',baseURL:'https://example.test/v1',textOnlyModels:['text-model']};
  const custom={providers:JSON.stringify([provider,{...provider,name:'missing'}])};
  await writeModelSettings(home,a,patch(),{custom});
  const providers=(await read(a.dir))[1].config.providers;
  assert.equal(providers.team.apiKeyEnv,'TEAM_API_KEY');
  assert.equal(providers.team.models[0].id,'text-model');
  assert.ok(!providers.missing);
  assert.ok(!(await readFile(filename(a.dir),'utf8')).includes(provider.apiKey));
  await writeFile(filename(a.dir),JSON.stringify(patch()));
  await writeModelSettings(home,a,patch(),{custom});
  assert.ok(!(await read(a.dir))[1].config.providers.team);
});

test('配置损坏时不覆盖、不输出原文',async t=>{
  const home=await fixture(t);
  const a=await accountSettings(home,origin,'a');
  await writeFile(filename(a.dir),'[invalid sensitive-content');
  await assert.rejects(writeModelSettings(home,a,patch()),e=>/已保留/.test(e.message)&&!e.message.includes('sensitive-content'));
  assert.equal(await readFile(filename(a.dir),'utf8'),'[invalid sensitive-content');
});

test('已移除的本机网关渠道和失效的默认模型不会跨重启保留', async t => {
  const home = await fixture(t);
  const settings = await accountSettings(home, origin, 'a');
  const old = patch();
  old[1].config.providers.proxy = {
    apiKeyEnv: 'ZMZAI_RELAY_API_KEY', baseURL: 'http://127.0.0.1:99/custom/proxy',
    models: [{id: 'retired'}],
  };
  old[0].config = {provider: 'proxy', model: 'retired'};
  await writeFile(filename(settings.dir), JSON.stringify(old));
  const refreshed = patch();
  refreshed[1].config.providers.proxy = {
    apiKeyEnv: 'ZMZAI_RELAY_API_KEY', baseURL: 'http://127.0.0.1:1234/custom/proxy',
    models: [{id: 'available'}],
  };
  assert.equal(await writeModelSettings(home, settings, refreshed), 'new');
  assert.equal((await read(settings.dir))[1].config.providers.proxy.baseURL, 'http://127.0.0.1:1234/custom/proxy');
  await writeModelSettings(home, settings, patch());
  assert.equal((await read(settings.dir))[1].config.providers.proxy, undefined);
});
