import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { createBlogGateway } from './blog-gateway.mjs';
import { validArtifactLink, validateArtifact } from './artifact-share.mjs';

const codeOrigin = 'https://code.zmzai.cloud';
const authOrigin = 'https://auth.zmzai.cloud';
const sessionOrigin = 'https://relay.zmzai.cloud';
const share = 'A'.repeat(32);
const shareLink = `${codeOrigin}/liveshare/?share=${share}`;

async function serveSharePage(page) {
  await page.route(codeOrigin + '/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname === '/liveshare/' ? '/liveshare/index.html' : url.pathname;
    if (!/^\/(?:liveshare\/(?:index\.html|viewer\.(?:js|css))|logo\.png|favicon\.png|fonts\/misans-regular\.woff2)$/.test(path)) {
      return route.abort();
    }
    await route.fulfill({ path: new URL('./website' + path, import.meta.url).pathname });
  });
}

test('上传到 Auth 时保留原字节，服务端链接只接受 Code 域名', async t => {
  const contents = new Uint8Array([115, 0, 255, 3]);
  let upload;
  let responseUrl = shareLink;
  const server = createServer(async (request, response) => {
    if (request.url === '/api/login') {
      request.resume();
      response.writeHead(200, { 'Set-Cookie': 'muzhi_session=fixture; HttpOnly' }).end('{}');
      return;
    }
    if (request.url === '/api/code/artifacts') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      upload = { headers: request.headers, contents: Buffer.concat(chunks) };
      response.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ url: responseUrl }));
      return;
    }
    response.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const local = 'http://127.0.0.1:' + server.address().port;
  const gateway = await createBlogGateway({ blogUrl: local, relayUrl: local, allowLoopbackHttp: true });
  t.after(() => gateway.close());

  await assert.rejects(gateway.shareArtifact('产物.txt', contents), /登录/);
  assert.ok((await gateway.login('sample@example.test', 'fixture')).ok);
  assert.equal(await gateway.shareArtifact('产物.txt', contents), shareLink);
  assert.deepEqual(upload.contents, Buffer.from(contents));
  assert.equal(decodeURIComponent(upload.headers['x-code-artifact-name']), '产物.txt');
  assert.equal(upload.headers.cookie, 'muzhi_session=fixture');
  assert.equal(upload.headers.origin, undefined);
  responseUrl = shareLink.replace(codeOrigin, 'https://elsewhere.test');
  await assert.rejects(gateway.shareArtifact('产物.txt', contents), /有效/);
  assert.ok(!validArtifactLink(shareLink + '&next=evil'));
  assert.throws(() => validateArtifact('folder/name', contents), /文件名/);
  assert.throws(() => validateArtifact('产物.txt', new Uint8Array(0)), /空文件/);
});

test('文件菜单补丁可重复运行且复用已授权的原始文件读取', async () => {
  const require = createRequire(import.meta.url);
  const { patchArtifactShareMenu } = require('./scripts/artifact-share-menu.cjs');
  const source = await readFile(require.resolve('@deepseek-ai/dsh-client-ui-file-actions/client'), 'utf8');
  const patched = patchArtifactShareMenu(source, true);
  assert.equal(patchArtifactShareMenu(patched, true), patched);
  assert.equal((patched.match(/\/\* zmzai-artifact-share \*\//g) ?? []).length, 1);
  assert.match(patched, /const file = await source\.read\(signal\)/);
  assert.match(patched, /zmzaiArtifactShare\.create\(source\.name, bytes\)/);
});

test('接收页登录返回原产物，HTML 用隔离预览并保留原件下载', { skip: !process.env.WEB_SMOKE }, async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ acceptDownloads: true, viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8000);
  const html = '<h1>交付报告</h1><script>document.body.dataset.executed="yes"</script>';
  const fileName = '交付报告.html';
  let loggedIn = false;
  await serveSharePage(page);
  await page.route(authOrigin + '/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/login') {
      assert.equal(url.searchParams.get('next'), shareLink);
      loggedIn = true;
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<a href="${shareLink}">完成测试登录</a>` });
    }
    assert.equal(url.pathname, '/api/code/artifacts/' + share);
    await route.fulfill({
      status: loggedIn ? 200 : 401,
      headers: {
        'access-control-allow-origin': codeOrigin,
        'access-control-allow-credentials': 'true',
        'access-control-expose-headers': 'X-Code-Artifact-Name, X-Code-Artifact-Expires',
        'x-code-artifact-name': encodeURIComponent(fileName),
        'x-code-artifact-expires': '2026-12-30T12:00:00.000Z',
        'content-type': 'application/octet-stream',
      },
      body: loggedIn ? html : '',
    });
  });

  await page.goto(shareLink);
  await page.getByRole('link', { name: '登录后打开' }).click();
  await page.getByRole('link', { name: '完成测试登录' }).click();
  await page.getByRole('heading', { name: fileName }).waitFor();
  assert.equal(page.url(), shareLink);
  const frame = page.frameLocator('#preview iframe');
  await frame.getByRole('heading', { name: '交付报告' }).waitFor();
  assert.equal(await frame.locator('body').getAttribute('data-executed'), null);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const downloading = page.waitForEvent('download');
  await page.getByRole('link', { name: '下载原文件' }).click();
  const saved = await downloading;
  assert.equal(saved.suggestedFilename(), fileName);
  assert.equal(await readFile(await saved.path(), 'utf8'), html);
});

test('会话查看页保留 Code 链接，且与分享者的页面资源跨源隔离', { skip: !process.env.WEB_SMOKE }, async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const requested = [];
  await serveSharePage(page);
  await page.route(authOrigin + '/**', route => route.abort());
  await page.route(sessionOrigin + '/**', route => {
    requested.push(route.request().url());
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<h1>LiveShare 登录</h1>',
    });
  });

  const sessionLink = codeOrigin + '/liveshare/?shareId=test-session-1';
  await page.goto(sessionLink);
  const viewer = page.locator('#session');
  await page.frameLocator('#session').getByRole('heading', { name: 'LiveShare 登录' }).waitFor();
  assert.equal(page.url(), sessionLink);
  assert.deepEqual(requested, [sessionOrigin + '/liveshare/?shareId=test-session-1']);
  assert.equal(await viewer.evaluate(frame => frame.contentDocument === null), true);
  const sandbox = await viewer.getAttribute('sandbox');
  assert.match(sandbox, /(?:^|\s)allow-top-navigation-by-user-activation(?:\s|$)/, '登录后需回到原会话页面');
  assert.doesNotMatch(sandbox, /(?:^|\s)allow-top-navigation(?:\s|$)/, '不允许脚本自行跳转顶层页面');

  await page.goto(codeOrigin + '/liveshare/');
  await page.frameLocator('#session').getByRole('heading', { name: 'LiveShare 登录' }).waitFor();
  assert.equal(requested.at(-1), sessionOrigin + '/liveshare/shares');
});
