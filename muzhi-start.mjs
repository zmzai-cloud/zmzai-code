import { choices, ask } from './electron/yunzai/chat.mjs';
import { prepareWorkspaceMigration } from './workspace-migration.mjs';
import { accountSettings, writeModelSettings } from './model-settings.mjs';
import { relayTools } from './relay-mcp.mjs';
import { relayModelChoices } from './relay-model-refresh.mjs';
import { repairPreset } from './repair-preset.mjs';
import { access, mkdir, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { homedir, hostname } from 'node:os';
import { createProxyResolver } from './windows-proxy.mjs';
import { createBlogGateway } from './blog-gateway.mjs';
import { createLoginHandler } from './blog-web.mjs';
import { sandboxProfile } from './compare-sandbox.mjs';
import { createKeychainStore } from './keychain-store.mjs';
import { resolveDshHome } from './dsh-home.mjs';
export { resolveDshHome } from './dsh-home.mjs';

const moduleRoot = dirname(fileURLToPath(import.meta.url));
// DSH canonicalizes its Windows entry; use the same path for the preload so
// its module hooks and the CLI do not load separate copies via 8.3 aliases.
const root = process.platform === 'win32' ? realpathSync.native(moduleRoot) : moduleRoot;
export function resolveBlogUrl(env = process.env) {
  return env.AUTH_URL || env.BLOG_URL || env.MUZHI_URL || 'https://auth.zmzai.cloud';
}

const home = resolveDshHome();
const runtimeFile = join(home, 'runtime.json');
const liveShareBundle = '@deepseek-ai/dsh-experimental-liveshare';
const freePort = () => new Promise((resolve, reject) => { const s = createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)); }); });

export function defaultEffort(model, requested) {
  if (requested === 'auto') return undefined;
  if (requested) {
    if (!Object.hasOwn(model.reasoningEfforts ?? {}, requested)) throw Error('模型不支持指定的推理强度');
    return requested;
  }
  if (/^glm-5\.[34](?:-flash)?$/.test(model.id) && model.reasoningEfforts?.minimal) return 'minimal';
}

// DSH 只从安装目录和 profile 目录的 node_modules 解析插件包名。应用自带的插件两处都不在，
// 启动前把它链接进 web profile；旧版本留下的失效链接一并替换。
export async function linkProfilePlugin(homeDir, name, target) {
  const link = join(homeDir, 'profiles', 'web', 'node_modules', name);
  await mkdir(dirname(link), { recursive: true });
  if (await readlink(link).catch(() => undefined) === target) return;
  await rm(link, { force: true, recursive: true });
  await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir');
}

// ZMZAI Go：设备身份由主进程持有（与账号一起保存在 DSH 数据目录）；签一张一次性票据，
// 连同设备 id 和续签地址交给桥接插件。真实账号 cookie 不进 DSH 子进程。
// 任何一步失败都只关闭 ZMZAI Go，桌面端照常启动。
// 签票处于启动的关键路径上，最多等这么久：Go 服务端慢或不可达时先启动，
// 插件启动后靠续签地址自己拿票。等下去只会让所有用户的桌面端一起变慢。
const GO_TICKET_WAIT_MS = 3000;

