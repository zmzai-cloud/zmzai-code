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
