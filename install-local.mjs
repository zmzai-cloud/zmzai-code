import { cp, lstat, rename as fsRename, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
async function exists(path) { try { await lstat(path); return true; } catch (error) { if(error.code==='ENOENT') return false; throw error; } }
export async function installLocal({ source, target, isRunning, verify, copy = (a,b) => cp(a,b,{recursive:true,errorOnExist:true,force:false}), rename = fsRename }) {
  const backup = `${target}.old`, stage = `${target}.stage-${randomBytes(8).toString('hex')}.app`;
  if (await isRunning()) throw Error('Lectern 正在运行');
  if (await exists(backup)) throw Error('原版备份已存在，拒绝覆盖');
  const old = await lstat(target); if (!old.isDirectory() || old.isSymbolicLink()) throw Error('原应用路径无效');
  try {
    await copy(source,stage);
    if (!await verify(stage)) throw Error('新应用签名校验失败');
    if (await isRunning()) throw Error('Lectern 正在运行');
    if (await exists(backup)) throw Error('原版备份已存在，拒绝覆盖');
    await rename(target,backup);
    try { await rename(stage,target); }
    catch (error) { try { await rename(backup,target); } catch { throw Error(`落位失败且自动恢复失败，原版保留在 ${backup}`); } throw error; }
  } finally {
    if (await exists(stage)) await rm(stage,{recursive:true,force:true});
  }
  return {backup, target};
}

export async function updateLocal({ source, target, isRunning, verify, copy, rename = fsRename }) {
  if (await isRunning()) throw Error('Lectern 正在运行');
  const backup = `${target}.old`;
  const retained = await exists(backup) ? `${backup}.retained-${randomBytes(8).toString('hex')}` : null;
  if (retained) await rename(backup, retained);
  try {
    const result = await installLocal({ source, target, isRunning, verify, ...(copy ? { copy } : {}), rename });
    return { ...result, retained };
  } catch (error) {
    if (retained && !await exists(backup)) {
      try { await rename(retained, backup); } catch { throw Error(`更新失败且原回滚点未恢复，备份位于 ${retained}`); }
    }
    throw error;
  }
}
