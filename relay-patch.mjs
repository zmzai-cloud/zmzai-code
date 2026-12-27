// CLI 复用桌面端的模型目录和默认推理档。不加载桌面插件。
import { relayTools } from './relay-mcp.mjs';
import { relayModelChoices } from './relay-model-refresh.mjs';
import { defaultEffort } from './muzhi-start.mjs';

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

export function relayPatchRows(catalog, { modelId, reasoningEffort, gatewayUrl, customProviders = {} } = {}) {
  const models = relayModelChoices(catalog);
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
  const tail = [
    { id: 'locale', config: { preference: 'zh' } },
    ...['llm-deepseek', 'llm-deepseek-account', 'deepseek-account', 'web-search-deepseek', 'web-deepseek-api',
      'ui-message-feedback', 'ui-settings-session-log', 'message-feedback', 'command-feedback',
      'session-log-deepseek', 'session-telemetry-otel', 'product-analytics', 'desktop-product-telemetry']
      .map(id => ({ id, disabled: true })),
  ];
  return { rows, tail, model, models };
}
