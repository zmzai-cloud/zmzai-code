import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { publishDownload, publishDebug, rollbackDebug, withdrawDebug } from '../debug-release.mjs';

// 新版更新清单与历史通道独立。
const prefix = 'releases/zmzai-code/';
const command = process.argv[2];
if (!['download', 'publish', 'rollback', 'withdraw'].includes(command) || !process.argv.includes('--debug')) {
  console.error('用法：download --debug；publish --debug；rollback <快照对象键> <当前版本> --debug；withdraw <当前版本> --debug'); process.exit(2);
}
const configFile = process.env.ZMZAI_RELEASE_CONFIG || process.env.LECTERN_RELEASE_CONFIG || new URL('../.env.release', import.meta.url);
const config = {};
for (const line of (await readFile(configFile, 'utf8')).split('\n')) {
  const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (match) config[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
}
for (const key of ['OSS_REGION', 'OSS_BUCKET', 'OSS_ACCESS_KEY_ID', 'OSS_ACCESS_KEY_SECRET']) if (!config[key]) throw Error(`缺少发布配置 ${key}`);
const require = createRequire(import.meta.url);
const OSS = require('ali-oss');
const client = new OSS({ region: config.OSS_REGION, bucket: config.OSS_BUCKET, endpoint: config.OSS_ENDPOINT || undefined, accessKeyId: config.OSS_ACCESS_KEY_ID, accessKeySecret: config.OSS_ACCESS_KEY_SECRET, stsToken: config.OSS_SESSION_TOKEN || undefined, secure: true, timeout: 600000 });
const publicBase = 'https://zmzai.oss-cn-beijing.aliyuncs.com/';
const assertKey = key => { if (!key.startsWith(prefix) || key.includes('..')) throw Error('拒绝写入调试通道外的对象'); };
const headers = key => ({ 'x-oss-object-acl': 'public-read', 'Content-Type': key.endsWith('.json') ? 'application/json' : 'application/octet-stream', 'Cache-Control': key.endsWith('latest-desktop.json') ? 'no-cache' : 'public, max-age=31536000, immutable' });
const absent = error => error.code === 'NoSuchKey' || error.status === 404;
const storage = {
  async get(key) { assertKey(key); try { return Buffer.from((await client.get(key)).content); } catch (error) { if (absent(error)) return null; throw error; } },
  async exists(key) { assertKey(key); try { await client.head(key); return true; } catch (error) { if (absent(error)) return false; throw error; } },
  async put(key, body) { assertKey(key); await client.put(key, body, { headers: headers(key) }); },
  async putFile(key, path) { assertKey(key); await client.put(key, path, { headers: { ...headers(key), 'x-oss-forbid-overwrite': 'true' } }); },
  async publishMap(key, path, size) {
    assertKey(key);
    const map = await readFile(path + '.blockmap');
    require('../electron/differential.cjs').parseMap(map, size);
    const target = key + '.blockmap';
    if (!await storage.exists(target)) await storage.putFile(target, path + '.blockmap');
    if (!map.equals(await storage.get(target))) throw Error('分块索引校验失败');
  },
  async delete(key) { assertKey(key); await client.delete(key); },
};
async function verify({ key, size, sha512 }) {
  const response = await fetch(publicBase + key, { redirect: 'error', signal: AbortSignal.timeout(600000) });
  if (!response.ok || !response.body) return false;
  const hash = createHash('sha512'); let count = 0;
  for await (const chunk of response.body) { count += chunk.length; if (count > size) return false; hash.update(chunk); }
  return count === size && hash.digest('base64') === sha512;
}
try {
  if (command === 'download') {
    const { version } = JSON.parse(await readFile('package.json', 'utf8'));
    const artifactPath = resolve(`dist/ZMZAI-Code-${version}-macOS-arm64.zip`);
    const key = await publishDownload({ version, artifactPath, storage, verify });
    console.log('公开下载已核验 ' + publicBase + key);
  } else if (command === 'publish') {
    const pkg = JSON.parse(await readFile('package.json', 'utf8'));
    const artifactPath = resolve(`dist/ZMZAI-Code-${pkg.version}-macOS-arm64.zip`);
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const result = await publishDebug({ version: pkg.version, artifactPath, storage, verify, stamp });
    console.log(`调试版 ${result.manifest.version} 已发布并回读校验；旧清单：${result.backupKey || '无'}。`);
  } else if (command === 'rollback') {
    const version = await rollbackDebug({ storage, backupKey: process.argv[3], expectedVersion: process.argv[4], verify });
    console.log(`调试通道清单已恢复到 ${version}；已安装新版的客户端需使用本地回滚。`);
  } else {
    await withdrawDebug({ storage, expectedVersion: process.argv[3] });
    console.log('调试通道清单已撤下；已安装客户端需使用本地回滚。');
  }
} catch (error) {
  const code = typeof error.code === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(error.code) ? error.code : null;
  const message = typeof error.message === 'string' && /^[\u4e00-\u9fffA-Za-z0-9 ，：、-]{1,120}$/.test(error.message) ? error.message : '请求或校验失败';
  console.error(`调试发布未完成：${code || message}`); process.exitCode = 1;
}
