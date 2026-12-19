import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { compactImageHistory, imageRef } from './image-history.mjs';

const text = text => ({ type: 'text', text });
const image = id => ({ type: 'image_url', image_url: { url: `https://example.test/${id}`, detail: 'high' } });
const user = (...content) => ({ role: 'user', content });
const answer = { role: 'assistant', content: '原回复' };

test('五张历史图片自然语言比较不改写，即使已有描述也不省略', () => {
  const pictures = Array.from({ length: 5 }, (_, i) => image(i));
  const messages = [...pictures.flatMap(p => [user(p), answer]), user(text('比较第一张和第五张的区别'))];
  const snapshot = structuredClone(messages);
  const key = createHash('sha256').update(pictures[0].image_url.url).digest('hex');
  const result = compactImageHistory(messages, { keepRecent: 0, descriptions: new Map([[key, '已有描述']]) });
  assert.equal(result.messages, messages);
  assert.deepEqual(messages, snapshot);
  assert.deepEqual(result.compacted, []);
});

test('压力下的大图片也保持原样', () => {
  const large = { type: 'image_url', image_url: { url: 'data:image/png;base64,' + 'AAAA'.repeat(1024 * 1024) } };
  const messages = [user(large), answer, user(text('比较之前的图片'))];
  assert.equal(compactImageHistory(messages).messages, messages);
});

test('保留恢复命令与未找到提示，限定为当前请求中已回答的历史', () => {
  const old = image('private?token=hidden');
  const ref = imageRef(old.image_url.url);
  const command = `恢复图片 ${ref}`;
  const messages = [user(old), answer, user(text(`${command}\r\n请放大`))];
  const result = compactImageHistory(messages);
  assert.equal(result.messages, messages);
  assert.deepEqual(result.restored, [ref]);
  assert.deepEqual(result.missing, []);
  assert.deepEqual(compactImageHistory([user(old, text(command))]).missing, [ref]);
  assert.deepEqual(compactImageHistory([{ role: 'tool', content: [old] }, answer, user(text(command))]).missing, [ref]);
  assert.deepEqual(compactImageHistory([user(old), answer, user(text(`不要${command}`))]).restored, []);
});
