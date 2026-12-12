import { mkdir, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { homedir } from 'node:os';
import { createMuzhiGateway } from './muzhi-gateway.mjs';
import { createLoginHandler } from './muzhi-web.mjs';
import { sandboxProfile } from './compare-sandbox.mjs';
import { createKeychainStore } from './keychain-store.mjs';

const root = dirname(fileURLToPath(import.meta.url));
export function resolveDshHome({ platform = process.platform, homeDir = homedir(), env = process.env } = {}) {
  if (env.ZMZAI_DSH_HOME) return resolve(env.ZMZAI_DSH_HOME);
  if (platform === 'darwin') return join(homeDir, 'Library', 'Application Support', 'zmzai-dsh');
  if (platform === 'win32') return join(env.APPDATA || join(homeDir, 'AppData', 'Roaming'), 'zmzai-dsh');
  return join(env.XDG_DATA_HOME || join(homeDir, '.local', 'share'), 'zmzai-dsh');
}
const home = resolveDshHome();
const runtimeFile = join(home, 'runtime.json');
const freePort = () => new Promise((resolve, reject) => { const s = createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)); }); });

export async function startDsh(catalog, gateway, { modelId, homeDir = home, executable = process.execPath, dshPath = join(root, 'node_modules/@deepseek-ai/dsh/lib/bin.js'), sandboxDirs, tempDir, browserPicker = false, onChild = () => {} } = {}) {
  const models = (catalog.models ?? []).filter(m => typeof m.model === 'string').map(m => ({
    id: m.model,
    ...(m.maxInputTokens > 0 ? { contextWindow: m.maxInputTokens } : {}),
    ...(m.maxOutputTokens > 0 ? { maxTokens: m.maxOutputTokens } : {}),
    ...(Array.isArray(m.allowedReasoningEfforts) && m.allowedReasoningEfforts.some(x => x !== 'off') ? { reasoningEfforts: Object.fromEntries(m.allowedReasoningEfforts.map(x => [x, x])) } : {}),
  }));
  if (!models.length) throw new Error('Relay 没有返回可用模型');
  const model = modelId || models[0].id;
  if (!models.some(m => m.id === model)) throw new Error('指定模型不可用');
  await mkdir(homeDir, { recursive: true, mode: 0o700 });
  const patch = [
    { id: 'agent-default-model', config: { provider: 'zmzai-relay', model } },
    { id: 'llm-pi-ai', config: { providers: { 'zmzai-relay': { displayName: 'zmzai Relay', apiKeyEnv: 'ZMZAI_RELAY_API_KEY', api: 'openai-completions', baseURL: `${gateway.url}/relay`, models } } } },
    { id: 'locale', config: { preference: 'zh' } },
    ...(browserPicker ? [
      { id: 'directory-picker', disabled: true },
      { insert: [
        { id: 'compare-directory-picker', name: '@deepseek-ai/dsh-host-directory-picker-browse' },
        { id: 'compare-directory-picker-ui', name: '@deepseek-ai/dsh-client-ui-directory-picker-browse' },
      ] },
    ] : []),
  ];
  await writeFile(join(homeDir, 'cordis.patch.yml'), JSON.stringify(patch, null, 2) + '\n', { mode: 0o600 });
  const port = await freePort();
  const args = [dshPath, 'web', '--port', String(port), '--no-open'];
  const command = sandboxDirs ? '/usr/bin/sandbox-exec' : executable;
  const launchArgs = sandboxDirs ? ['-p', sandboxProfile(sandboxDirs), executable, ...args] : args;
  const child = spawn(command, launchArgs, { cwd: process.cwd(), env: { ...process.env, ...(tempDir ? { TMPDIR: tempDir } : {}), DSH_HOME: homeDir, ZMZAI_RELAY_API_KEY: gateway.capability }, stdio: ['ignore', 'pipe', 'pipe'] });
  onChild(child);
  const url = await new Promise((resolve, reject) => {
    let output = ''; const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error('DSH 启动超时')); }, 30000);
    child.stdout.on('data', chunk => { output += chunk; const found = output.match(new RegExp(`http://127\\.0\\.0\\.1:${port}/\\?token=[^\\s]+`)); if (found) { clearTimeout(timer); resolve(found[0]); } if (output.length > 16384) output = output.slice(-8192); });
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`DSH 启动退出：${code}`)); });
    child.stderr.on('data', () => {});
  });
  return { url, child, model };
}

