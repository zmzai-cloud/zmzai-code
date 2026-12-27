// Run under the packaged Electron. A working login window alone does not load
// Harness's native modules or the packaged web server dependencies.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const entry = pathToFileURL(join(process.argv[2], 'muzhi-start.mjs'));
const { startDsh, terminateChild } = await import(entry.href);
const { accountSettings } = await import(new URL('./model-settings.mjs',entry));
const { relayRefreshPath } = await import(new URL('./relay-model-refresh.mjs', entry));
const homeDir = join(process.cwd(), 'harness');
const settings = await accountSettings(homeDir, 'https://auth.example.test', 'packaged-smoke');
let child, goServer, goHello;
const gateway = createServer((request, response) => {
  if (request.url !== '/relay/models' || request.headers.authorization !== 'Bearer fixture') {
    response.writeHead(401).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json' })
    .end(JSON.stringify({ models: [{ model: 'smoke-refreshed' }] }));
});
gateway.listen(0, '127.0.0.1');
await once(gateway, 'listening');
// Keep the packaged smoke test offline on every platform.
{
  const { WebSocketServer } = createRequire(join(process.argv[2], 'package.json'))('ws');
  goServer = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(goServer, 'listening');
  process.env.ZMZAI_GO_SERVER = `ws://127.0.0.1:${goServer.address().port}`;
  goHello = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Go 插件未连接测试服务')), 60000);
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
    { url: `http://127.0.0.1:${gateway.address().port}`, capability: 'fixture', mintGoTicket: async () => ({ ticket: 'fixture-ticket' }) },
    {
      homeDir, settings,
      workspace: join(process.cwd(), 'project'),
      onChild: proc => { child = proc; if (goServer) proc.stderr.on('data', data => process.stderr.write(data)); },
    },
  );
  assert.ok(go, 'Go 插件未初始化');
  const hello = await goHello;
  assert.equal(hello.deviceId, go);
  assert.ok(hello.features.includes('task-queue'), '包内桥接应发现宿主队列');
  assert.ok(hello.features.includes('session-search'), '包内桥接应发现宿主会话搜索服务');
  assert.ok(hello.features.includes('search-pages') && hello.features.includes('session-pin'), '包内桥接应支持搜索分页和会话收藏');
  // The browser normally exchanges the one-time URL for a session cookie.
  const signal = AbortSignal.timeout(10000);
  const login = await fetch(url, { redirect: 'manual', signal });
  assert.equal(login.status, 303);
  const cookie = login.headers.getSetCookie()[0]?.split(';')[0];
  assert.ok(cookie, '工作台未设置会话 Cookie');
  const response = await fetch(new URL('/', url), { headers: { cookie }, redirect: 'error', signal });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<title>ZMZAI Code<\/title>/);
  const queueUrl = new URL('/api/zmzai.taskQueue', url);
  const list = origin => fetch(queueUrl, {
    method: 'POST', redirect: 'manual', signal, body: JSON.stringify({ action: 'list' }),
    headers: { cookie, 'content-type': 'application/json', 'x-zmzai-task-queue': '1', origin },
  });
  assert.ok((await list('https://external.invalid')).status >= 400);
  const local = await list(queueUrl.origin);
  assert.equal(local.status, 200);
  const { queue } = await local.json();
  assert.equal(queue.paused, true);
  assert.equal(queue.active, null);
  assert.deepEqual(queue.items, []);
  const refreshed = await fetch(new URL(relayRefreshPath, url), {
    method: 'POST', headers: { cookie }, redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  assert.equal(refreshed.status, 200);
  assert.deepEqual(await refreshed.json(), { count: 1 });
  const patch = await readFile(join(settings.dir, 'cordis.patch.yml'), 'utf8');
  assert.match(patch, /smoke-refreshed/);
  assert.match(patch, /preset-zmzai-repair/, '打包后应可加载专注修复预设');
  assert.equal(child.exitCode, null);
  console.log('已验证安装包内的 Harness 启动、工作台入口、跨项目队列、Go 能力声明和 Relay 模型热刷新');
} finally {
  await terminateChild(child);
  gateway.closeAllConnections();
  await new Promise(resolve => gateway.close(resolve));
  if (goServer) { for (const socket of goServer.clients) socket.terminate(); await new Promise(resolve => goServer.close(resolve)); }
}
