// 按账号补丁的修改时间选择最近一次可用的本地模型。
import { parse } from 'yaml';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

const PATCH_FILE = 'cordis.patch.yml';

export async function listAccountPatches(root) {
  const accounts = join(root, 'model-accounts');
  let entries;
  try { entries = await readdir(accounts, { withFileTypes: true }); }
  catch { return []; }
  const patches = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const file = join(accounts, entry.name, PATCH_FILE);
    try {
      const info = await stat(file);
      if (info.isFile()) patches.push({ file, modified: info.mtimeMs });
    } catch { /* 账号目录缺补丁：跳过 */ }
  }
  return patches.sort((left, right) => right.modified - left.modified);
}

export async function readDefaultModel(patchFile) {
  try {
    const rows = parse(await readFile(patchFile, 'utf8'), { prettyErrors: false });
    const config = rows.findLast(row => row?.id === 'agent-default-model')?.config;
    if (typeof config?.provider === 'string' && typeof config.model === 'string') {
      return { provider: config.provider, model: config.model };
    }
  } catch { /* Skip incomplete or invalid account patches. */ }
  return null;
}

// 返回最近修改且包含有效模型行的补丁路径；没有则返回 null。
// ZMZAI_MODEL_PATCH 允许显式指定（折页 local_ai.rs 的对应环境变量同名）。
export async function pickModelPatch(homeDir, { env = process.env } = {}) {
  if (env.ZMZAI_MODEL_PATCH) return env.ZMZAI_MODEL_PATCH;
  for (const { file } of await listAccountPatches(homeDir)) {
    const model = await readDefaultModel(file);
    if (model?.model) return file;
  }
  return null;
}
