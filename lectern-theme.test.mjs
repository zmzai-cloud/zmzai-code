import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLecternTheme } from './lectern-theme.mjs';

test('样式使用随包品牌资源，分别覆盖浅色和深色，保留 DSH 交互元素', () => {
  const css = buildLecternTheme();
  assert.match(css, /data:image\/png;base64,/);
  assert.match(css, /data-ds-dark-theme/);
  assert.match(css, /ZMZAI Code/);
  assert.doesNotMatch(css, /https?:\/\//);
});

test('折叠导航、执行态图标、终端统计、文件差异和续接状态共享同一套主题', () => {
  const css = buildLecternTheme();
  assert.equal(css.match(/data:image\/png;base64,/g)?.length, 1);
  for (const marker of ['_railMark', 'data-zmzai-mark', 'data-command-summary', 'data-diff-line', 'data-retry', 'prefers-reduced-motion']) {
    assert.ok(css.includes(marker), marker);
  }
  assert.doesNotMatch(css, /\[data-(?:chat-running|state|changed-files|turn-process|command-summary)[^}]*display:\s*none/);
});
