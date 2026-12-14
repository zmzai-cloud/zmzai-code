import { test } from 'node:test'; import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises'; import {tmpdir} from 'node:os'; import {join} from 'node:path';
import { publishDebug, rollbackDebug } from './debug-release.mjs';
const fixtureManifest = version => ({schema:1,version,platforms:{'darwin-arm64':{path:`v${version}/ZMZAI-Code-${version}-macOS-arm64.zip`,size:7,sha512:'A'.repeat(86)+'=='}}});
function storage() { const data=new Map(); return { data, async get(k){return data.get(k)??null}, async put(k,v){data.set(k,Buffer.from(v))} }; }

test('只有远端安装包核验成功后才更新清单，并保留前一版快照',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'dsh-release-')); t.after(()=>rm(dir,{recursive:true,force:true})); const file=join(dir,'ZMZAI-Code-0.2.0-macOS-arm64.zip'); await writeFile(file,'fixture');
 const s=storage(), key='releases/zmzai-code/latest-desktop.json'; const previous=Buffer.from(JSON.stringify(fixtureManifest('0.1.0'))); await s.put(key,previous);
 await assert.rejects(publishDebug({version:'0.2.0',artifactPath:file,storage:s,verify:async()=>false,stamp:'20261212T000000Z'}),/核验/);
 assert.deepEqual(await s.get(key),previous);
 s.data.delete('releases/zmzai-code/v0.2.0/ZMZAI-Code-0.2.0-macOS-arm64.zip');
 const result=await publishDebug({version:'0.2.0',artifactPath:file,storage:s,verify:async()=>true,stamp:'20261212T000000Z'});
 assert.equal(result.manifest.version,'0.2.0'); assert.deepEqual(await s.get(result.backupKey),previous);
 assert.equal(JSON.parse((await s.get(key)).toString()).version,'0.2.0');
 await rollbackDebug({storage:s,backupKey:result.backupKey,expectedVersion:'0.2.0',verify:async()=>true});
 assert.deepEqual(await s.get(key),previous);
});

test('拒绝覆盖已发布版本或回滚过期通道',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'dsh-release-'));t.after(()=>rm(dir,{recursive:true,force:true})); const file=join(dir,'ZMZAI-Code-0.2.0-macOS-arm64.zip');await writeFile(file,'fixture');
 const s=storage();await s.put('releases/zmzai-code/v0.2.0/ZMZAI-Code-0.2.0-macOS-arm64.zip',Buffer.from('already'));
 await assert.rejects(publishDebug({version:'0.2.0',artifactPath:file,storage:s,verify:async()=>true,stamp:'20261212T000000Z'}),/已存在/);
 await s.put('releases/zmzai-code/latest-desktop.json',Buffer.from(JSON.stringify(fixtureManifest('0.3.0'))));
 await s.put('releases/zmzai-code/history/20261212T000000Z.json',Buffer.from(JSON.stringify(fixtureManifest('0.1.0'))));
 await assert.rejects(rollbackDebug({storage:s,backupKey:'releases/zmzai-code/history/20261212T000000Z.json',expectedVersion:'0.2.0',verify:async()=>true}),/变化/);
});

test('回滚到相同版本被拒绝，且清单内容保持不变',async()=>{
  const s=storage();const key='releases/zmzai-code/latest-desktop.json';
  const backup='releases/zmzai-code/history/20261212T010000Z.json';
  const current=Buffer.from(JSON.stringify(fixtureManifest('0.2.0')));
  const snapshot=Buffer.from(JSON.stringify(fixtureManifest('0.2.0')));
  await s.put(key,current);await s.put(backup,snapshot);
  await assert.rejects(rollbackDebug({storage:s,backupKey:backup,expectedVersion:'0.2.0',verify:async()=>true}),/回滚版本无效/);
  assert.deepEqual(await s.get(key),current);
  assert.deepEqual(await s.get(backup),snapshot);
});

test('回滚前必须验证旧安装包仍可下载且内容未损坏',async()=>{
 const s=storage();const key='releases/zmzai-code/latest-desktop.json';const backup='releases/zmzai-code/history/20261212T000000Z.json';
 const current=Buffer.from(JSON.stringify(fixtureManifest('0.2.0')));await s.put(key,current);await s.put(backup,Buffer.from(JSON.stringify(fixtureManifest('0.1.0'))));
 await assert.rejects(rollbackDebug({storage:s,backupKey:backup,expectedVersion:'0.2.0',verify:async()=>false}),/核验/);
 assert.deepEqual(await s.get(key),current);
});

