import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pairingImage } from './electron/go-pairing.mjs';

const require = createRequire(import.meta.url);
const { PNG } = require('pngjs');
const jsQR = require('jsqr');
const now = 1700000000000;
const url = 'https://go.zmzai.cloud/pair#v1.' + 'a'.repeat(43);

test('二维码可解码为原始一次性配对链接，同时保留手动配对码', async () => {
  const result = await pairingImage({ url, code: '12345678', expiresAt: now + 600000 }, now);
  const data = result.image.match(/^data:image\/png;base64,(.+)$/)[1];
  const png = PNG.sync.read(Buffer.from(data, 'base64'));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.equal(decoded?.data, url);
  assert.equal(result.code, '12345678');
  assert.ok(!JSON.stringify(result).includes(url), '配对链接不应作为明文传到工作台');
});

test('二维码拒绝非本站、格式错误和已过期的配对信息', async () => {
  for (const input of [
    { url: url.replace('go.zmzai.cloud', 'example.com'), code: '12345678', expiresAt: now + 1 },
    { url, code: '1234567x', expiresAt: now + 1 },
    { url, code: '12345678', expiresAt: now },
    { url, code: '12345678', expiresAt: now + 12 * 60000 },
  ]) await assert.rejects(pairingImage(input, now));
});
