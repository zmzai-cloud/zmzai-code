import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

const helper = fileURLToPath(new URL('./keychain-helper.swift', import.meta.url));
const binary = fileURLToPath(new URL('./assets/keychain-helper', import.meta.url));
export function keychainCommand({ helper: source = helper, binary: compiled = binary, exists = existsSync } = {}) {
  return exists(compiled) ? { executable: compiled, prefix: [] } : { executable: '/usr/bin/swift', prefix: [source] };
}
async function invokeKeychain(action, service, value = '') {
  if (process.platform !== 'darwin') throw new Error('当前系统尚不支持安全会话存储');
  return new Promise((resolve, reject) => {
    const command = keychainCommand();
    const child = spawn(command.executable, [...command.prefix, action, service], { stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [], err = [];
    child.stdout.on('data', chunk => out.push(chunk)); child.stderr.on('data', chunk => err.push(chunk));
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve(Buffer.concat(out).toString('utf8')) : reject(new Error(`无法访问系统钥匙串：${Buffer.concat(err).toString('utf8').slice(0, 256)}`)));
    child.stdin.on('error', () => {}); child.stdin.end(value);
  });
}
export function createKeychainStore({ origin, namespace = 'cloud.zmzai.dsh.session', invoke = invokeKeychain }) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Blog 地址必须为 HTTPS');
  if (!/^[a-zA-Z0-9.-]{1,100}$/.test(namespace)) throw new Error('钥匙串命名空间无效');
  // 官方域名迁移后沿用原钥匙串条目，自定义服务仍按完整 origin 隔离。
  const accountOrigin = url.origin === 'https://blog.zmzai.cloud' ? 'https://muzhi.zmzai.cloud' : url.origin;
  const service = `${namespace}.${createHash('sha256').update(accountOrigin).digest('hex')}`;
  return {
    get: async () => (await invoke('get', service)) || null,
    set: async value => { await invoke('set', service, value); },
    delete: async () => { await invoke('delete', service); },
  };
}
