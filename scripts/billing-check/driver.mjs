import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBlogGateway } from './blog-gateway.mjs';
import { apply } from './conversation-options.mjs';
import { accountSettings } from './model-settings.mjs';
import { Session } from '@deepseek-ai/dsh-session-store';
import { ArraySessionData } from '@deepseek-ai/dsh-session-data';
import { buildSessionHeader } from '@deepseek-ai/dsh-session';

function sessionData(id, history = []) {
  const data = new ArraySessionData({ header: buildSessionHeader(id), events: [...history], inheritedEventCount: 0 });
  return Session.fromData(data, { mode: history.length ? 'restore' : 'create' });
}
// The synthetic transcript matches the response checked in mainRequest below.
function appendTurn(session, turn) {
  const source = { kind: 'model', provider: 'zmzai-relay', model: 'main' };
  const content = (text) => [{ type: 'text', text }];
  const append = { surfaceOp: 'append' };
  return session.append([
    ['turn/start', { turn }],
    [
      'user/message',
      { role: 'user', id: 'u' + turn, source: { kind: 'user' }, content: content('怎样检查缓存？') },
      append,
    ],
    [
      'assistant/message',
      {
        turn,
        step: turn,
        stream: [],
        message: { role: 'assistant', id: 'a' + turn, source, content: content('请先检查命中率。') },
        usage: { inputTokens: 10, outputTokens: 2 },
      },
      append,
    ],
    ['turn/end', { turn, reason: { kind: 'completed' } }],
  ]);
}
const origin = process.argv[2];
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const home = await mkdtemp(join(tmpdir(), 'trial-'));
const gateway = await createBlogGateway({ blogUrl: origin, relayUrl: origin + '/api/v1', allowLoopbackHttp: true });
process.env.ZMZAI_RELAY_GATEWAY_URL = gateway.url;
process.env.ZMZAI_RELAY_API_KEY = gateway.capability;
async function login(owner) {
  assert.ok((await gateway.login(owner + '@example.test', 'fixture')).ok);
  process.env.ZMZAI_MODEL_HOME = (await accountSettings(home, origin, owner)).dir;
  let handle, observe, stop;
  const providers = {
    'zmzai-relay': {
      api: 'openai-completions',
      baseURL: gateway.url + '/relay',
      models: [{ id: 'main' }, { id: 'glm-5.3-flash' }, { id: 'manual' }, { id: 'fault' }],
    },
  };
  await apply({
    sessionProjections: { register() {} },
    systemPrompt: { getSectionOrder: () => 1, section() {} },
    on(name, fn) {
      if (name === 'session/event') observe = fn;
    },
    effect(fn) {
      stop = fn();
    },
    settings: { describe: () => [{ ns: 'llm-pi-ai', value: { providers } }] },
    connection: {
      fetch: {
        register(spec) {
          handle = spec.fetch;
        },
      },
    },
  });
  async function send(action, params = {}) {
    const result = await handle(
      new Request(origin + '/api/zmzai.conversation', {
        method: 'POST',
        headers: {
          host: new URL(origin).host,
          origin,
          'content-type': 'application/json',
          'x-zmzai-conversation': '1',
        },
        body: JSON.stringify({ action, ...params }),
      }),
    );
    assert.equal(result.status, 200);
    return result.json();
  }
  function deliver(session, events) {
    for (const event of events) observe(session, event);
    return { sessionId: session.id, turn: events.at(-1).data.turn, endedAt: events.at(-1).time, version: 0 };
  }
  return { send, deliver, stop };
}
const records = [];
async function mainRequest(n) {
  const result = await fetch(gateway.url + '/relay/chat/completions', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + gateway.capability, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'main',
      stream: false,
      max_tokens: 64,
      messages: [{ role: 'user', content: '怎样检查缓存？' }],
    }),
  });
  const answer = await result.json();
  assert.equal(result.status, 200);
  assert.deepEqual(answer.usage, { prompt_tokens: 10, completion_tokens: 2 });
  assert.equal(answer.choices[0].message.content, '请先检查命中率。');
  records.push({
    turn: n,
    kind: 'main',
    model: 'main',
    requestId: result.headers.get('x-request-id'),
    input: 10,
    output: 2,
  });
}
async function provePair(a, session, n, model) {
  const { send, deliver } = a;
  await mainRequest(n);
  const rows = appendTurn(session, n);
  const ticket = { ...deliver(session, rows), version: (await send('read')).revision };
  // Simulate two callers sharing the service. Then replay the entire turn after saving settings.
  const pair = await Promise.all([send('suggest', ticket), send('suggest', ticket)]);
  const shown = pair.filter((r) => r.text).length;
  assert.equal(shown, !model || model === 'fault' ? 0 : 1, 'visible count ' + n);
  const { revision } = await send('save', { update: { style: n % 2 ? 'board' : 'default' } });
  deliver(session, structuredClone(rows));
  assert.equal((await send('suggest', { ...ticket, version: revision })).text, '');
  const detail = (await send('usage')).find((r) => r.kind === 'suggestion' && r.model === model);
  if (model) {
    assert.equal(detail.requests, 1);
    assert.ok(detail.requestId);
    records.push({
      turn: n,
      kind: 'suggestion',
      model,
      requestId: detail.requestId,
      input: detail.input,
      output: detail.output,
    });
  }
  return { rows, ticket };
}
try {
  const a = await login('demo');
  const first = await provePair(a, sessionData('same'), 1, 'glm-5.3-flash');
  await a.stop();
  const b = await login('demo');
  const next = sessionData('same', first.rows);
  b.deliver(next, first.rows);
  assert.equal((await b.send('suggest', first.ticket)).text, '');
  assert.ok((await b.send('restore', first.ticket)).text);
  assert.deepEqual(await b.send('usage'), []);
  await b.send('save', { update: { suggest: false } });
  await provePair(b, next, 2, null);
  for (const [n, model] of [
    [3, 'manual'],
    [4, 'fault'],
  ]) {
    await b.send('save', { update: { suggest: true, replyModel: { provider: 'zmzai-relay', model } } });
    await provePair(b, next, n, model);
  }
  await b.stop();
  console.log(JSON.stringify(records));
} finally {
  await gateway.close();
  await rm(home, { recursive: true, force: true });
}