export async function restoreAndStart(gateway, start) {
  const result = await gateway.restore();
  return result.ok ? start(result.catalog) : null;
}

export async function logoutDesktop(gateway, stop, send) {
  let ok = false;
  try { ok = (await gateway.logout()).ok; } catch { ok = false; }
  send({ type: 'logout-result', ok });
  await stop();
}

export async function terminateChild(child, timeoutMs = 5000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    let done = false;
    const finish = () => { if (done) return; done = true; clearTimeout(timer); child.removeListener('exit', finish); resolve(); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(); }, timeoutMs);
    child.once('exit', finish);
    if (!child.kill('SIGTERM')) finish();
  });
}

export async function main() {
  const token = randomBytes(24).toString('hex');
  let dsh, gateway;
  const send = message => { if (process.connected && process.send) process.send(message); };
  const muzhiUrl = process.env.MUZHI_URL || 'https://muzhi.zmzai.cloud';
  const store = createKeychainStore({ origin: muzhiUrl, ...(process.env.ZMZAI_KEYCHAIN_NAMESPACE ? { namespace: process.env.ZMZAI_KEYCHAIN_NAMESPACE } : {}) });
  const start = async catalog => {
    const comparison = process.env.DSH_COMPARE_SANDBOX === '1';
    const tempDir = join(home, 'compare-tmp');
    if (comparison) { await mkdir(home, { recursive: true, mode: 0o700 }); await mkdir(tempDir, { recursive: true, mode: 0o700 }); }
    const result = await startDsh(catalog, gateway, { modelId: process.env.RELAY_MODEL, ...(comparison ? { sandboxDirs: [process.cwd(), home], tempDir, browserPicker: true } : {}) });
    dsh = result.child;
    await writeFile(runtimeFile, JSON.stringify({ dshUrl: result.url, model: result.model }) + '\n', { mode: 0o600 });
    send({ type: 'dsh-ready', url: result.url });
    console.log(`登录成功，已启动模型 ${result.model}。`);
    return result.url;
  };
  const handler = createLoginHandler({ token, start });
  gateway = await createMuzhiGateway({ muzhiUrl, relayUrl: process.env.RELAY_URL || 'https://relay.zmzai.cloud/api/v1', sessionStore: store, onHttp: handler });
  if (process.argv.includes('--logout')) {
    try {
      const result = await gateway.logout();
      console.log(result.ok ? '已退出登录并清除本机会话。' : '已清除本机会话，但无法确认远端退出。');
      if (!result.ok) process.exitCode = 1;
    } finally { await gateway.close(); }
    return;
  }
  try {
    const restored = await restoreAndStart(gateway, start);
    if (restored) console.log(`已恢复登录，请打开 ${restored}`);
    else { const url = `${gateway.url}/#${token}`; send({ type: 'login-ready', url }); console.log(`请在本机浏览器打开 ${url}`); }
  } catch (error) {
    await gateway.close();
    throw new Error(`无法恢复登录：${error.message}`);
  }
  console.log('会话保存在系统钥匙串中；按 Ctrl+C 结束，使用 --logout 退出登录。');
  const stop = async () => { await terminateChild(dsh); await gateway.close(); await rm(runtimeFile, { force: true }); process.exit(0); };
  process.on('message', message => { if (message?.type === 'logout') void logoutDesktop(gateway, stop, send); });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void stop(); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
