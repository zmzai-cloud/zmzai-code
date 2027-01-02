import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { win32 } from 'node:path';
import { runInNewContext } from 'node:vm';
import preview from './scripts/ui-preview.cjs';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const desktop = read('./desktop.mjs');
const { build } = JSON.parse(read('./package.json'));
const resourcesPath = 'C:\\Program Files\\ZMZAI Code\\resources';

// Evaluate just the startup options without requesting an instance lock or starting DSH.
function branding(platform, isPackaged, version) {
  const setup = desktop.slice(desktop.indexOf('const windows ='), desktop.indexOf('if (uiPreview) {'));
  let id;
  const icon = runInNewContext(setup.replace('import.meta.url', 'entry') + '\nwindowIcon', {
    process: { platform, resourcesPath },
    app: { isPackaged, getVersion: () => version, setName() {}, setAppUserModelId(value) { id = value; } },
    join: win32.join, dirname: win32.dirname, fileURLToPath: (path) => path,
    entry: win32.join(isPackaged ? win32.join(resourcesPath, 'app.asar') : 'C:\\dev', 'desktop.mjs'),
  });
  return { icon, id };
}

test('Windows 正式版和 RC 共用应用标识，图标来自 ASAR 外的 ICO', () => {
  for (const version of ['1.3.2', '1.4.0-rc.9']) {
    assert.deepEqual(branding('win32', true, version), {
      id: build.appId, icon: win32.join(resourcesPath, 'icon.ico'),
    });
  }
  assert.equal(branding('win32', true, preview.extraMetadata.version).id, preview.appId);
  assert.equal(branding('win32', false, '1.4.0').icon, 'C:\\dev\\assets\\icon-mac.png');
  for (const platform of ['darwin', 'linux'])
    assert.deepEqual(branding(platform, true, '1.4.0'), { id: undefined, icon: undefined });
});

test('工作台、登录和云崽窗口共用 Windows 图标', () => {
  const companion = read('./electron/yunzai/desktop.mjs');
  assert.match(desktop, /installCompanion\(\{[^}]*\bwindowIcon\b/);
  for (const source of [desktop, companion]) {
    const windows = source.split('new BrowserWindow(').slice(1);
    assert.ok(windows.length);
    for (const options of windows) assert.match(options.split('webPreferences')[0], /icon:\s*windowIcon\b/);
  }
});