test('首次发布可撤下调试通道清单，版本不符时不改变通道',async()=>{
 const {withdrawDebug}=await import('./debug-release.mjs');const s=storage();s.delete=async key=>{s.data.delete(key)};
 const key='releases/zmzai-code/latest-desktop.json';await s.put(key,Buffer.from(JSON.stringify(fixtureManifest('0.1.0'))));
 await assert.rejects(withdrawDebug({storage:s,expectedVersion:'0.2.0'}),/变化/);
 assert.notEqual(await s.get(key),null);
 await withdrawDebug({storage:s,expectedVersion:'0.1.0'});assert.equal(await s.get(key),null);
});

for (const target of ['通道', '快照']) for (const mutation of ['替换', '删除']) {
  test('核验期间' + target + '被' + mutation + '，拒绝写入过期的回滚结果', async () => {
    const s=storage(), current='releases/zmzai-code/latest-desktop.json';
    const backupKey='releases/zmzai-code/history/20261212T000000Z.json';
    await s.put(current,JSON.stringify(fixtureManifest('1.0.0')));
    await s.put(backupKey,JSON.stringify(fixtureManifest('0.1.5')));
    const key=target==='通道'?current:backupKey;
    let expected;
    await assert.rejects(rollbackDebug({storage:s,backupKey,expectedVersion:'1.0.0',verify:async()=>{
      if(mutation==='删除') s.data.delete(key);
      else await s.put(key, Buffer.concat([await s.get(key),Buffer.from('\n')]));
      expected=await s.get(current);
      return true;
    }}));
    assert.deepEqual(await s.get(current),expected);
  });
}

test('独立品牌下载地址只允许固定通道，已发布的文件不能被覆盖', async t => {
  const { publishDownload }=await import('./debug-release.mjs');
  const dir=await mkdtemp(join(tmpdir(),'code-download-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const artifactPath=join(dir,'ZMZAI-Code-1.0.0-macOS-arm64.zip');
  await writeFile(artifactPath,'content');
  const s=storage(), key='releases/zmzai-code/v1.0.0/ZMZAI-Code-1.0.0-macOS-arm64.zip';
  let uploads=0;
  s.putFile=async (dest, file)=>{assert.equal(dest,key);assert.equal(file,artifactPath);uploads++;await s.put(dest,'content');};
  const args={storage:s,version:'1.0.0',artifactPath,verify:async asset=>asset.key===key&&asset.size===7&&asset.sha512.length===88};
  await assert.rejects(publishDownload({...args, version:'../test'}));
  assert.equal(await publishDownload(args),key);
  assert.equal(await publishDownload(args),key);
  await assert.rejects(publishDownload({...args,verify:async()=>false}),/核验/);
  assert.equal(uploads,1);
  const result = await publishDebug({...args,stamp:'20261212T000000Z'});
  assert.equal('releases/zmzai-code/' + result.manifest.platforms['darwin-arm64'].path, key);
  assert.equal(uploads,1);
});

test('复用已上传的 ZIP 时只做一次公开整包核验，失败时不更新清单', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'code-map-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const artifactPath = join(dir, 'ZMZAI-Code-1.0.0-macOS-arm64.zip');
  await writeFile(artifactPath, 'fixture');
  const s = storage(), events = [];
  s.exists = async () => true;
  const read = s.get;
  s.get = async key => { assert.ok(!key.endsWith('.zip')); return read(key); };
  s.publishMap = async (key, path, size) => {
    events.push([key, path, size]);
  };
  const args = { storage:s, artifactPath, version:'1.0.0', stamp:'20261212T000000Z' };
  await assert.rejects(publishDebug({...args, verify:async () => false}), /核验/);
  assert.equal(s.data.size, 0);
  await publishDebug({...args, verify:async () => { events.push('verified'); return true; }});
  assert.deepEqual(events, ['verified', ['releases/zmzai-code/v1.0.0/ZMZAI-Code-1.0.0-macOS-arm64.zip', artifactPath, 7]]);
});
