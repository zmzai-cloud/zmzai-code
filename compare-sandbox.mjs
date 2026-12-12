import { realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';

export function sandboxProfile(paths) {
  if (process.platform !== 'darwin') throw new Error('该对照沙箱仅支持 macOS');
  if (!Array.isArray(paths) || paths.length === 0) throw new Error('必须指定可写目录');
  const allowed = [...new Set(paths.map(path => {
    if (!isAbsolute(path)) throw new Error('可写目录必须为绝对路径');
    const real = realpathSync(path);
    if (real === '/') throw new Error('不能授权整个文件系统');
    return real;
  }))];
  return `(version 1)(allow default)(deny file-write*)(allow file-write* ${allowed.map(path => `(subpath ${JSON.stringify(path)})`).join(' ')})`;
}
