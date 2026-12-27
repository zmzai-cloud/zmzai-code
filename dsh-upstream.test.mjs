import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { patchModelRefreshMenu } from './scripts/model-refresh-menu.cjs';
import { patchTaskReceipt } from './scripts/task-receipt.cjs';
import { commandSummary } from './scripts/rebrand-client.cjs';
import { summarize } from './scripts/dsh-watch.mjs';

test('DSH 跟进分别保留主帖点赞榜、赞成票榜和未上榜的关注帖', () => {
  const post = (number, likes, upvoteCount) => ({ number, upvoteCount, reactions: { totalCount: likes } });
  const a = post(1, 8, 1), b = post(2, 0, 9);
  const result = summarize({
    repository: { releases: { nodes: [{ publishedAt: null }] }, post9703: post(9703, 0, 2) },
    likes: { discussionCount: 3, nodes: [a, b] }, votes: { nodes: [b, a] },
  }, { latest: 'v2', next: 'v3' }, 'v1');
  assert.deepEqual([result.pinned, result.latest, result.next], ['v1', 'v2', 'v3']);
  assert.deepEqual(result.byThumbsUp.map(p => p.number), [1, 2]);
  assert.deepEqual(result.byUpvotes.map(p => p.number), [2, 1]);
  assert.deepEqual(result.watched.map(p => [p.number, p.thumbsUp, p.upvotes]), [[9703, 0, 2]]);
  assert.deepEqual(result.releases, []);
});

// Small, executable stand-ins for the two picker contracts. No upstream bundle
// is downloaded by the tests or evaluated in the test process.
function picker(extra) {
  return [
    'function ModelSelect({locked,available,directory,load,select,resolveText,t,renderSlot,' + extra + 'useMobile,useDocumentPortal}){',
    extra ? 'useProjection("agentTeam");' : '',
    'const state={pending:null},pane={kind:"root"};const{pending}=state;const busy=pending!==null;',
    'function key(event){if(!open)return;if(pane.kind===`detail`&&event.key===`Tab`)return;}',
    'return [pane.kind===`effort`&&(0,react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment,{})]}',
    'function inject(){return{available,directory:directory.store,load:()=>directory.load()}}',
    'ModelSelect({...inject(), t:()=>"模型", useProjection})',
  ].join('\n');
}

for (const extra of ['', 'useProjection,']) {
  test('刷新保留模型选择器其他参数，依次清理缓存并重载目录 ' + (extra ? '0.4' : '0.3'), async () => {
    const code = patchModelRefreshMenu(picker(extra), true);
    assert.equal(patchModelRefreshMenu(code, true), code);
    const actions = [];
    const [row] = runInNewContext(code, {
      available: true, useProjection: key => actions.push(key),
      models: { catalog: { invalidate: () => actions.push('invalidate') } },
      directory: { load: () => actions.push('load') },
      location: { hostname: 'localhost' }, document: { baseURI: 'http://localhost/' }, URL, AbortSignal,
      fetch: async () => ({ ok: true, json: async () => ({ count: 2 }) }),
      react: { useState: value => [value, () => {}], useRef: value => ({ current: value }) },
      react_jsx_runtime: { jsx: (_, props) => props, jsxs: (_, props) => props },
      ModelSelect_module_css_default: {},
    });
    row.children[0].onClick();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(actions, [...(extra ? ['agentTeam'] : []), 'invalidate', 'load']);
  });
}

const previous = 'function selectSessionDirectory(state,sessionId){return state.byId[sessionId].cwd}';
const current = 'function listedWorkingDirectory(list,id){return list.byId[id].cwd}' +
  'function activeExecutionHost(ctx,sessionId){return ctx.hosts[sessionId]}';
const tools = 'function terminalCardModel(){} function toolRowModel(name,block,cwd){capture(cwd);return {}} ctx.plugin(bashToolviewSample);';
const receipt = source => patchTaskReceipt(source, true, commandSummary);

test('回执使用当前执行环境的工作目录，缺少活动环境时回退到该会话目录', () => {
  for (const [helpers, hosts, expected] of [
    [previous, {}, '/base'], [current, { s: { cwd: '/active' } }, '/active'], [current, {}, '/base'],
  ]) {
    const output = receipt(helpers + tools);
    assert.equal(receipt(output), output);
    const directories = [];
    let render;
    const ctx = {
      hosts, plugin: plugin => plugin?.apply(ctx),
      uiConversation: { events: { register() {} } },
      slots: { inject: (_, create) => create(), register: (_, component) => { render = component; } },
    };
    runInNewContext(output, {
      ctx, CONVERSATION_NS: 'conversation', bashToolviewSample: null,
      capture: cwd => directories.push(cwd),
      react: {
        useState: () => [], useSyncExternalStore: (_, read) => read(), useMemo: fn => fn(),
        createElement: (type, props) => typeof type === 'function' ? type(props) : null,
      },
    });
    const root = { kind: 'tool-result', name: 'edit', call: {}, subCalls: [] };
    render({
      sessionId: 's', turn: { data: new Map([['zmzai-timing', { toolCalls: 1, retries: 0 }]]) },
      t: () => '运行中', useAccess: () => true, useSession: fn => fn({}),
      useChat: () => ({ turnDataSource: () => ({ getSnapshot: () => [{ root }] }) }),
      useSessions: fn => fn({ byId: { s: { cwd: '/base' } } }),
    });
    assert.deepEqual(directories, [expected]);
  }
});

test('出现未知或冲突的入口时拒绝修改上游组件', () => {
  for (const source of [picker('unknown,'), picker('') + picker('useProjection,')]) {
    assert.throws(() => patchModelRefreshMenu(source, true), /刷新接口发生变化/);
    assert.equal(patchModelRefreshMenu(source, false), source);
  }
  for (const source of [tools, previous + current + tools, previous + previous + tools]) {
    assert.throws(() => receipt(source), /验收接口发生变化/);
    assert.equal(patchTaskReceipt(source, false, commandSummary), source);
  }
});
