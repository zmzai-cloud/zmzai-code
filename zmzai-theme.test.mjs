import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildZMZAITheme } from './zmzai-theme.mjs';

test('样式使用随包品牌资源，分别覆盖浅色和深色，保留 DSH 交互元素', () => {
  const css = buildZMZAITheme();
  assert.match(css, /data:image\/png;base64,/);
  assert.match(css, /data-ds-dark-theme/);
  assert.match(css, /ZMZAI Code/);
  assert.doesNotMatch(css, /https?:\/\//);
});

test('折叠导航、执行态图标、终端统计、文件差异和续接状态共享同一套主题', () => {
  const css = buildZMZAITheme();
  assert.equal(css.match(/data:image\/png;base64,/g)?.length, 1);
  for (const marker of ['_railMark', 'data-zmzai-mark', 'data-command-summary', 'data-diff-line', 'data-retry', 'prefers-reduced-motion']) {
    assert.ok(css.includes(marker), marker);
  }
  assert.doesNotMatch(css, /\[data-(?:chat-running|state|changed-files|turn-process|command-summary)[^}]*display:\s*none/);
});

test('桌面安装包包含工作台各部分的样式，Web 端内嵌同样的内容', () => {
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)));
  const theme = buildZMZAITheme();
  for (const file of ['task-center.css', 'settings.css', 'model-picker.css', 'execution.css',
    'conversation.css', 'code-blocks.css', 'file-diff.css', 'commands.css',
    'plugin-market.css', 'automation.css', 'file-browser.css', 'welcome.css']) {
    assert.ok(pkg.build.files.includes(file), file);
    const css = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.ok(css.trim() && theme.includes(css), file);
  }
});

test('本地 UI 预览包使用独立标识与预发布版本，不参与正式更新', async () => {
  const { default: preview } = await import('./scripts/ui-preview.cjs');
  const { build } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)));
  assert.match(preview.extraMetadata.version, /^\d+\.\d+\.\d+-ui\.\d+$/);
  assert.notEqual(preview.appId, build.appId);
  assert.notEqual(preview.productName, build.productName);
  assert.equal(preview.mac.extendInfo.CFBundleDisplayName, preview.productName);
  assert.equal(preview.publish, null);
  assert.deepEqual(preview.files, build.files);
});
