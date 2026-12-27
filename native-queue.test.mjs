import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { patchNativeQueue, zmResumeIds as ids } from './scripts/native-queue.cjs';

const session = { sessionId: 's1', openState: 'open', running: false, subagent: null, pendingSubmissions: [] };
const summary = { id: 's1', running: false };
const status = { running: false };
const message = id => ({ id, source: { kind: 'user' }, content: [{ type: 'text', text: '相同的待办' }] });
const inbox = { 'next-turn': [message('b'), message('a')], 'next-step': [] };
const plugin = new URL('./node_modules/@deepseek-ai/dsh-client-ui-conversation/', import.meta.url);
const source = await readFile(new URL('lib/client.js', plugin), 'utf8');
const nativeResume = JSON.parse(await readFile(new URL('package.json', plugin), 'utf8')).version.startsWith('0.4.');
const start = '/* zmzai-code:native-queue-start */', end = '/* zmzai-code:native-queue-end */';

test('桌面继续发送只允许已打开且无待处理交互的主会话，按消息 ID 保留顺序', () => {
  assert.deepEqual(ids(session, summary, status, false, inbox), ['b', 'a']);
  for (const patch of [
    { openState: 'cold' }, { removed: true }, { running: true }, { pendingSubmissions: [{}] },
    { awaitingFirstTurn: true }, { subagent: { address: { mode: 'continuable' } } },
  ]) assert.equal(ids({ ...session, ...patch }, summary, status, false, inbox), null);
  for (const patch of [{ origin: 'side' }, { running: true }, { id: 's2' }]) {
    assert.equal(ids(session, { ...summary, ...patch }, status, false, inbox), null);
  }
  for (const kind of ['approval', 'question', 'plan-review']) {
    assert.equal(ids(session, summary, { running: false, pendingInteraction: { kind } }, false, inbox), null);
  }
  assert.equal(ids(session, summary, status, true, inbox), null);
  for (const rows of [[], [message('a'), message('a')], [message('a'), { source: { kind: 'system' } }], [null]]) {
    assert.equal(ids(session, summary, status, false, { ...inbox, 'next-turn': rows }), null);
  }
  assert.equal(ids(session, summary, status, false, { ...inbox, 'next-step': [message('c')] }), null);
});

test('预处理可刷新已经安装的按钮，遇到原生 resumeQueue 或未知接口保留上游实现', () => {
  const code = patchNativeQueue(source);
  assert.equal(patchNativeQueue(code), code);
  assert.equal(patchNativeQueue('function QueueDock(){}'), 'function QueueDock(){}');
  if (nativeResume) return assert.equal(code, source);
  assert.equal(code.split('data-zmzai-resume-queue').length, 2);
  assert.equal(patchNativeQueue(code.replace('正在继续发送…', '旧版按钮')), code);
  assert.ok(!patchNativeQueue(code + '\nfunction resumeQueue(){}').includes(start));
});

test('内嵌按钮防连点，只发送会话和消息标识，接口拒绝时提示用户', { skip: nativeResume }, async () => {
  const code = patchNativeQueue(source);
  const calls = [], notices = [];
  const Button = runInNewContext(code.slice(code.indexOf(start), code.indexOf(end)) + '\nZMResumeQueue', {
    location: { hostname: '127.0.0.1' }, AbortSignal,
    react: {
      useState: value => [value, () => {}], useRef: current => ({ current }),
      createElement: (type, props, ...children) => ({ type, props, children }),
    },
    QueueDock_module_css_default: { header: 'header' },
    _deepseek_ai_dsh_client_ui_primitives_client: { IconSendOutlineRegular: 'icon' },
    fetch: async (url, options) => {
      calls.push({ url, options });
      return { ok: false, json: async () => ({ error: '排队消息已变化' }) };
    },
  });
  const button = Button({
    useSession: select => select(session), useSessions: select => select({ byId: { s1: summary } }),
    useSessionStatus: select => select(new Map([['s1', status]])),
    useWorkspaces: select => select({ archivedSessionIds: [] }), notify: (...args) => notices.push(args), inbox,
  });
  assert.equal(button.props['data-zmzai-resume-queue'], true);
  assert.equal(button.children.at(-1), '继续发送 2 条消息');
  await Promise.all([button.props.onClick(), button.props.onClick()]);
  assert.equal(calls.length, 1);
  const [{ url, options }] = calls;
  assert.equal(url, '/api/zmzai.resumeQueue');
  assert.equal(options.method, 'POST');
  assert.equal(options.mode, 'same-origin');
  assert.equal(options.headers['x-zmzai-task-queue'], '1');
  assert.deepEqual(JSON.parse(options.body), { sessionId: 's1', itemIds: ['b', 'a'] });
  assert.deepEqual(notices, [['error', '排队消息已变化']]);
});
