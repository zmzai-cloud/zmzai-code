import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { patchModelRefreshMenu } from './scripts/model-refresh-menu.cjs';

// Older prepared bundles already have refresh. Preserve their native back
// handler, which also records the row to refocus on the parent menu.
const installed = `/* zmzai-code:relay-model-refresh */
  const back=from=>{paneFocus.current=from;setPane(ROOT_PANE)};
  const props = {"data-model-menu":\`\`,children:[pane.kind===\`root\`&&(0,react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment,{})]};
  props.children[0]`;

test('已有刷新补丁的模型列表和推理页支持原生返回，重复构建不添加第二个入口', () => {
  const prepared = patchModelRefreshMenu(installed, true);
  assert.equal(patchModelRefreshMenu(prepared, true), prepared);
  for (const kind of ['model', 'effort', 'root', 'detail']) {
    const pane = { kind };
    const props = {
      pane, relayRefreshZh: true, t: key => key,
      react_jsx_runtime: { jsx: (_, props) => props, jsxs: (_, props) => props },
      ROOT_PANE: { kind: 'root' }, setPane: next => { props.next = next; }, paneFocus: {},
    };
    assert.equal(runInNewContext(prepared, { ...props, currentChoice: undefined }), false);
    const row = runInNewContext(prepared, { ...props, currentChoice: {} });
    if (kind === 'root' || kind === 'detail') {
      assert.equal(row, false);
      continue;
    }
    assert.equal(row['data-zmzai-model-back'], kind);
    assert.equal(row['aria-keyshortcuts'], 'Escape');
    row.onClick();
    assert.equal(props.paneFocus.current, pane);
    assert.equal(props.next, props.ROOT_PANE);
  }
});

test('上游模型菜单返回接口变化时拒绝写入未知代码', () => {
  const changed = installed.replace('const back=', 'const returnToRoot=');
  assert.throws(() => patchModelRefreshMenu(changed, true), /返回接口发生变化/);
  assert.equal(patchModelRefreshMenu(changed, false), changed);
});
