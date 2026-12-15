import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, cp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, createHash } from 'node:crypto';
import { parseTag, newer, metadata, seal, siteInfo, readReleaseNotes } from './scripts/release.mjs';
import github from './electron/github.cjs';
import contract from './electron/update-contract.cjs';

function keys() {
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  return {secret:privateKey.export({format:'der',type:'pkcs8'}).toString('base64'),
    key:publicKey.export({format:'der',type:'spki'}).toString('base64')};
}
test('正式标签严格递增，预发布不进入 Latest 或官网', async t => {
  const tag='zmzai-code-v1.10.0';
  newer(tag,'');
  newer(tag,'zmzai-code-v1.9.9');
  for (const invalid of ['1.1.0','v1','zmzai-code-v1.1.00', tag+'-rc.0',tag+'-test.1',tag+'/x'])
    assert.throws(()=>parseTag(invalid));
  for (const current of [tag,'zmzai-code-v2.0.0']) assert.throws(()=>newer(tag,current));
  const rc=tag+'-rc.1';
  const {secret,key}=keys();
  const dir=await mkdtemp(join(tmpdir(),'zmzai-preview-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await writeFile(join(dir,parseTag(rc).name),'mac');
  await assert.rejects(metadata(rc,dir,['预发布功能'],'2026-12-14'), {code:'ENOENT'});
  await writeFile(join(dir,parseTag(rc).winName),'windows');
  const data=await metadata(rc,dir,['预发布功能'],'2026-12-14');
  assert.equal(data.channel,'preview');
  assert.throws(()=>siteInfo(seal(data,secret,key),key,rc));
  assert.throws(()=>seal(data,secret,keys().key));
});

test('同一签名清单生成官网七页、客户端更新地址、中文说明与校验值', async t => {
  const tmp=await mkdtemp(join(tmpdir(),'zmzai-release-'));
  t.after(()=>rm(tmp,{recursive:true,force:true}));
  const site=join(tmp,'website');
  await cp('website',site,{recursive:true,filter:file=>!/(?:^|\/)(?:_archive|\.ops|site\.tgz)(?:\/|$)/.test(file)});
  const tag='zmzai-code-v2.3.4', file=join(tmp,parseTag(tag).name);
  await writeFile(file,'fixture');
  const {secret,key}=keys();
  await writeFile(join(tmp,parseTag(tag).winName),'windows');
  const items=readReleaseNotes();
  const data=await metadata(tag,tmp,items,'2026-12-14');
  const signed=seal(data,secret,key);
  assert.throws(()=>siteInfo(signed,key,'zmzai-code-v2.3.3'));
  const info=siteInfo(signed,key,tag);
  const release=contract.selectRelease(github.verifyManifest(signed,key),'1.2.0','darwin','arm64');
  const rel=join(site,'release.json');
  await writeFile(rel,JSON.stringify({...JSON.parse(await readFile(rel)),...info}));
  for (const step of ['sync-version','check-release']) execFileSync('python3',['scripts/'+step+'.py'],{cwd:site});
  const html=await readFile(join(site,'index.html'),'utf8');
  assert.ok(html.includes(github.artifactURL(release.path)));
  assert.ok(html.includes(info.sha256));
  const windows=contract.selectRelease(github.verifyManifest(signed,key),'1.2.0','win32','x64');
  assert.ok(html.includes(github.artifactURL(windows.path)));
  assert.ok(html.includes(info.win_sha256));
  assert.equal(info.win_size,7);
  assert.equal(info.win_sha256,createHash('sha256').update('windows').digest('hex'));
  const incomplete=structuredClone(data);
  delete incomplete.platforms['win32-x64'];
  assert.throws(()=>siteInfo(seal(incomplete,secret,key),key,tag));
  assert.equal(info.release_note,items.join(' '));
  assert.equal(release.version,info.version);
  assert.equal(release.sha512,createHash('sha512').update('fixture').digest('base64'));
  assert.equal(info.sha256,createHash('sha256').update('fixture').digest('hex'));
  assert.equal(release.size,info.size);
});

test('运行时、构建、发布和官网没有对象存储依赖', async () => {
  const pkg=JSON.parse(await readFile('package.json'));
  const files=['package.json','package-lock.json','scripts/release.mjs','website/scripts/prepare-live.py',
    '.github/workflows/release.yml','.github/workflows/website.yml',...pkg.build.files.filter(x=>/\.(mjs|cjs)$/.test(x))];
  for (const file of files) assert.doesNotMatch(await readFile(file,'utf8'),/ali-oss|aliyuncs\.com|OSS_ACCESS_KEY|OSS_BUCKET/i,file);
});
