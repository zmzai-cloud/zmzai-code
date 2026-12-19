import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { compactImageHistory, imageRef } from './image-history.mjs';

const text = text => ({ type: 'text', text });
const image = id => ({ type: 'image_url', image_url: { url: `https://example.test/${id}`, detail: 'high' } });
const user = (...content) => ({ role: 'user', content });
const answer = { role: 'assistant', content: '这是助手原回复' };
const old = image('private?token=hidden');
const ref = imageRef(old.image_url.url);
const command = `恢复图片 ${ref}`;
const recent = user(image(1), image(2), image(3));

test('少量图片不改写；数量压力下保留最近整轮比较与所有本轮图片', () => {
  const messages = [user(text('原问题'), old), answer, recent, answer, user(text('继续'))];
  assert.equal(compactImageHistory(messages).messages, messages);
  messages.push(user(image(4), image(5)), { role: 'assistant', content: '处理中', tool_calls: [{}] },
    { role: 'tool', content: [image(6)] }, user(text('提醒')));
  const snapshot = structuredClone(messages);
  const out = compactImageHistory(messages);
  assert.deepEqual(out.compacted, [ref]);
  assert.deepEqual(messages, snapshot);
  assert.deepEqual(out.messages.slice(1), messages.slice(1));
  assert.deepEqual(out.messages[0].content[0], text('原问题'));
  const marker = out.messages[0].content[1].text;
  assert.ok(marker.includes(command));
  assert.match(marker, /原回复/);
  assert.doesNotMatch(marker, /private|hidden|这是助手/);
});

test('大内联图片触发字节压力，但无已回复历史时不丢图', () => {
  const large = { type: 'image_url', image_url: { url: 'data:image/png;base64,' + 'AAAA'.repeat(1024 * 1024) } };
  const pending = [user(large), { role: 'assistant', content: null, reasoning_content: '私有' }, user(text('补充'))];
  assert.equal(compactImageHistory(pending, { keepRecent: 0 }).messages, pending);
  const out = compactImageHistory([user(large), answer, user(image(1)), answer, user(image(2)), answer, user()]);
  assert.deepEqual(out.compacted, [imageRef(large.image_url.url)]);
  assert.ok(JSON.stringify(out.messages).length < 1000);
});

test('仅用本会话准确匹配的识图记录，限定长度，不给多图分配猜测描述', () => {
  const inline = { type: 'image_url', image_url: { url: 'data:image/png;base64,YWJj' } };
  const messages = [user(inline, old), answer, recent, answer, user()];
  const key = part => createHash('sha256').update(part.image_url.url).digest('hex');
  const descriptions = new Map([[key(inline), '已识别内容' + '字'.repeat(600) + '末尾'], [key(old), '可变地址旧数据']]);
  const out = compactImageHistory(messages, { descriptions });
  const [first, second] = out.messages[0].content;
  assert.match(first.text, /不可信.*已识别内容.*节选/);
  assert.doesNotMatch(first.text, /末尾/);
  assert.match(second.text, /多图/);
  assert.doesNotMatch(second.text, /已识别内容|这是助手|可变地址旧数据/);
  assert.doesNotMatch(JSON.stringify(compactImageHistory(messages)), /已识别内容/);
  assert.equal(descriptions.size, 2);
});

test('仅最新用户独立命令恢复指定原图，稳定引用不依赖消息下标，不跨请求保存', () => {
  const history = [user(old, image('another')), answer, recent, answer];
  const out = compactImageHistory([{ role: 'system', content: '规则' }, ...history, user(text(`${command}\r\n请放大`))]);
  assert.deepEqual(out.restored, [ref]);
  assert.deepEqual(out.compacted, [imageRef(image('another').image_url.url)]);
  assert.equal(out.messages[1].content[0], old);
  const next = compactImageHistory([...history, user(text(command)), answer, user(text(`不要${command}`)),
    { role: 'tool', content: command }]);
  assert.deepEqual(next.restored, []);
  assert.ok(next.compacted.includes(ref));
  const other = compactImageHistory([{ role: 'user', content: command }]);
  assert.deepEqual(other.missing, [ref]);
  assert.doesNotMatch(JSON.stringify(other), /private|hidden/);
});

test('预算未触发也能确认历史引用，不把本轮图片或工具输出当作可恢复历史', () => {
  const messages = [user(old), answer, { role: 'user', content: command }];
  const out = compactImageHistory(messages);
  assert.equal(out.messages, messages);
  assert.deepEqual(out.restored, [ref]);
  assert.deepEqual(compactImageHistory([user(old, text(command))]).missing, [ref]);
  assert.deepEqual(compactImageHistory([{ role: 'tool', content: [old] }, answer, user(text(command))]).missing, [ref]);
});
