import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
const prefix = 'releases/zmzai-code', stable = `${prefix}/latest-desktop.json`;
function versionParts(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw Error('版本无效');
  const parts=version.split('.').map(Number); if(!parts.every(Number.isSafeInteger)) throw Error('版本无效'); return parts;
}
function newer(version, previous) { const a=versionParts(version),b=versionParts(previous); for(let i=0;i<3;i++) if(a[i]!==b[i]) return a[i]>b[i]; return false; }
function parseManifest(data) {
  const item=JSON.parse(data.toString('utf8')); if(item?.schema!==1) throw Error('更新清单无效'); versionParts(item.version);
  const asset=item.platforms?.['darwin-arm64'];
  if(asset?.path!==`v${item.version}/ZMZAI-Code-${item.version}-macOS-arm64.zip` || !Number.isSafeInteger(asset.size) || asset.size<=0 || asset.size>2**31 || !/^[A-Za-z0-9+/]{86}==$/.test(asset.sha512)) throw Error('更新清单无效');
  return item;
}
async function digest(path) { const hash=createHash('sha512'); for await (const block of createReadStream(path)) hash.update(block); return hash.digest('base64'); }
export async function publishDebug({version,artifactPath,storage,verify,stamp}) {
  versionParts(version);
  if(!/^\d{8}T\d{6}Z$/.test(stamp)) throw Error('时间戳无效');
  const filename=`ZMZAI-Code-${version}-macOS-arm64.zip`; if(basename(artifactPath)!==filename) throw Error('安装包名称无效');
  const file=await stat(artifactPath); if(!file.isFile()||file.size<=0||file.size>2**31) throw Error('安装包大小无效');
  const key=`${prefix}/v${version}/${filename}`, old=await storage.get(stable);
  if(old&&!newer(version,parseManifest(old).version)) throw Error('版本必须高于现有版本');
  const staged=await (storage.exists ? storage.exists(key) : storage.get(key));
  const hash=await digest(artifactPath);
  // 有 HEAD 的存储只需一次公开下载校验，避免再拉取一份完整安装包。
  if (!staged) {
    if (storage.putFile) await storage.putFile(key, artifactPath);
    else await storage.put(key, await readFile(artifactPath));
  } else if (!storage.exists && (staged.length !== file.size ||
      createHash('sha512').update(staged).digest('base64') !== hash)) {
    throw Error('版本文件已存在');
  }
  if(!await verify({key,size:file.size,sha512:hash})) throw Error('远端安装包核验失败');
  if (storage.publishMap) {
    try { await storage.publishMap(key, artifactPath, file.size); }
    catch { console.warn('未能发布分块索引，此版本使用完整下载'); }
  }
  const current=await storage.get(stable);
  if(!((old===null&&current===null)||(old&&current&&old.equals(current)))) throw Error('更新通道已变化');
  let backupKey=null;
  if(old){backupKey=`${prefix}/history/${stamp}.json`;if(await storage.get(backupKey))throw Error('备份已存在');await storage.put(backupKey,old);}
  const manifest={schema:1,version,platforms:{'darwin-arm64':{path:`v${version}/${filename}`,size:file.size,sha512:hash}}};
  const body=Buffer.from(JSON.stringify(manifest,null,2)+'\n'); await storage.put(stable,body);
  const published=await storage.get(stable); if(!published||!body.equals(published)) throw Error('发布清单回读不一致');
  return {manifest,backupKey};
}
export async function rollbackDebug({storage,backupKey,expectedVersion,verify}) {
  versionParts(expectedVersion);
  if(!/^releases\/zmzai-code\/history\/\d{8}T\d{6}Z\.json$/.test(backupKey)) throw Error('回滚快照路径无效');
  const current=await storage.get(stable), previous=await storage.get(backupKey);
  if(!current||parseManifest(current).version!==expectedVersion) throw Error('更新通道已变化');
  if(!previous) throw Error('回滚快照不存在');
  const older=parseManifest(previous);if(!newer(expectedVersion,older.version))throw Error('回滚版本无效');
  const asset=older.platforms['darwin-arm64'];
  if(typeof verify!=='function'||!await verify({key:`${prefix}/${asset.path}`,size:asset.size,sha512:asset.sha512})) throw Error('回滚安装包核验失败');
  // Verification streams a large ZIP. A channel or snapshot may change while it downloads.
  const [head, snapshot] = await Promise.all([storage.get(stable), storage.get(backupKey)]);
  if (!head?.equals(current) || !snapshot?.equals(previous)) throw Error('更新通道或回滚快照已变化');
  await storage.put(stable,previous);const checked=await storage.get(stable);if(!checked||!previous.equals(checked))throw Error('回滚清单回读不一致');return older.version;
}
export async function withdrawDebug({storage,expectedVersion}) {
  versionParts(expectedVersion);
  const current=await storage.get(stable);
  if(!current||parseManifest(current).version!==expectedVersion) throw Error('更新通道已变化');
  await storage.delete(stable);
  if(await storage.get(stable)) throw Error('撤下清单后回读失败');
}

// 只预上传和校验安装包，不切换在线更新清单。
export async function publishDownload({ version, artifactPath, storage, verify }) {
  versionParts(version);
  if (basename(artifactPath) !== `ZMZAI-Code-${version}-macOS-arm64.zip`) throw Error('安装包名称无效');
  const file = await stat(artifactPath);
  if (!file.isFile() || !file.size || file.size > 2 ** 31) throw Error('安装包大小无效');
  const key = `releases/zmzai-code/v${version}/ZMZAI-Code-${version}-macOS-arm64.zip`;
  const sha512 = await digest(artifactPath);
  if (!(storage.exists ? await storage.exists(key) : await storage.get(key))) await storage.putFile(key, artifactPath);
  if (!await verify({ key, size: file.size, sha512 })) throw Error('公开下载包核验失败');
  return key;
}
