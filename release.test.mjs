import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, cp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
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
  await assert.rejects(metadata(rc,dir,['预发布功能'],'2026-12-14'), {code:'ENOENT'});
  assert.equal(parseTag(rc).winSetupName,'ZMZAI-Code-1.10.0-rc.1-Windows-x64-Setup.exe');
  await writeFile(join(dir,parseTag(rc).winSetupName),'setup');
  const data=await metadata(rc,dir,['预发布功能'],'2026-12-14');
  assert.equal(data.channel,'preview');
  assert.throws(()=>siteInfo(seal(data,secret,key),key,rc));
  assert.throws(()=>seal(data,secret,keys().key));
});

async function signedRelease(t) {
  const tmp=await mkdtemp(join(tmpdir(),'zmzai-release-'));
  t.after(()=>rm(tmp,{recursive:true,force:true}));
  const tag='zmzai-code-v2.3.4', {name,winName,winSetupName}=parseTag(tag);
  const dist=join(tmp,'dist');
  await mkdir(dist);
  await writeFile(join(dist,name),'fixture');
  const {secret,key}=keys();
  await writeFile(join(dist,winName),'windows');
  await writeFile(join(dist,winSetupName),'setup');
  await cp('RELEASE_NOTES.md',join(tmp,'RELEASE_NOTES.md'));
  const run=(...args)=>execFileSync(process.execPath,[resolve('scripts/release.mjs'),...args],{
    cwd:tmp,env:{...process.env,UPDATE_PUBLIC_KEY:key,UPDATE_SIGNING_KEY:secret}
  });
  run('sign',tag);
  const manifest=join(dist,'zmzai-code.json');
  const signed=JSON.parse(await readFile(manifest));
  const data=github.verifyManifest(signed,key);
  return {tmp,tag,dist,run,manifest,key,secret,signed,data};
}

test('Windows 安装版进入签名和校验清单，客户端更新仍选 ZIP', async t => {
  const {tag,dist,key,secret,signed,data}=await signedRelease(t);
  const {winName,winSetupName}=parseTag(tag);
  const setup=data.installers['win32-x64'];
  assert.equal(setup.path,'v2.3.4/ZMZAI-Code-2.3.4-Windows-x64-Setup.exe');
  assert.equal(setup.sha512,createHash('sha512').update('setup').digest('base64'));
  const checksums=await readFile(join(dist,'SHA256SUMS.txt'),'utf8');
  assert.equal(checksums.trim().split('\n').length,3);
  assert.ok(checksums.includes(setup.sha256+'  '+winSetupName+'\n'));
  assert.ok((await readFile(join(dist,'notes.md'),'utf8')).includes('推荐下载 `'+winSetupName+'`'));
  assert.throws(()=>siteInfo(signed,key,'zmzai-code-v2.3.3'));
  const info=siteInfo(signed,key,tag);
  const release=contract.selectRelease(data,'1.2.0','darwin','arm64');
  const windows=contract.selectRelease(data,'1.2.0','win32','x64');
  assert.equal(info.win_size,7);
  assert.equal(windows.name,winName);
  assert.equal(windows.size,info.win_size);
  assert.equal(info.win_setup_size,5);
  assert.equal(info.win_setup_sha256,createHash('sha256').update('setup').digest('hex'));
  assert.equal(info.win_sha256,createHash('sha256').update('windows').digest('hex'));
  const incomplete=structuredClone(data);
  delete incomplete.platforms['win32-x64'];
  assert.throws(()=>siteInfo(seal(incomplete,secret,key),key,tag));
  assert.equal(info.release_note,readReleaseNotes().join(' '));
  assert.equal(release.version,info.version);
  assert.equal(release.sha512,createHash('sha512').update('fixture').digest('base64'));
  assert.equal(info.sha256,createHash('sha256').update('fixture').digest('hex'));
  assert.equal(release.size,info.size);
  for (const invalid of [{path:windows.path},{size:0},{size:2**31},{sha256:'invalid'},{sha512:'invalid'}]) {
    const malformed=structuredClone(data);
    Object.assign(malformed.installers['win32-x64'],invalid);
    assert.throws(()=>siteInfo(seal(malformed,secret,key),key,tag),/Windows/);
  }
});

test('官网从同一签名清单生成三份下载和校验值，回滚旧版不残留 EXE', async t => {
  const {tmp,tag,run,manifest,key,secret,signed,data}=await signedRelease(t);
  const site=join(tmp,'website');
  await cp('website',site,{recursive:true,filter:file=>!/(?:^|\/)(?:_archive|\.ops|site\.tgz)(?:\/|$)/.test(file)});
  const info=siteInfo(signed,key,tag);
  const rel=join(site,'release.json');
  const render=()=>{
    run('site',tag,manifest);
    for (const step of ['sync-version','check-release']) execFileSync('python3',['scripts/'+step+'.py'],{cwd:site});
  };
  render();
  const html=await readFile(join(site,'index.html'),'utf8');
  for (const file of [...Object.values(data.platforms),data.installers['win32-x64']]) {
    assert.ok(html.includes(github.artifactURL(file.path)));
    assert.ok(html.includes(file.sha256));
  }

  // Switching Latest back to a signed ZIP-only release must remove the newer EXE.
  delete data.installers;
  await writeFile(manifest,JSON.stringify(seal(data,secret,key)));
  render();
  const legacy=JSON.parse(await readFile(rel));
  assert.equal(legacy.win_setup_size,undefined);
  assert.equal(legacy.win_setup_sha256,undefined);
  assert.equal(legacy.win_sha256,info.win_sha256);
  const legacyHTML=await readFile(join(site,'download.html'),'utf8');
  assert.ok(legacyHTML.includes(github.artifactURL(data.platforms['win32-x64'].path)));
  assert.ok(!legacyHTML.includes(parseTag(tag).winSetupName));
  assert.ok(!legacyHTML.includes(info.win_setup_sha256));
});

test('运行时、构建、发布和官网没有对象存储依赖', async () => {
  const pkg=JSON.parse(await readFile('package.json'));
  const files=['package.json','package-lock.json','scripts/release.mjs','website/scripts/prepare-live.py',
    '.github/workflows/release.yml','.github/workflows/website.yml',...pkg.build.files.filter(x=>/\.(mjs|cjs)$/.test(x))];
  for (const file of files) assert.doesNotMatch(await readFile(file,'utf8'),/ali-oss|aliyuncs\.com|OSS_ACCESS_KEY|OSS_BUCKET/i,file);
});
