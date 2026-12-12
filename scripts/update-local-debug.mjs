import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { updateLocal } from '../install-local.mjs';
const run=promisify(execFile), target='/Applications/Lectern.app';
if(!process.argv[2] || !process.argv.includes('--debug')) { console.error('用法：node scripts/update-local-debug.mjs <已验证的 Lectern.app> --debug');process.exit(2); }
async function running() {
  try { await run('/usr/bin/pgrep',['-f','^/Applications/Lectern\\.app/Contents/MacOS/Lectern($| )']); return true; }
  catch(error) { if(error.code===1)return false;throw error; }
}
async function verify(path) { try { await run('/usr/bin/codesign',['--verify','--deep','--strict',path],{maxBuffer:1024*1024}); return true; } catch { return false; } }
async function copy(a,b) { await run('/usr/bin/ditto',[a,b],{timeout:600000}); }
try {
  const result=await updateLocal({source:resolve(process.argv[2]),target,isRunning:running,verify,copy});
  console.log(`新版本已安装；上一版：${result.backup}；原有回滚点：${result.retained||'无'}`);
} catch(error) { console.error(`本机更新未完成：${error.message}`);process.exitCode=1; }