export async function prepareGo(gateway, homeDir, { bridgeDir = join(process.platform === 'win32' && root.endsWith('.asar') ? join(dirname(root), 'app') : root, 'node_modules', '@zmzai', 'go-bridge'), serverUrl = process.env.ZMZAI_GO_SERVER || 'https://go.zmzai.cloud', ticketWaitMs = GO_TICKET_WAIT_MS, log = () => {} } = {}) {
  try {
    await access(join(bridgeDir, 'package.json'));
    const { loadOrCreateDeviceId } = await import(pathToFileURL(join(bridgeDir, 'lib', 'identity.mjs')).href);
    const deviceId = await loadOrCreateDeviceId(homeDir);
    await linkProfilePlugin(homeDir, '@zmzai/go-bridge', bridgeDir);
    const appVersion = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version ?? '0.0.0';
    let ticket = null;
    try {
      ticket = await Promise.race([
        gateway.mintGoTicket(deviceId),
        new Promise((_, reject) => { setTimeout(() => reject(new Error('签票超时')), ticketWaitMs).unref?.(); }),
      ]);
    } catch (error) { log(`ZMZAI Go 暂不可用（${error.message}），电脑上的工作不受影响，手机暂时无法连接。`); }
    return {
      deviceId,
      patch: { insert: [{ id: 'zmzai-go', name: '@zmzai/go-bridge', inject: ['typertGateway', 'connection', 'sessionController', 'workspaceRegistry', 'modelController', 'zmzaiQueue'], config: { enabled: true } }] },
      env: {
        ZMZAI_GO_SERVER: serverUrl, ZMZAI_GO_DEVICE_ID: deviceId, ZMZAI_GO_DEVICE_NAME: process.env.ZMZAI_GO_DEVICE_NAME?.trim() || hostname(), ZMZAI_GO_HOME: homeDir, ZMZAI_CODE_VERSION: appVersion,
        ZMZAI_GO_TICKET_URL: `${gateway.url}/zmzai-go/ticket?deviceId=${encodeURIComponent(deviceId)}`,
        ...(ticket?.ticket ? { ZMZAI_GO_TICKET: ticket.ticket } : {}),
      },
    };
  } catch (error) { log(`ZMZAI Go 未启用：${error.message}`); return null; }
}

