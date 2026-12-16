import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write';

const privateFile = { mode: 0o600, dirMode: 0o700 };
const patchFile = 'cordis.patch.yml';

async function optionalText(path) {
  try { return await readFile(path, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function readConfig(text) {
  try {
    const rows = parse(text, { prettyErrors: false });
    if (Array.isArray(rows) && rows.every(row => row && typeof row === 'object')) return rows;
  } catch { /* YAML diagnostics can quote the user's values. */ }
  throw Error('模型配置格式无效，已保留原文件，请检查 cordis.patch.yml');
}

// Only a session restored from the previous installation can inherit its
// unlabelled files. A fresh login must never claim someone else's keys.
export async function accountSettings(home, origin, id, { restored = false } = {}) {
  if (typeof id !== 'string' || !id.trim()) throw Error('无法确认当前账号，未加载本机模型配置');
  const key = createHash('sha256').update(JSON.stringify([new URL(origin).origin, id])).digest('hex');
  const root = join(home, 'model-accounts');
  const dir = join(root, key);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const ownerFile = join(root, 'legacy-owner');
  const legacy = await withFileLock(ownerFile, async () => {
    const owner = await optionalText(ownerFile);
    if (owner !== undefined) return owner === key;
    await writeFileAtomic(ownerFile, restored ? key : 'unassigned', privateFile);
    return restored;
  });
  return { dir, legacy, credentials: join(legacy ? home : dir, '.credentials.yaml') };
}

// A local proxy definition can reconstruct a missing route only when the
// matching saved credential still exists. Never embed the actual API key.
async function recoverRoutes(settings, custom) {
  if (!custom?.providers) return {};
  const text = await optionalText(settings.credentials);
  if (!text) return {};
  let refs;
  try { refs = parse(text, { prettyErrors: false })?.refs; } catch { return {}; }
  const routes = {};
  for (const p of JSON.parse(custom.providers)) {
    if (typeof p?.name !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(p.name) || p.name === 'zmzai-relay') continue;
    const ref = p.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_') + '_API_KEY';
    if (!p.apiKey || refs?.[ref] !== p.apiKey || !Array.isArray(p.textOnlyModels)) continue;
    const url = URL.parse(p.baseURL);
    if (url?.protocol !== 'https:' || url.username || url.password || url.search || url.hash) continue;
    const models = p.textOnlyModels.filter(id => typeof id === 'string' && id.trim()).map(id => ({id}));
    if (models.length) routes[p.name] = { api: 'openai-completions', baseURL: p.baseURL, apiKeyEnv: ref, models };
  }
  return routes;
}

export async function writeModelSettings(home, settings, patch, { custom, explicitModel } = {}) {
  const file = join(settings?.dir ?? home, patchFile);
  return withFileLock(file, async () => {
    const saved = await optionalText(file);
    const migrate = saved === undefined && settings?.legacy;
    const text = migrate ? await optionalText(join(home, patchFile)) : saved;
    const rows = text === undefined ? [] : readConfig(text);
    const previous = rows.findLast(row => row.id === 'llm-pi-ai')?.config?.providers ?? {};
    if (typeof previous !== 'object' || Array.isArray(previous)) throw Error('模型提供商配置无效，已保留原文件');
    const current = patch.find(row => row.id === 'llm-pi-ai').config;
    // Proxy routes contain an ephemeral port. Only the current gateway can
    // define them, even if the old patch still lists a removed route.
    const local = Object.fromEntries(Object.entries(previous)
      .filter(([, provider]) => provider?.apiKeyEnv !== 'ZMZAI_RELAY_API_KEY'));
    current.providers = {
      ...(migrate ? await recoverRoutes(settings, custom) : {}),
      ...local,
      ...current.providers,
    };
    const defaultModel = patch.find(row => row.id === 'agent-default-model');
    const selection = rows.findLast(row => row.id === 'agent-default-model')?.config;
    if (!explicitModel && selection?.provider && selection.provider !== 'zmzai-relay'
      && Object.hasOwn(current.providers, selection.provider) && typeof selection.model === 'string') {
      const models = current.providers[selection.provider]?.models;
      if (!Array.isArray(models) || models.some(m => m?.id === selection.model)) defaultModel.config = selection;
    }
    if (settings) patch.push({id:'credentials', config:{path:settings.credentials}});
    await writeFileAtomic(file, JSON.stringify(patch, null, 2) + '\n', privateFile);
    return defaultModel.config.model;
  });
}
