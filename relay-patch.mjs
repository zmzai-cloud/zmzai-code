// 模型目录 → 启动补丁的公共组装：桌面端（muzhi-start.startDsh）与 CLI（zmzai-cli）
// 共用同一份逻辑，保证两条启动链路的 provider 行、禁用行与限额永不漂移。
// 改这里等于同时改两端；桌面端特有（sandbox、go 桥、浏览器选目录）的部分仍留在
// startDsh 里通过 extraPatch / go 传入。
import { relayTools } from './relay-mcp.mjs';

export function defaultEffort(model, requested) {
  if (requested === 'auto') return undefined;
  if (requested) {
    if (!Object.hasOwn(model.reasoningEfforts ?? {}, requested)) throw Error('模型不支持指定的推理强度');
    return requested;
  }
  if (/^glm-5\.[34](?:-flash)?$/.test(model.id) && model.reasoningEfforts?.minimal) return 'minimal';
}

// The SDK watches parsed events, not SSE comments. Allow the server's 300s
// idle window plus one heartbeat tick and transport/settlement overhead.
export const relayLimits = {
  streamIdleTimeoutMs: 360_000,
  // Output-cap field: `max_tokens` is honored end-to-end by the relay chain;
  // the pi-ai default `max_completion_tokens` ran into 16384 truncations.
  compat: { maxTokensField: 'max_tokens' },
  // Preserve the default aggregate budget to avoid durable image offload.
  maxRequestImageBytes: 20 * 1024 * 1024, requestImageBudgetCount: 20,
  requestImageMaxBytes: 512 * 1024, requestImagePixelBudget: 2048 * 2048,
};

export function relayCatalogModels(catalog) {
  return (catalog.models ?? []).filter(m => typeof m.model === 'string').map(m => ({
    id: m.model,
    ...(m.imageReader ? { name: `${m.model}（Flash 辅助识图）` } : {}),
    ...(m.maxInputTokens > 0 ? { contextWindow: m.maxInputTokens } : {}),
    ...(m.maxOutputTokens > 0 ? { maxTokens: m.maxOutputTokens } : {}),
    ...(Array.isArray(m.inputModalities) && m.inputModalities.includes('image') ? { input: ['text', 'image'] } : {}),
    ...(Array.isArray(m.allowedReasoningEfforts) && m.allowedReasoningEfforts.some(x => x !== 'off') ? { reasoningEfforts: Object.fromEntries(m.allowedReasoningEfforts.map(x => [x, x])) } : {}),
  }));
}

export function relayPatchRows(catalog, { modelId, reasoningEffort, gatewayUrl, customProviders = {} } = {}) {
  const models = relayCatalogModels(catalog);
  if (!models.length) throw new Error('Relay 没有返回可用模型');
  const model = modelId || models[0].id;
  if (!models.some(m => m.id === model)) throw new Error('指定模型不可用');
  const effort = defaultEffort(models.find(m => m.id === model), reasoningEffort);
  const rows = [
    { id: 'agent-default-model', config: { provider: 'zmzai-relay', model, ...(effort ? { reasoningEffort: effort } : {}) } },
    { id: 'llm-pi-ai', config: { providers: { 'zmzai-relay': { displayName: 'ZMZAI Relay', ...relayLimits, retryPolicy: { mode: 'normal', maxRetries: 1 }, apiKeyEnv: 'ZMZAI_RELAY_API_KEY', api: 'openai-completions', baseURL: `${gatewayUrl}/relay`, models }, ...customProviders } } },
    ...(relayTools(catalog).length ? [{ insert: [{
      id: 'zmzai-relay-mcp', inject: ['credentials'], name: '@deepseek-ai/dsh-mcp-client',
      config: { serverName: 'relay', transport: 'streamable-http', url: gatewayUrl+'/relay/mcp',
        headers: { Authorization: 'Bearer ${credential:ZMZAI_RELAY_API_KEY}' }, expandTemplates: true,
        startupTimeoutMs: 5000, toolCallTimeoutMs: 60000, failOnStartupError: false },
    }] }] : []),
  ];
  // 尾段：locale 与桌面/CLI 都要关掉的上游条目。桌面的 extraPatch、go 桥和
  // browserPicker 插在这两段之间；CLI 直接 rows + tail。
  const tail = [
    { id: 'locale', config: { preference: 'zh' } },
    ...['llm-deepseek', 'llm-deepseek-account', 'deepseek-account', 'web-search-deepseek', 'web-deepseek-api',
      'ui-message-feedback', 'ui-settings-session-log', 'message-feedback', 'command-feedback',
      'session-log-deepseek', 'session-telemetry-otel', 'product-analytics', 'desktop-product-telemetry']
      .map(id => ({ id, disabled: true })),
  ];
  return { rows, tail, model, models };
}
