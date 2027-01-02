// Only the child process loads this adapter. Let the registry own writes, locking and identity.
import { Service } from '@deepseek-ai/cordis';
import { WorkspaceRegistry } from '@deepseek-ai/dsh-workspace';
import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { mkdir, realpath } from 'node:fs/promises';
import { registerHooks } from 'node:module';

// DSH 0.4's auto picker owns both the Host backend and the four browser
// directory flows. It has no force-browse option. Keep both faces installed
// and change only the boot-time choice for an explicitly browser-only launch.
if (process.env.ZMZAI_BROWSER_PICKER === '1') {
  delete process.env.ZMZAI_BROWSER_PICKER;
  const picker = import.meta.resolve('@deepseek-ai/dsh-host-directory-picker-auto');
  let patched = false;
  const hooks = registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      if (url !== picker) return loaded;
      const source = loaded.source.toString();
      const choose = /const backend = resolveDirectoryPickerBackend\(\{[^{}]+\}\);(?=\s*const advertisement = \{ kind: backend \};)/g;
      if (source.match(choose)?.length !== 1) throw Error('工作台目录选择接口已变更，无法启用浏览器选择器');
      patched = true;
      return { ...loaded, source: source.replace(choose, 'const backend = "browse";') };
    },
  });
  try { await import(picker); }
  finally { hooks.deregister(); }
  if (!patched) throw Error('工作台未载入浏览器目录选择器');
}

// The CLI normally reads and writes every scope through DSH_HOME. Redirect
// just its editable home patch. Session history and workspace paths stay put.
const modelHome = process.env.ZMZAI_MODEL_HOME;
if (modelHome) {
  if (!isAbsolute(modelHome)) throw Error('模型配置目录必须是绝对路径');
  const hooks = registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      if (!/\/@deepseek-ai\/dsh\/lib\/profile-boot-[^/]+\.js$/.test(url)) return loaded;
      const source = loaded.source.toString();
      const marker = 'home: resolveDshHome(),';
      if (source.split(marker).length !== 2) throw Error('工作台配置接口已变更，无法载入账号模型');
      hooks.deregister();
      const patched = source.replace(marker, 'home: process.env.ZMZAI_MODEL_HOME,')
        .replace('join(resolveDshHome(), PROFILE_PATCH_FILENAME)', 'join(process.env.ZMZAI_MODEL_HOME, PROFILE_PATCH_FILENAME)');
      return { ...loaded, source: patched };
    },
  });
  // Fail before startup if a new CLI no longer loads the expected module.
  const { homePatchPath } = await import('@deepseek-ai/dsh/profile-boot');
  if (homePatchPath() !== join(modelHome, 'cordis.patch.yml')) throw Error('工作台未载入账号模型目录');
}

const target = process.env.ZMZAI_WORKSPACE;
const legacy = join(homedir(), 'Documents', 'deepseek-harness', 'default-workspace');
if (!target || !isAbsolute(target)) throw Error('默认工作区必须是绝对路径');
// 项目可重名，默认工作区也能改目录。只按启动配置的真实主目录标记，
// 不把旧 defaultWorkspaceId 指向的用户项目当作项目外对话。
process.env.ZMZAI_OUTSIDE_PATH = await realpath(target).catch(() => target);
const controller = import.meta.resolve('@deepseek-ai/dsh-api-workspace-controller');
const projection = registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (url !== controller) return loaded;
    const source = loaded.source.toString();
    // 快照与增量更新都需要标记，否则创建会话后的更新会丢失选中状态。
    const pathField = /path: (environments\.mainDirectory\((?:workspace|record)\.defaultEnvironmentId\)),/g;
    if (source.match(pathField)?.length !== 2) throw Error('工作区目录接口已变更');
    projection.deregister();
    return { ...loaded, source: source.replace(pathField, '$& zmOutside: $1 === process.env.ZMZAI_OUTSIDE_PATH,') };
  },
});
const original = WorkspaceRegistry.prototype.initializeDefault;
WorkspaceRegistry.prototype.initializeDefault = async function () {
  await mkdir(target, { recursive: true, mode: 0o700 });
  const outsidePath = await realpath(target);
  process.env.ZMZAI_OUTSIDE_PATH = outsidePath;
  const current = await original.call(this, async () => target);
  if (current && this.environments.mainDirectory(current.defaultEnvironmentId) === outsidePath) return current;
  // 已有会话或默认目录被移除时，上游跳过首次初始化。create 按主目录去重。
  return this.create(outsidePath);
};

const init = WorkspaceRegistry.prototype[Service.init];
WorkspaceRegistry.prototype[Service.init] = async function () {
  await init.call(this);
  const current = this.get(this.requireState().defaultWorkspaceId);
  // Older builds registered a Documents folder that can block indefinitely on macOS.
  // Never change a session's cwd or probe/rename the old directory.
  if (!current || target === legacy) return;
  // DSH 0.4 stores the primary directory on the default environment.
  const directory = current.path ?? (current.defaultEnvironmentId && this.environments?.mainDirectory(current.defaultEnvironmentId));
  if (directory !== legacy) return;
  await mkdir(target, { recursive: true, mode: 0o700 });
  const replacement = await this.create(target, '默认工作区');
  await this.setState({ ...this.requireState(), defaultWorkspaceId: replacement.id });
};

// Agent presets each install tool-web. Hide its stock search when no backend
// exists, leaving the independently namespaced, paid Relay MCP tool intact.
import { WebRuntime } from '@deepseek-ai/dsh-web';
const searchReady = WebRuntime.prototype.searchReady;
WebRuntime.prototype.searchReady = async function (provider) {
  return this.listProviders().search.length > 0 && searchReady.call(this, provider);
};
