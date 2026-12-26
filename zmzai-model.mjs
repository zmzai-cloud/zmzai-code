// CLI 侧的本机模型配置发现：与桌面端共用同一个数据目录，不复制登录逻辑。
// 桌面端 muzhi-start.mjs 在每次登录/启动时通过 writeModelSettings 生成
// `model-accounts/<key>/cordis.patch.yml`（0600），其中 agent-default-model 行
// 记录当前选中的 provider/model。CLI 只做两件事：
//   1. 按修改时间挑选最新的有效账号补丁（多账号登录时取最近使用的）；
//   2. 解析默认模型行，供 status 展示与折页侧展示。
// 第二步接入 zmzai login 后，登录流程同样通过 model-settings.mjs 写入，
// 这里无需改动。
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
  let text;
  try { text = await readFile(patchFile, 'utf8'); }
  catch { return null; }
  if (!text.includes('llm-pi-ai') && !text.includes('agent-default-model')) return null;
  // 补丁由 model-settings.mjs 以 JSON 数组写出；顶层行可能带 YAML 流式花括号
  // （键值可省引号），因此只在 agent-default-model 行内做宽松匹配。
  const row = text.match(/"id":\s*"agent-default-model"[^\n]*/)?.[0];
  if (!row) return null;
  return {
    provider: /provider:\s*"?([^",}\s]+)"?/.exec(row)?.[1],
    model: /model:\s*"?([^",}\s]+)"?/.exec(row)?.[1],
  };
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
