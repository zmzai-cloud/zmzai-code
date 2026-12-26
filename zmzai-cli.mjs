// zmzai CLI：桌面工作台之外使用同一账号、同一份模型配置的 headless 入口。
// 两条链路：
//   1. 会话模式（zmzai login 登录后）：每次运行起临时本地网关，从钥匙串恢复
//      会话，用 relay-patch.mjs 生成指向该网关的新鲜补丁 + 能力令牌，再
//      spawn 内嵌 DSH headless。桌面端不必安装或运行。
//   2. 回退模式（无会话）：直接读取桌面端登录时写好的账号补丁
//      （model-accounts/*/cordis.patch.yml），直连型 provider 仍可用。
// 模型目录 → patch 行的组装与桌面端共用 relay-patch.mjs，两条链路不漂移。
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBlogGateway } from './blog-gateway.mjs';
import { createLoginHandler } from './blog-web.mjs';
import { createKeychainStore } from './keychain-store.mjs';
import { accountSettings, writeModelSettings } from './model-settings.mjs';
import { resolveBlogUrl, resolveDshHome } from './muzhi-start.mjs';
import { relayPatchRows } from './relay-patch.mjs';
import { pickModelPatch } from './zmzai-model.mjs';

export const ZMZAI_CLI_VERSION = '1.1.6';
const moduleRoot = dirname(fileURLToPath(import.meta.url));

