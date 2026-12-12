import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { mkdir, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { installLocal } from '../install-local.mjs';
const run=promisify(execFile), target='/Applications/Lectern.app';
const source=resolve(process.argv[2]||'');
if(!process.argv[2] || !process.argv.includes('--debug')) { console.error('用法：node scripts/install-local-debug.mjs <已验证的 Lectern.app> --debug');process.exit(2); }
async function exists(path) { try { await lstat(path); return true; } catch (error) { if(error.code==='ENOENT') return false; throw error; } }
async function running() {
  try { await run('/usr/bin/pgrep',['-f','^/Applications/Lectern\\.app/Contents/MacOS/Lectern($| )']); return true; }
  catch(error) { if(error.code===1)return false;throw error; }
}
async function verify(path) { try { await run('/usr/bin/codesign',['--verify','--deep','--strict',path],{maxBuffer:1024*1024}); return true; } catch { return false; } }
async function copy(a,b) { await run('/usr/bin/ditto',[a,b],{timeout:600000}); }
try {
  if(await running()) throw Error('Lectern 正在运行，请先关闭');
  if(await exists(`${target}.old`)) throw Error('本地回滚备份已存在，拒绝覆盖');
  if(!await verify(source)) throw Error('新应用签名校验失败');
  const backupRoot=join(homedir(),'Library','Application Support','zmzai-dsh-backups');
  const archive=join(backupRoot,'Lectern-before-dsh.app');
  if(await exists(archive)) throw Error('持久原版备份已存在，拒绝覆盖');
  await mkdir(backupRoot,{recursive:true,mode:0o700});
  await copy(target,archive);
  if(!await verify(archive)) throw Error('持久原版备份校验失败，未替换应用');
  const result=await installLocal({source,target,isRunning:running,verify,copy});
  console.log(`已安装调试版；即时回滚备份：${result.backup}；持久原版备份：${archive}`);
} catch(error) { console.error(`本机替换未完成：${error.message}`); process.exitCode=1; }
