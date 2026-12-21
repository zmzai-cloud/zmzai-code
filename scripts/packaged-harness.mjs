// Run under the packaged Electron. A working login window alone does not load
// Harness's native modules or the packaged web server dependencies.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { readFile, readlink, realpath } from 'node:fs/promises';
import { realpathSync } from 'node:fs';

const runtimeRoot = process.platform === 'win32' ? realpathSync.native(process.argv[2]) : process.argv[2];
const entry = pathToFileURL(join(runtimeRoot, 'muzhi-start.mjs'));
const { startDsh, terminateChild } = await import(entry.href);
const { accountSettings } = await import(new URL('./model-settings.mjs',entry));
const homeDir = join(process.cwd(), 'harness');
const settings = await accountSettings(homeDir, 'https://auth.example.test', 'packaged-smoke');
let child, goServer, goHello;
if (process.platform === 'win32') {
  const { WebSocketServer } = createRequire(join(process.argv[2], 'package.json'))('ws');
  goServer = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(goServer, 'listening');
  process.env.ZMZAI_GO_SERVER = `ws://127.0.0.1:${goServer.address().port}`;
  process.env.ZMZAI_GO_LOG_LEVEL = 'debug';
  goHello = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Go 插件未连接测试服务')), 20000);
    goServer.once('connection', (socket, request) => {
      try { assert.equal(request.headers.authorization, 'Bearer fixture-ticket'); }
      catch (error) { clearTimeout(timer); reject(error); return; }
      socket.once('message', bytes => {
        try { const hello = JSON.parse(bytes); assert.equal(hello.type, 'host.hello'); clearTimeout(timer); socket.send(JSON.stringify({v:1,type:'host.ready'})); resolve(hello); }
        catch (error) { clearTimeout(timer); reject(error); }
      });
    });
  });
  goHello.catch(() => {});
}
try {
  const { url, go } = await startDsh(
    { models: [{ model: 'smoke' }] },
    { url: 'http://127.0.0.1:1', capability: 'fixture', mintGoTicket: async () => ({ ticket: 'fixture-ticket' }) },
    {
      homeDir, settings,
      workspace: join(process.cwd(), 'project'),
      onChild: proc => { child = proc; if (goServer) { proc.stderr.on('data', data => process.stderr.write(data)); proc.stdout.on('data', data => process.stdout.write(data)); } },
    },
  );
  if (goServer) { assert.ok(go, 'Go 插件未初始化'); const link = join(homeDir, 'profiles', 'web', 'node_modules', '@zmzai', 'go-bridge'); console.log('Go 联接', await readlink(link), await realpath(link)); const rows = JSON.parse(await readFile(join(settings.dir, 'cordis.patch.yml'), 'utf8')); console.log('Go 配置', JSON.stringify(rows.find(row => row.insert?.some(item => item.id === 'zmzai-go')))); const plugin = await import(pathToFileURL(join(await realpath(link), 'index.mjs')).href); console.log('Go 入口', plugin.name, typeof plugin.apply); console.log('已启动工作台，等待 Go 握手'); assert.equal((await goHello).deviceId, go); }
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
  if (goServer) { for (const socket of goServer.clients) socket.terminate(); await new Promise(resolve => goServer.close(resolve)); }
}