export async function startDsh(catalog, gateway, { modelId, reasoningEffort, homeDir = home, settings, custom, workspace = join(homedir(), 'ZMZAI Code', 'default-workspace'), executable = process.execPath, dshPath = join(root, 'node_modules/@deepseek-ai/dsh/lib/bin.js'), sandboxDirs, tempDir, browserPicker = false, extraPatch = [], goBridgeDir, liveShare = false, onChild = () => {} } = {}) {
  const models = relayModelChoices(catalog);
  if (!models.length) throw new Error('Relay 没有返回可用模型');
  const model = modelId || models[0].id;
  if (!models.some(m => m.id === model)) throw new Error('指定模型不可用');
  const effort = defaultEffort(models.find(m => m.id === model), reasoningEffort);
  await mkdir(homeDir, { recursive: true, mode: 0o700 });
  await prepareWorkspaceMigration(homeDir);
  // 自定义渠道 provider：由 custom-providers.json 注册（账号设置迁移时传入）。
  // baseURL 指向本地网关代理 /custom/<name>，由网关完成纯文本模型的辅助识图
  // （MCP analyze_image → 该渠道 reader 模型）；鉴权用本地网关能力令牌。
  const customProviders = {};
  try {
    const configured = JSON.parse(custom?.providers ?? '[]');
    for (const provider of Array.isArray(configured) ? configured : []) {
      if (typeof provider?.name !== 'string' || provider.name === 'zmzai-relay' || !Array.isArray(provider.models) || !provider.models.length) continue;
      const textOnly = new Set(Array.isArray(provider.textOnlyModels) ? provider.textOnlyModels : []);
      customProviders[provider.name] = {
        displayName: provider.displayName || provider.name,
        apiKeyEnv: 'ZMZAI_RELAY_API_KEY',
        api: 'openai-completions',
        baseURL: `${gateway.url}/custom/${provider.name}`,
        models: provider.models.map(m => ({
          id: m.id,
          ...(m.name ? { name: m.name } : {}),
          ...(m.contextWindow > 0 ? { contextWindow: m.contextWindow } : {}),
          ...(m.maxTokens > 0 ? { maxTokens: m.maxTokens } : {}),
          ...(Array.isArray(m.input) || textOnly.has(m.id) ? { input: ['text', 'image'] } : {}),
          ...(m.reasoningEfforts ? { reasoningEfforts: m.reasoningEfforts } : {}),
        })),
      };
    }
  } catch { /* 配置损坏时不注入，Relay 仍可用 */ }
  // The SDK watches parsed events, not SSE comments. Allow the server's 300s
  // idle window plus one heartbeat tick and transport/settlement overhead.
  const relayLimits = {
    streamIdleTimeoutMs: 360_000,
    // Output-cap field: `max_tokens` is honored end-to-end by the relay chain;
    // the pi-ai default `max_completion_tokens` ran into 16384 truncations.
    compat: { maxTokensField: 'max_tokens' },
    // Preserve the default aggregate budget to avoid durable image offload.
    maxRequestImageBytes: 20 * 1024 * 1024, requestImageBudgetCount: 20,
    requestImageMaxBytes: 512 * 1024, requestImagePixelBudget: 2048 * 2048,
  };
  const go = await prepareGo(gateway, homeDir, { bridgeDir: goBridgeDir, log: message => console.log(message) });
  const profileManifest = liveShare
    ? await readFile(join(homeDir, 'profiles', 'web', 'package.json'), 'utf8').catch(error => {
      if (error.code === 'ENOENT') return '{}';
      throw error;
    })
    : '{}';
  const bundles = JSON.parse(profileManifest)?.dsh?.profile?.bundles;
  const profileHasLiveShare = Array.isArray(bundles) && bundles.includes(liveShareBundle);
  const repair = await repairPreset().catch(() => {
    console.warn('专注修复预设不可用，仍可使用标准模式。');
    return null;
  });
  const patch = [
    { id: 'agent-default-model', config: { provider: 'zmzai-relay', model, ...(effort ? { reasoningEffort: effort } : {}) } },
    { id: 'llm-pi-ai', config: { providers: { 'zmzai-relay': { displayName: 'ZMZAI Relay', ...relayLimits, retryPolicy: { mode: 'normal', maxRetries: 1 }, apiKeyEnv: 'ZMZAI_RELAY_API_KEY', api: 'openai-completions', baseURL: `${gateway.url}/relay`, models }, ...customProviders } } },
    // DSH owns the warmup switch, incremental cursor, cooldown and shutdown.
    // Start its timer earlier, batching short histories with a shorter time slice.
    { id: 'session-search-sqlite', config: { warmupDelayMs: 1000, buildSessions: 8, buildSliceMs: 16 } },
    ...(relayTools(catalog).length ? [{ insert: [{
      id: 'zmzai-relay-mcp', inject: ['credentials'], name: '@deepseek-ai/dsh-mcp-client',
      config: { serverName: 'relay', transport: 'streamable-http', url: gateway.url+'/relay/mcp',
        headers: { Authorization: 'Bearer ${credential:ZMZAI_RELAY_API_KEY}' }, expandTemplates: true,
        startupTimeoutMs: 5000, toolCallTimeoutMs: 60000, failOnStartupError: false },
    }] }] : []),
    { insert: [{ id: 'zmzai-relay-model-refresh', name: pathToFileURL(join(root, 'relay-model-refresh.mjs')).href }] },
    { insert: [{ id: 'zmzai-task-projection', name: pathToFileURL(join(root, 'task-projection.mjs')).href, inject: ['sessionProjections'] }] },
    { insert: [{ id: 'zmzai-conversation', name: pathToFileURL(join(root, 'conversation-options.mjs')).href, inject: ['connection', 'systemPrompt', 'agentPresets', 'sessionProjections', 'settings', 'credentials', 'sessions'] }] },
    // A separate bundled provider keeps user/project directories and any
    // DSH_BUNDLED_SKILL_DIR untouched. Only desktop has the studio bridge.
    ...(liveShare ? [{ insert: [{
      id: 'zmzai-companion-skills', name: '@deepseek-ai/dsh-skill-filesystem', inject: ['skills'],
      config: {providerName:'zmzai-companions',includeDefaultRoots:false,watch:false,bundledSkillDir:join(root,'skills')},
    }] }] : []),
    ...(liveShare ? [{ insert: [{ id: 'zmzai-yunzai', name: pathToFileURL(join(root, 'electron/yunzai/observer.mjs')).href, inject: ['sessionProjections'] }] }] : []),
    { insert: [{ id: 'zmzai-task-queue', name: pathToFileURL(join(root, 'task-queue.mjs')).href, inject: ['connection', 'sessionController', 'workspaceRegistry', 'sessionProjections', 'typertGateway'] }] },
    ...(repair ? [{ insert: [repair] }] : []),
    ...extraPatch,
    ...(liveShare && !profileHasLiveShare ? [{ insert: [{
      id: 'liveshare-share-host',
      name: liveShareBundle,
      config: {},
    }] }] : []),
    ...(go ? [go.patch] : []),
    { id: 'locale', config: { preference: 'zh' } },
    ...['llm-deepseek', 'llm-deepseek-account', 'deepseek-account', 'web-search-deepseek', 'web-deepseek-api',
      'ui-message-feedback', 'ui-settings-session-log', 'message-feedback', 'command-feedback',
      'session-log-deepseek', 'session-telemetry-otel', 'product-analytics', 'desktop-product-telemetry']
      .map(id => ({ id, disabled: true })),
  ];
  const selectedModel = await writeModelSettings(homeDir, settings, patch, { custom, explicitModel: modelId });
  const childEnv = { ...process.env };
  if (browserPicker) childEnv.ZMZAI_BROWSER_PICKER = '1';
  else delete childEnv.ZMZAI_BROWSER_PICKER;
  Object.assign(childEnv, go?.env);
  if (liveShare) childEnv.LIVESHARE_OWNER_STATE_FILE = join(homeDir, 'liveshare', 'owner-shares.json');
  delete childEnv.ZMZAI_CUSTOM_PROVIDERS;
  delete childEnv.ZMZAI_DESKTOP_PROXY_IPC;
  delete childEnv.ZMZAI_MODEL_HOME;
  if (settings) childEnv.ZMZAI_MODEL_HOME = settings.dir;
  const port = await freePort();
  const args = ['--import', pathToFileURL(join(root, 'workspace-bootstrap.mjs')).href, dshPath, 'web', '--port', String(port), '--no-open'];
  const command = sandboxDirs ? '/usr/bin/sandbox-exec' : executable;
  const launchArgs = sandboxDirs ? ['-p', sandboxProfile(sandboxDirs), executable, ...args] : args;
  const child = spawn(command, launchArgs, { cwd: process.cwd(), env: { ...childEnv, ...(tempDir ? { TMPDIR: tempDir } : {}), DSH_HOME: homeDir, DSH_TELEMETRY_DISABLED: '1', ZMZAI_WORKSPACE: resolve(workspace), ZMZAI_RELAY_API_KEY: gateway.capability, ZMZAI_RELAY_GATEWAY_URL: gateway.url }, stdio: ['ignore', 'pipe', 'pipe', ...(liveShare ? ['ipc'] : [])] });
  onChild(child);
  const url = await new Promise((resolve, reject) => {
    let output = ''; const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error('工作台启动超时')); }, 30000);
    child.stdout.on('data', chunk => { output += chunk; const found = output.match(new RegExp(`http://127\\.0\\.0\\.1:${port}/\\?token=[^\\s]+`)); if (found) { clearTimeout(timer); resolve(found[0]); } if (output.length > 16384) output = output.slice(-8192); });
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`工作台启动退出：${code}`)); });
    child.stderr.on('data', () => {});
  });
  return { url, child, model: selectedModel, go: go?.deviceId ?? null };
}

