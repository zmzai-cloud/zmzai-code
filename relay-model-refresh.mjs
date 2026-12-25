// The workbench can refresh only its built-in Relay provider. The login
// cookie stays in the parent gateway; the child uses its existing capability.
export const inject = ['connection', 'settings', 'agentDefaultModel'];

const provider = 'zmzai-relay';
const namespace = 'llm-pi-ai';
export const relayRefreshPath = '/api/zmzai.refreshRelayModels';
const modelPath = ['providers', provider, 'models'];

export function relayModelChoices(catalog) {
  if (!Array.isArray(catalog?.models)) return [];
  return catalog.models.filter(model => typeof model?.model === 'string' && model.model.length > 0).map(model => ({
    id: model.model,
    ...(model.imageReader ? { name: `${model.model}（Flash 辅助识图）` } : {}),
    ...(model.maxInputTokens > 0 ? { contextWindow: model.maxInputTokens } : {}),
    ...(model.maxOutputTokens > 0 ? { maxTokens: model.maxOutputTokens } : {}),
    ...(Array.isArray(model.inputModalities) && model.inputModalities.includes('image') ? { input: ['text', 'image'] } : {}),
    ...(Array.isArray(model.allowedReasoningEfforts) && model.allowedReasoningEfforts.some(effort => effort !== 'off') ? {
      reasoningEfforts: Object.fromEntries(model.allowedReasoningEfforts.map(effort => [effort, effort])),
    } : {}),
  }));
}

function answer(value, status = 200) {
  return Response.json(value, { status, headers: { 'cache-control': 'no-store' } });
}

export function apply(ctx) {
  const gateway = new URL(process.env.ZMZAI_RELAY_GATEWAY_URL);
  const capability = process.env.ZMZAI_RELAY_API_KEY;
  if (gateway.protocol !== 'http:' || gateway.hostname !== '127.0.0.1' || !capability) {
    throw Error('模型刷新需要已启用的本地 Relay 网关');
  }
  let inFlight;

  async function refresh() {
    let upstream;
    try {
      upstream = await fetch(new URL('/relay/models', gateway), {
        headers: { authorization: `Bearer ${capability}` },
        redirect: 'error',
        signal: AbortSignal.timeout(18000),
      });
    } catch {
      return answer({ error: '暂时无法连接 Relay，请稍后重试。' }, 502);
    }
    if (upstream.status === 401) return answer({ error: '请重新登录后刷新模型。' }, 401);
    if (!upstream.ok) return answer({ error: 'Relay 模型列表读取失败，请稍后重试。' }, 502);
    const models = relayModelChoices(await upstream.json().catch(() => null));
    if (!models.length) return answer({ error: 'Relay 暂无可用模型，已保留当前列表。' }, 502);

    const entry = ctx.settings.describe({ redactSecrets: true }).find(item => item.ns === namespace);
    if (!entry?.value?.providers?.[provider]) {
      return answer({ error: '当前工作台的 Relay 模型配置不可用。' }, 409);
    }
    await ctx.settings.mutate(namespace, [{ op: 'set', path: modelPath, value: models }], entry.revision);

    // A removed default would send new conversations to an unavailable model.
    // Existing conversations own their selection and are left to the picker.
    const selected = ctx.agentDefaultModel.currentSelection();
    let warning;
    if (selected.provider === provider && !models.some(model => model.id === selected.model)) {
      try {
        await ctx.agentDefaultModel.saveSelection({ provider, model: models[0].id });
      } catch {
        warning = '模型列表已刷新，请重新选择默认模型。';
      }
    }
    return answer({ count: models.length, ...(warning ? { warning } : {}) });
  }

  // Connection authenticates the HTTP request and limits this route to the
  // owner Peer. The renderer cannot supply a URL or configuration payload.
  ctx.connection.fetch.register({
    path: relayRefreshPath,
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch() {
      inFlight ??= refresh().catch(() => answer({ error: '模型列表更新失败，请重试。' }, 409))
        .finally(() => { inFlight = undefined; });
      return (await inFlight).clone();
    },
  });
}
