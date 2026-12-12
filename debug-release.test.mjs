import { test } from 'node:test'; import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises'; import {tmpdir} from 'node:os'; import {join} from 'node:path';
import { publishDebug, rollbackDebug } from './debug-release.mjs';
const fixtureManifest = version => ({schema:1,version,platforms:{'darwin-arm64':{path:`v${version}/Lectern-${version}-arm64-mac.zip`,size:7,sha512:'A'.repeat(86)+'=='}}});
function storage() { const data=new Map(); return { data, async get(k){return data.get(k)??null}, async put(k,v){data.set(k,Buffer.from(v))} }; }

test('只有远端安装包核验成功后才更新清单，并保留前一版快照',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'dsh-release-')); t.after(()=>rm(dir,{recursive:true,force:true})); const file=join(dir,'Lectern-0.2.0-arm64-mac.zip'); await writeFile(file,'fixture');
 const s=storage(), key='releases/lectern-dsh/latest-desktop.json'; const previous=Buffer.from(JSON.stringify(fixtureManifest('0.1.0'))); await s.put(key,previous);
 await assert.rejects(publishDebug({version:'0.2.0',artifactPath:file,storage:s,verify:async()=>false,stamp:'20261212T000000Z'}),/核验/);
 assert.deepEqual(await s.get(key),previous);
 s.data.delete('releases/lectern-dsh/v0.2.0/Lectern-0.2.0-arm64-mac.zip');
 const result=await publishDebug({version:'0.2.0',artifactPath:file,storage:s,verify:async()=>true,stamp:'20261212T000000Z'});
 assert.equal(result.manifest.version,'0.2.0'); assert.deepEqual(await s.get(result.backupKey),previous);
 assert.equal(JSON.parse((await s.get(key)).toString()).version,'0.2.0');
 await rollbackDebug({storage:s,backupKey:result.backupKey,expectedVersion:'0.2.0',verify:async()=>true});
 assert.deepEqual(await s.get(key),previous);
});

test('拒绝覆盖已发布版本或回滚过期通道',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'dsh-release-'));t.after(()=>rm(dir,{recursive:true,force:true})); const file=join(dir,'Lectern-0.2.0-arm64-mac.zip');await writeFile(file,'fixture');
 const s=storage();await s.put('releases/lectern-dsh/v0.2.0/Lectern-0.2.0-arm64-mac.zip',Buffer.from('already'));
 await assert.rejects(publishDebug({version:'0.2.0',artifactPath:file,storage:s,verify:async()=>true,stamp:'20261212T000000Z'}),/已存在/);
 await s.put('releases/lectern-dsh/latest-desktop.json',Buffer.from(JSON.stringify(fixtureManifest('0.3.0'))));
 await s.put('releases/lectern-dsh/history/20261212T000000Z.json',Buffer.from(JSON.stringify(fixtureManifest('0.1.0'))));
 await assert.rejects(rollbackDebug({storage:s,backupKey:'releases/lectern-dsh/history/20261212T000000Z.json',expectedVersion:'0.2.0',verify:async()=>true}),/变化/);
});

test('回滚前必须验证旧安装包仍可下载且内容未损坏',async()=>{
 const s=storage();const key='releases/lectern-dsh/latest-desktop.json';const backup='releases/lectern-dsh/history/20261212T000000Z.json';
 const current=Buffer.from(JSON.stringify(fixtureManifest('0.2.0')));await s.put(key,current);await s.put(backup,Buffer.from(JSON.stringify(fixtureManifest('0.1.0'))));
 await assert.rejects(rollbackDebug({storage:s,backupKey:backup,expectedVersion:'0.2.0',verify:async()=>false}),/核验/);
 assert.deepEqual(await s.get(key),current);
});

test('首次发布可撤下调试通道清单，版本不符时不改变通道',async()=>{
 const {withdrawDebug}=await import('./debug-release.mjs');const s=storage();s.delete=async key=>{s.data.delete(key)};
 const key='releases/lectern-dsh/latest-desktop.json';await s.put(key,Buffer.from(JSON.stringify(fixtureManifest('0.1.0'))));
 await assert.rejects(withdrawDebug({storage:s,expectedVersion:'0.2.0'}),/变化/);
 assert.notEqual(await s.get(key),null);
 await withdrawDebug({storage:s,expectedVersion:'0.1.0'});assert.equal(await s.get(key),null);
});