export async function restoreAndStart(gateway, start, onUnavailable) {
  let result;
  try { result = await gateway.restore(); }
  catch (error) {
    if (!onUnavailable) throw error;
    onUnavailable();
    return null;
  }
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

// 自定义渠道代理配置：用户可在 <home>/custom-providers.json 里注册需要本地网关
// 代理（含辅助识图）的自定义 provider。格式见 blog-gateway.mjs 的
// parseCustomProviders；vision 目标（哪些模型用哪个 reader 识图）也在同文件
// 的 vision.targets 数组声明。文件缺失时无代理——行为与旧版完全一致。
export async function loadCustomProviderConfig(home = homedir()) {
  const file = join(home, 'custom-providers.json');
  try {
    const raw = await readFile(file, 'utf8');
    const config = JSON.parse(raw);
    const providers = Array.isArray(config.providers) ? config.providers : [];
    const vision = Array.isArray(config.vision) ? config.vision : [];
    if (!providers.length && !vision.length) return null;
    return {
      providers: JSON.stringify(providers),
      vision: JSON.stringify(vision),
    };
  } catch (error) {
    if (error?.code !== 'ENOENT') console.error(`自定义渠道配置 ${file} 无法读取，已忽略`);
    return null;
  }
}

export async function main() {
  const token = randomBytes(24).toString('hex');
  let dsh, gateway, runningUrl, reauthUrl, goDeviceId = null;
  const send = message => { if (process.connected && process.send) process.send(message); };
  let recentImages = null, lastNotice = 0;
  function notifyLargeRequest() {
    if (Date.now() - lastNotice < 10 * 60_000) return;
    lastNotice = Date.now();
    send({ type: 'large-request' });
  }
  const blogUrl = resolveBlogUrl();
  const store = process.platform === 'win32' || process.env.ZMZAI_SESSION_EPHEMERAL === '1' ? undefined : createKeychainStore({ origin: blogUrl, ...(process.env.ZMZAI_KEYCHAIN_NAMESPACE ? { namespace: process.env.ZMZAI_KEYCHAIN_NAMESPACE } : {}) });
  let activeSettings, petModels=[], question;
  function cancelQuestion() { question?.abort(); question=undefined; }
  const start = async (catalog, restored = false) => {
    let profile;
    try {
      profile = await gateway.profile();
      if (typeof profile?.id !== 'string' || !profile.id.trim()) throw Error('账号信息无效');
    } catch (cause) {
      if (!restored) await gateway.clear();
      throw Object.assign(new Error('无法确认当前账号，请重新登录。本机模型配置已保留。', { cause }), {
        code: 'ACCOUNT_PROFILE_FAILED',
      });
    }
    const settings = await accountSettings(home, blogUrl, profile.id, { restored });
    const custom = await loadCustomProviderConfig(settings.dir) ?? (settings.legacy ? legacyCustom : null);
    cancelQuestion();
    petModels=choices(relayModelChoices(catalog),process.env.ZMZAI_CUSTOM_PROVIDERS ?? custom?.providers);
    send({type:'profile',profile:{name:profile.name,email:profile.email},owner:basename(settings.dir),petModels});
    if (runningUrl && activeSettings?.dir !== settings.dir) {
      await terminateChild(dsh);
      runningUrl = undefined;
      reauthUrl = undefined;
    }
    gateway.configureCustomProviders(process.env.ZMZAI_CUSTOM_PROVIDERS ?? custom?.providers);
    if (runningUrl && dsh?.exitCode === null && dsh.signalCode === null) {
      reauthUrl = undefined;
      send({ type: 'session-restored' });
      return runningUrl;
    }
    activeSettings = settings;
    const comparison = process.env.DSH_COMPARE_SANDBOX === '1';
    const tempDir = join(home, 'compare-tmp');
    if (comparison) { await mkdir(home, { recursive: true, mode: 0o700 }); await mkdir(tempDir, { recursive: true, mode: 0o700 }); }
    const result = await startDsh(catalog, gateway, {
      settings, custom, modelId: process.env.RELAY_MODEL, reasoningEffort: process.env.ZMZAI_REASONING,
      workspace: process.env.ZMZAI_WORKSPACE || (comparison ? process.cwd() : undefined),
      liveShare: !!process.send,
      ...(comparison ? { sandboxDirs: [process.cwd(), home], tempDir, browserPicker: true } : {}),
    });
    dsh = result.child;
    result.child.on('message', packet=>{
      if (dsh===result.child && packet?.type==='yunzai:live') send(packet);
    });
    goDeviceId = result.go;
    runningUrl = result.url;
    await writeFile(runtimeFile, JSON.stringify({ dshUrl: result.url, model: result.model }) + '\n', { mode: 0o600 });
    send({ type: 'dsh-ready', url: result.url });
    console.log(`登录成功，已启动模型 ${result.model}。`);
    return result.url;
  };
  let restoreFailed = false;
  const handler = createLoginHandler({
    openBrowser: process.connected && blogUrl==='https://auth.zmzai.cloud' ? path=>send({type:'auth-browser',url:blogUrl+path}) : undefined,
    token, unavailable: () => restoreFailed,
    start: async catalog => {
      restoreFailed = false;
      const next = await start(catalog);
      // Electron owns navigation through IPC. Do not load the workbench twice.
      return process.connected ? null : next;
    },
  });
  const onExpired = () => {
    cancelQuestion();
    gateway.configureCustomProviders(undefined);
    if (!runningUrl || reauthUrl) return;
    reauthUrl = gateway.url + '/#' + handler.renew();
    if (process.connected) send({ type: 'session-expired', url: reauthUrl });
    else console.log('登录已过期，请在本机重新登录 ' + reauthUrl);
  };
  const legacyCustom = await loadCustomProviderConfig();
  if (legacyCustom?.vision) process.env.ZMZAI_VISION_TARGETS ??= legacyCustom.vision;
  gateway = await createBlogGateway({
    resolveProxy: process.connected && process.env.ZMZAI_DESKTOP_PROXY_IPC === '1' ? createProxyResolver(process) : undefined,
    onLargeRequest: notifyLargeRequest,
    onImageHistory(history) {
      recentImages = history;
      if (history.compacted.length) notifyLargeRequest();
    },
    allowLoopbackHttp: process.env.ZMZAI_SESSION_EPHEMERAL === '1' && !!process.env.ZMZAI_DESKTOP_HOME, onExpired, onActivity: count => send({ type: 'activity', count }), blogUrl, relayUrl: process.env.RELAY_URL || 'https://relay.zmzai.cloud/api/v1', sessionStore: store, onHttp: handler });
  if (process.env.ZMZAI_CUSTOM_PROVIDERS) console.log(`自定义渠道代理已启用（${JSON.parse(process.env.ZMZAI_CUSTOM_PROVIDERS).map(p => p.name).join('、')}），网关 ${gateway.url}/custom/<name>/chat/completions`);
  if (process.argv.includes('--logout')) {
    try {
      const result = await gateway.logout();
      console.log(result.ok ? '已退出登录并清除本机会话。' : '已清除本机会话，但无法确认远端退出。');
      if (!result.ok) process.exitCode = 1;
    } finally { await gateway.close(); }
    return;
  }
  try {
    const restored = await restoreAndStart(gateway, catalog => start(catalog, true), () => { restoreFailed = true; });
    if (restored) console.log(`已恢复登录，请打开 ${restored}`);
    else { const url = `${gateway.url}/#${token}`; send({ type: 'login-ready', url }); console.log(`请在本机浏览器打开 ${url}`); }
  } catch (error) {
    await gateway.close();
    throw new Error(`无法恢复登录：${error.message}`);
  }
  console.log(!store ? '会话仅在本次运行期间有效。' : '会话保存在系统钥匙串中；按 Ctrl+C 结束，使用 --logout 退出登录。');
  const stop = async () => { await terminateChild(dsh); await gateway.close(); await rm(runtimeFile, { force: true }); process.exit(0); };
  process.on('message', async message => {
    if (message?.type === 'yunzai:observe' || message?.type === 'yunzai:sleep') {
      if (dsh?.connected) dsh.send(message,()=>{});
      return;
    }
    if (message?.type === 'yunzai:cancel') return cancelQuestion();
    if (message?.type === 'yunzai:ask') {
      cancelQuestion();
      const controller=question=new AbortController();
      const requestId=message.requestId;
      try {
        const reply=await ask(gateway,petModels,message.input,controller.signal);
        if (question===controller) send({type:'yunzai:answer',requestId,reply});
      } catch {
        if (question===controller) send({type:'yunzai:answer',requestId,error:true});
      } finally { if (question===controller) question=undefined; }
      return;
    }
    if (message?.type === 'shutdown') return stop();
    if (message?.type === 'logout') return logoutDesktop(gateway, stop, send);
    if (message?.type === 'share-artifact') {
      const { requestId, name, bytes } = message;
      try {
        const url = await gateway.shareArtifact(name, bytes);
        send({ type: 'artifact-share-result', requestId, url });
      } catch (error) {
        send({ type: 'artifact-share-result', requestId, error: error.message });
      }
      return;
    }
    // 桌面菜单「连接手机…」：主进程直接向 Go 服务发起配对，不经过桥接的数据通道。
    if (message?.type === 'go-pairing') {
      if (!goDeviceId) return send({ type: 'go-pairing', error: 'ZMZAI Go 未启用，请重新登录后重试。' });
      try { send({ type: 'go-pairing', ...(await gateway.startGoPairing(goDeviceId)) }); }
      catch (error) { send({ type: 'go-pairing', error: error.message }); }
      return;
    }
    if (message?.type === 'diagnostics') {
      const data = gateway.diagnostics();
      return send({ type: 'diagnostics', data, history: data ? recentImages : null });
    }
    if (message?.type !== 'account') return;
    if (reauthUrl) { send({ type: 'session-expired', url: reauthUrl }); return; }
    try {
      const data = await gateway.account();
      send({ type: 'account', ...data });
    } catch {
      if (!reauthUrl) send({ type: 'account', error: runningUrl ? '暂时无法获取余额，请稍后重试。' : '请先登录 ZMZAI 账号。' });
    }
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void stop(); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
