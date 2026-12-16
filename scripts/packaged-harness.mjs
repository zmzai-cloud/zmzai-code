// Run under the packaged Electron. A working login window alone does not load
// Harness's native modules or the packaged web server dependencies.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const entry = pathToFileURL(join(process.argv[2], 'muzhi-start.mjs'));
const { startDsh, terminateChild } = await import(entry.href);
const { accountSettings } = await import(new URL('./model-settings.mjs',entry));
const homeDir = join(process.cwd(), 'harness');
const settings = await accountSettings(homeDir, 'https://auth.example.test', 'packaged-smoke');
let child;
try {
  const { url } = await startDsh(
    { models: [{ model: 'smoke' }] },
    { url: 'http://127.0.0.1:1', capability: 'fixture' },
    {
      homeDir, settings,
      workspace: join(process.cwd(), 'project'),
      onChild: proc => { child = proc; },
    },
  );
  // The browser normally exchanges the one-time URL for a session cookie.
  const signal = AbortSignal.timeout(10000);
  const login = await fetch(url, { redirect: 'manual', signal });
  assert.equal(login.status, 303);
  const cookie = login.headers.getSetCookie()[0]?.split(';')[0];
  assert.ok(cookie, '工作台未设置会话 Cookie');
  const response = await fetch(new URL('/', url), { headers: { cookie }, redirect: 'error', signal });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<title>ZMZAI Code<\/title>/);
  console.log('已验证安装包内的 Harness 启动和工作台入口');
} finally {
  await terminateChild(child);
}
