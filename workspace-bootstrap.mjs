// Only the child process loads this adapter. Let the registry own writes, locking and identity.
import { Service } from '@deepseek-ai/cordis';
import { WorkspaceRegistry } from '@deepseek-ai/dsh-workspace';
import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { mkdir } from 'node:fs/promises';

const target = process.env.ZMZAI_WORKSPACE;
const legacy = join(homedir(), 'Documents', 'deepseek-harness', 'default-workspace');
if (!target || !isAbsolute(target)) throw Error('默认工作区必须是绝对路径');
const original = WorkspaceRegistry.prototype.initializeDefault;
WorkspaceRegistry.prototype.initializeDefault = async function () {
  return original.call(this, async () => target);
};

const init = WorkspaceRegistry.prototype[Service.init];
WorkspaceRegistry.prototype[Service.init] = async function () {
  await init.call(this);
  const current = this.get(this.requireState().defaultWorkspaceId);
  // Older builds registered a Documents folder that can block indefinitely on macOS.
  // Never change a session's cwd or probe/rename the old directory.
  if (current?.path !== legacy || target === legacy) return;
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