// 定位内嵌 DSH CLI：优先本包安装树的 node_modules（npm 全局/本地安装独立包时
// packageRoot 与模块根不同——bin/ 在 packageRoot 下），回退逐级向上找最近
// 一个含 @deepseek-ai/dsh 的 node_modules（仓库源码运行、pnpm 布局均覆盖）。
export function resolveDshBin(root = moduleRoot) {
  const candidates = [root, dirname(root), dirname(dirname(root))];
  for (const base of candidates) {
    const bin = join(base, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
    if (existsSync(bin)) return bin;
  }
  let dir = root;
  while (true) {
    const bin = join(dir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
    if (existsSync(bin)) return bin;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function cliHelp({ version = ZMZAI_CLI_VERSION, bin } = {}) {
  const via = bin ? `（dsh: ${bin}）` : '（未找到内嵌 DSH，请在安装目录运行 npm ci）';
  return [
    `zmzai ${version} — ZMZAI Code headless CLI ${via}`,
    '',
    '用法：',
    '  zmzai login                       浏览器登录 ZMZAI 账号（会话保存在系统钥匙串）',
    '  zmzai logout                      退出登录并清除本机会话',
    '  zmzai status                      检查本机登录与模型配置',
    '  zmzai run [目录]                  任务从 stdin 读入，stdout 转发 DSH headless NDJSON 事件流',
    '  zmzai exec <任务文本>             单次任务，只输出 final 文本',
    '  zmzai --version                   显示 CLI 版本',
    '',
    '已登录时 run/exec 自动走本地网关（zmzai-relay）；无会话时回退读取',
    'ZMZAI Code 桌面端保存的模型配置。事件流（zmzai run）：每行一个 JSON，',
    'type 为 session/status/thinking/text/final。',
    '',
    '环境变量：ZMZAI_DSH_HOME 覆盖数据目录；ZMZAI_MODEL_PATCH 覆盖模型补丁；',
    'ZMZAI_SESSION_EPHEMERAL=1 跳过钥匙串会话（只读桌面端已保存的配置）。',
  ].join('\n');
}

// headless profile 的启动补丁：沿用桌面的本地凭据行，并关掉对 CLI 无意义的
// 桌面插件（go-bridge 只在桌面进程内可用，加载失败只是 stderr 噪音）。
const HEADLESS_PATCH = [
  { id: 'credentials', disabled: false },
  { id: 'authorization', disabled: false },
  { id: 'deepseek-account', disabled: false },
  { id: 'zmzai-go', disabled: true },
  { id: 'locale', config: { preference: 'zh' } },
];

export async function writeHeadlessPatch(homeDir) {
  const file = join(homeDir, 'cli-headless.patch.yml');
  await writeFile(file, JSON.stringify(HEADLESS_PATCH, null, 2) + '\n', { mode: 0o600 });
  return file;
}

export function buildRunArgs({ modelPatch, headlessPatch }) {
  return ['--profile', 'headless', '--patch', headlessPatch, '--patch', modelPatch, '--json'];
}

// 会话存储与桌面端同构：macOS 钥匙串；Windows / ZMZAI_SESSION_EPHEMERAL=1
// 不落盘（与 muzhi-start.mjs 的规则一致）。
export function createSessionStore({ origin, ephemeral = process.env.ZMZAI_SESSION_EPHEMERAL === '1', platform = process.platform, env = process.env } = {}) {
  if (platform === 'win32' || ephemeral) return undefined;
  try {
    return createKeychainStore({
      origin,
      ...(env.ZMZAI_KEYCHAIN_NAMESPACE ? { namespace: env.ZMZAI_KEYCHAIN_NAMESPACE } : {}),
    });
  } catch { return undefined; }
}

// 会话模式：起临时网关并恢复钥匙串会话，生成一次性运行补丁（含网关地址与
// 能力令牌行）。任何一步不可用都返回 null，调用方回退到保存补丁模式。
export async function createRunSession({
  homeDir, blogUrl = resolveBlogUrl(), relayUrl = process.env.RELAY_URL || 'https://relay.zmzai.cloud/api/v1',
  sessionStore, allowLoopbackHttp = false,
} = {}) {
  const store = sessionStore ?? createSessionStore({ origin: blogUrl });
  if (!store) return null;
  let gateway = null;
  try {
    gateway = await createBlogGateway({ blogUrl, relayUrl, allowLoopbackHttp, sessionStore: store });
    const restored = await gateway.restore();
    if (!restored?.ok) throw Error('没有已保存的登录会话');
    const profile = await gateway.profile();
    if (typeof profile?.id !== 'string' || !profile.id.trim()) throw Error('无法确认当前账号');
    const settings = await accountSettings(homeDir, blogUrl, profile.id, { restored: true });
    const { rows, tail, model } = relayPatchRows(restored.catalog, { gatewayUrl: gateway.url });
    const runPatch = join(settings.dir, `cli-run-${process.pid}.patch.yml`);
    await writeFile(runPatch, JSON.stringify([
      ...rows,
      { id: 'credentials', config: { path: settings.credentials } },
      ...tail,
    ], null, 2) + '\n', { mode: 0o600 });
    return { gateway, runPatch, capability: gateway.capability, model };
  } catch {
    if (gateway) await gateway.close().catch(() => {});
    return null;
  }
}

// 会话模式：起临时网关并恢复钥匙串会话，生成一次性运行补丁（含网关地址与
// 能力令牌行）。任何一步不可用都返回 null，调用方回退到保存补丁模式。
// Run one headless task. `session`（来自 createRunSession）存在时走会话模式，
// 结束后由这里负责关闭网关并删除一次性补丁；否则回退保存补丁模式。
export async function runHeadless({
  bin, homeDir, cwd = process.cwd(), task, session = null,
  onEvent = () => {}, onText = () => {}, signal,
} = {}) {
  try {
    if (!bin || !existsSync(bin)) throw Error('未找到内嵌 DSH CLI');
    if (typeof task !== 'string' || !task.trim()) throw Error('任务不能为空');
    let modelPatch;
    if (session) {
      modelPatch = session.runPatch;
    } else {
      modelPatch = await pickModelPatch(homeDir);
      if (!modelPatch) throw Error('本机没有可用的模型配置，请先运行 zmzai login，或安装 ZMZAI Code 登录');
    }
    const headlessPatch = await writeHeadlessPatch(homeDir);
    const child = spawn(process.execPath, [bin, ...buildRunArgs({ modelPatch, headlessPatch })], {
      cwd,
      env: {
        ...process.env,
        DSH_HOME: homeDir,
        DSH_TELEMETRY_DISABLED: '1',
        ...(session ? { ZMZAI_RELAY_API_KEY: session.capability } : {}),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      signal,
    });
    child.stdin.write(task);
    child.stdin.write('\n');
    child.stdin.end();
    let finalText = '', stderrText = '';
    const closed = Promise.all([
      new Promise(resolve => { child.stdout.once('end', resolve); }),
      new Promise(resolve => { child.stderr.once('end', resolve); }),
    ]);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      for (const line of chunk.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let event; try { event = JSON.parse(trimmed); } catch { continue; }
        onEvent(event);
        if (event.type === 'text' && event.text) onText(event.text);
        if (event.type === 'final') finalText = event.text ?? '';
        if (event.type === 'error') stderrText += `${event.message || event.code || 'headless 任务失败'}\n`;
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderrText += chunk; });
    const [code] = await Promise.all([
      new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', (code, termSignal) => resolve(termSignal ? -1 : code));
      }),
      closed,
    ]);
    const failure = stderrText.trim();
    if (!finalText && failure) throw Error(failure);
    if (!finalText && code !== 0) throw Error(`headless 进程退出码 ${code}`);
    return finalText;
  } finally {
    if (session) {
      await session.gateway.close().catch(() => {});
      await rm(session.runPatch, { force: true }).catch(() => {});
    }
  }
}

export async function cliStatus({ homeDir, bin } = {}) {
  if (!bin) return { ok: false, reason: '未找到内嵌 DSH CLI' };
  const modelPatch = await pickModelPatch(homeDir);
  if (!modelPatch) {
    return { ok: false, reason: '本机没有可用的模型配置，请先运行 zmzai login，或安装 ZMZAI Code 登录' };
  }
  const { readDefaultModel } = await import('./zmzai-model.mjs');
  const model = await readDefaultModel(modelPatch);
  return {
    ok: true,
    bin,
    modelPatch,
    provider: model?.provider,
    model: model?.model,
  };
}

export function openUrl(url) {
  const command = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    child.unref();
  } catch { /* 无法自动打开浏览器时，用户可手动复制已打印的地址 */ }
}

// zmzai login：本地回环网关 + 与桌面同一套登录页（blog-web.mjs）。登录成功后
// 按 model-settings.mjs 的账号目录规则写入模型补丁——与桌面端完全同构，
// accountSettings 的 legacy-owner 归属规则原样生效（fresh login 不认领旧凭据）。
// 已有有效会话时直接复用并刷新补丁，不再要求重新登录。
export async function cliLogin({
  homeDir, blogUrl = resolveBlogUrl(), relayUrl = process.env.RELAY_URL || 'https://relay.zmzai.cloud/api/v1',
  sessionStore, allowLoopbackHttp = false, open = openUrl, onReady, log = () => {},
} = {}) {
  const store = sessionStore ?? createSessionStore({ origin: blogUrl });
  const token = randomBytes(24).toString('hex');
  let settle;
  const done = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  let gateway;
  async function writeSettings(catalog, restored) {
    try {
      const profile = await gateway.profile();
      if (typeof profile?.id !== 'string' || !profile.id.trim()) throw Error('无法确认当前账号，请重新登录');
      const settings = await accountSettings(homeDir, blogUrl, profile.id, { restored });
      const { rows, tail } = relayPatchRows(catalog, { gatewayUrl: gateway.url });
      const model = await writeModelSettings(homeDir, settings, [...rows, ...tail], {});
      settle.resolve({ model, profile, settings });
    } catch (error) {
      settle.reject(error);
    }
  }
  const handler = createLoginHandler({
    token,
    openBrowser: path => { open(new URL(path, blogUrl).href); },
    start: async catalog => { await writeSettings(catalog, false); return null; },
  });
  gateway = await createBlogGateway({ blogUrl, relayUrl, allowLoopbackHttp, sessionStore: store, onHttp: handler });
  try {
    const restored = await gateway.restore().catch(() => null);
    if (restored?.ok) {
      await writeSettings(restored.catalog, true);
    } else {
      const loginUrl = `${gateway.url}/#${token}`;
      onReady?.({ url: gateway.url, token, loginUrl });
      log(`请在浏览器打开 ${loginUrl} 完成登录（Ctrl+C 取消）`);
      open(loginUrl);
    }
    const result = await done;
    return { ...result, gateway };
  } catch (error) {
    await gateway.close().catch(() => {});
    throw error;
  }
}

export async function cliLogout({
  blogUrl = resolveBlogUrl(), relayUrl = process.env.RELAY_URL || 'https://relay.zmzai.cloud/api/v1',
  sessionStore, allowLoopbackHttp = false,
} = {}) {
  const store = sessionStore ?? createSessionStore({ origin: blogUrl });
  const gateway = await createBlogGateway({ blogUrl, relayUrl, allowLoopbackHttp, sessionStore: store });
  try {
    return await gateway.logout();
  } finally {
    await gateway.close();
  }
}

export async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

export async function main(argv = process.argv.slice(2), {
  bin = resolveDshBin(),
  homeDir,
  stdin = readStdin,
  createSession = createRunSession,
  loginSession = cliLogin,
  logoutSession = cliLogout,
} = {}) {
  homeDir ??= resolveDshHome();
  const blogUrl = resolveBlogUrl();
  const [command, ...rest] = argv;
  if (command === '--version' || command === 'version' || command === '-v') {
    console.log(ZMZAI_CLI_VERSION);
    return 0;
  }
  if (command === 'help' || command === '--help' || command === '-h' || !command) {
    console.log(cliHelp({ bin }));
    return command ? 0 : 1;
  }
  if (command === 'login') {
    try {
      const { model, profile, gateway } = await loginSession({ homeDir, log: message => console.log(message) });
      // 登录页的响应可能还没冲刷完，稍等再关网关，避免浏览器端显示中断。
      await new Promise(resolve => setTimeout(resolve, 300));
      await gateway.close().catch(() => {});
      console.log(`已登录${profile?.email ? ` ${profile.email}` : ''}，默认模型 ${model}。`);
      return 0;
    } catch (error) {
      console.error(String(error?.message || error));
      return 1;
    }
  }
  if (command === 'logout') {
    try {
      const ok = await logoutSession({ homeDir });
      console.log(ok ? '已退出登录并清除本机会话。' : '已清除本机会话，但无法确认远端退出。');
      return ok ? 0 : 1;
    } catch (error) {
      console.error(String(error?.message || error));
      return 1;
    }
  }
  if (command === 'status') {
    const status = await cliStatus({ homeDir, bin });
    console.log(status.ok
      ? `已就绪：模型 ${status.provider ?? '?'}/${status.model ?? '?'}，补丁 ${status.modelPatch}`
      : `未就绪：${status.reason}`);
    return status.ok ? 0 : 1;
  }
  if (command === 'run' || command === 'exec') {
    const session = await createSession({ homeDir, blogUrl });
    if (command === 'run') {
      const cwd = rest.find((value, index) => !value.startsWith('-') && rest[index - 1] !== '--cwd');
      const explicitCwd = (() => {
        const index = rest.indexOf('--cwd');
        return index >= 0 ? rest[index + 1] : undefined;
      })();
      const workDir = resolvePath(explicitCwd || (cwd && existsSync(cwd) ? cwd : process.cwd()));
      const task = (await stdin()).trim();
      if (!task) { console.error('zmzai run：任务为空，请从 stdin 传入'); return 2; }
      try {
        await runHeadless({
          bin, homeDir, cwd: workDir, task, session,
          onEvent: event => console.log(JSON.stringify(event)),
        });
        return 0;
      } catch (error) {
        console.error(String(error.message || error));
        return 1;
      }
    }
    const task = rest.join(' ').trim();
    if (!task) { console.error('用法：zmzai exec <任务文本>'); return 2; }
    try {
      const finalText = await runHeadless({ bin, homeDir, task, session });
      if (finalText) console.log(finalText);
      return 0;
    } catch (error) {
      console.error(String(error.message || error));
      return 1;
    }
  }
  console.error(`未知命令：${command}\n${cliHelp({ bin })}`);
  return 2;
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolvePath(process.argv[1])}`).href) {
  main().then(code => { process.exitCode = code; }).catch(error => {
    console.error(String(error.message || error));
    process.exitCode = 1;
  });
}
