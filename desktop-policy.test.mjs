import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDesktopPolicy } from './desktop-policy.mjs';

test('桌面窗口仅允许本次启动的本机地址，拒绝任意外部或文件地址', () => {
  const policy = createDesktopPolicy();
  assert.equal(policy.add('http://127.0.0.1:9000/#token'), true);
  assert.equal(policy.add('http://evil.test:9001/'), false);
  assert.equal(policy.add('http://localhost:9002/'), false);
  assert.equal(policy.allows('http://127.0.0.1:9000/login'), true);
  assert.equal(policy.allows('http://127.0.0.1:9001/'), false);
  assert.equal(policy.allows('file:///etc/passwd'), false);
  assert.equal(policy.allows('https://evil.test/'), false);
  policy.reset(); assert.equal(policy.allows('http://127.0.0.1:9000/'), false);
});

test('只允许正常 HTTPS 链接交给系统浏览器', () => {
  const policy = createDesktopPolicy();
  assert.equal(policy.external('https://example.com/path'), true);
  assert.equal(policy.external('https://user:pass@example.com/'), false);
  assert.equal(policy.external('http://example.com'), false);
  assert.equal(policy.external('file:///tmp/a'), false);
});

test('已登记的本机地址也拒绝携带凭据的跳转', () => {
  const policy = createDesktopPolicy();
  policy.add('http://127.0.0.1:9134/');
  assert.equal(policy.allows('http://user@127.0.0.1:9134/login'), false);
  assert.equal(policy.allows('http://:pass@127.0.0.1:9134/'), false);
  assert.equal(policy.allows('http://127.0.0.1:9134/task'), true);
});

test('外部浏览器仅允许标准 HTTPS 端口', () => {
  const policy = createDesktopPolicy();
  assert.equal(policy.external('https://example.com:443/test'), true);
  assert.equal(policy.external('https://example.com:8443/test'), false);
});
