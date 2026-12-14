import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import mac from './electron/mac-install.cjs';

const run = promisify(execFile);
const defaults = {
  target: join('/Applications', mac.APP),
  profile: join(homedir(), 'Library', 'Application Support', 'zmzai-code-desktop'),
};

export async function installLocal({ source, target = defaults.target, profile = defaults.profile, mode = 'install', version }) {
  if (!['install', 'update'].includes(mode)) throw Error('安装模式无效');
  const input = resolve(source);
  const info = await lstat(input);
  if (!info.isFile() && !info.isDirectory()) throw Error('请选择 ZIP 或应用包');
  const script = mac.macInstallScript({ root: target, profile, mode, source: input, version });
  try {
    await run('/bin/sh', ['-c', script], { timeout: 600000, env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } });
  } catch (error) {
    throw Error(error.stderr?.trim() || '请检查安装路径、包名、版本、签名和磁盘空间');
  }
  return { target, backup: mode === 'update' ? mac.backupPath(profile) : null };
}

export async function localCLI(mode) {
  const source = process.argv[2];
  if (!source || source.startsWith('-') || !process.argv.includes('--debug')) {
    console.error('请指定 ZMZAI Code 安装包路径并附带 --debug');
    process.exitCode = 2;
    return;
  }
  try {
    const { target, backup } = await installLocal({ source, mode });
    console.log('已安装 ' + target);
    if (backup) console.log('上一版已归档到 ' + backup);
  } catch (error) {
    console.error('本机安装未完成，' + error.message);
    process.exitCode = 1;
  }
}
