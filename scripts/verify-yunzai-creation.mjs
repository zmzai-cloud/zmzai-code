// Real Electron + DSH. All identity, traffic, artwork and profile data belong
// to this fixture. The paste event never touches the system clipboard.
import { _electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const model = 'yunzai-visual-fixture';
const prompt = '照这张图创造一只薄荷色小鲸鱼，保留粉腮红和小尾巴，叫海盐';
const textOnly = '画一只香芋色鲸鱼，加上小水花，取名芋圆';
const drawing = {
  name: '海盐',
  layers: [
    [
      '#5ec0cc',
      'M129 115 Q157 113 161 91 Q147 74 160 59 Q171 64 173 78 Q182 69 195 76 Q194 94 175 96 Q176 127 145 139 Z',
      '#364158',
      4,
    ],
    [
      '#94e3e5',
      'M21 129 C12 69 71 38 119 61 Q143 71 151 107 Q160 130 175 124 C163 166 91 181 47 158 Q26 149 21 129 Z',
      '#364158',
      4,
    ],
    ['#fff8ed', 'M23 131 Q52 117 85 131 Q134 149 166 137 Q138 169 82 165 Q34 161 23 131 Z'],
    ['#ddfafa', 'M34 91 Q50 60 80 62 Q54 67 39 95 Z'],
    ['#ffffff', [53, 75, 5, 4]],
    ['#6acbd3', 'M109 127 Q142 124 134 145 Q114 147 109 127 Z', '#364158', 3],
    ['#ff9aab', [39, 119, 11, 6]],
    ['#ff9aab', [108, 119, 11, 6]],
    ['#364158', [52, 105, 7, 10], 'none', 1, 'eyes'],
    ['#364158', [94, 105, 7, 10], 'none', 1, 'eyes'],
    ['#ffffff', [50, 102, 3, 3], 'none', 1, 'eyes'],
    ['#ffffff', [92, 102, 3, 3], 'none', 1, 'eyes'],
    ['none', 'M65 116 Q73 125 81 116', '#354356', 3],
    ['#8bd6ff', 'M83 48 Q71 38 66 44 C48 37 68 20 78 36 Z', '#364158', 3],
    ['#8bd6ff', 'M88 48 Q90 19 106 25 C121 33 107 40 101 36 Z', '#364158', 3],
    ['#8bd6ff', [117, 45, 4, 4], '#364158', 2],
  ],
};
const alt = {
  name: '芋圆',
  layers: drawing.layers.map(([color, ...shape]) => [
    { '#94e3e5': '#cab1ff', '#5ec0cc': '#916ac3', '#6acbd3': '#ac91ee' }[color] || color,
    ...shape,
  ]),
};
const fence = '```';
const reply = (pet) =>
  [
    '给' + pet.name + '画了一个会眨眼、会喷水的小鲸鱼造型。',
    '',
    fence + 'yunzai',
    JSON.stringify(pet),
    fence,
  ].join('\n');
const calls = [];
const main = () => calls.filter((c) => c.stream && c.tools?.length);
const fixture = createServer(async (req, res) => {
  const json = (value) =>
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
  if (req.url === '/api/login') {
    res.setHeader('Set-Cookie', 'muzhi_session=local; Path=/; HttpOnly');
    return json({ ok: true });
  }
  if (req.url === '/api/me')
    return json({ user: { id: 'fixture', email: 'local@example.invalid', name: '工作间' } });
  if (req.url === '/models')
    return json({ models: [{ model, maxInputTokens: 64000, inputModalities: ['text', 'image'] }] });
  if (req.url !== '/chat/completions') return res.writeHead(404).end();
  let raw = '';
  for await (const part of req) raw += part;
  const payload = JSON.parse(raw);
  calls.push(payload);
  if (!payload.stream)
    return json({
      choices: [{ message: { role: 'assistant', content: '海盐创作' }, finish_reason: 'stop' }],
    });
  const answer = payload.tools?.length ? reply(raw.includes(textOnly) ? alt : drawing) : '海盐创作';
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (delta, finish_reason = null) =>
    res.write(
      'data: ' +
        JSON.stringify({
          model,
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta, finish_reason }],
          ...(finish_reason
            ? { usage: { prompt_tokens: 120, completion_tokens: 70, total_tokens: 190 } }
            : {}),
        }) +
        '\n\n',
    );
  send({ role: 'assistant', content: answer.slice(0, 51) });
  await sleep(150);
  send({ content: answer.slice(51) });
  send({}, 'stop');
  res.end('data: [DONE]\n\n');
});
const dir = await mkdtemp(join(tmpdir(), 'yunzai-creation-'));
const workspace = join(dir, 'example'),
  desktop = join(dir, 'desktop');
const output = process.env.YUNZAI_SCREENSHOTS;
let app,
  page,
  stage = '启动';
const rendererErrors = [];
const editorSelector = '[data-composer-input][contenteditable=true]';

async function capture(w, name) {
  if (!output || w.isClosed()) return;
  await mkdir(output, { recursive: true });
  await w.screenshot({ path: join(output, name + '.png'), animations: 'disabled' });
}
async function launch() {
  await mkdir(workspace);
  await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + fixture.address().port;
  const env = {
    ...process.env,
    HOME: dir,
    AUTH_URL: url,
    BLOG_URL: url,
    RELAY_URL: url,
    RELAY_MODEL: model,
    ZMZAI_SESSION_EPHEMERAL: '1',
    ZMZAI_GO_SERVER: url,
    ZMZAI_DESKTOP_HOME: desktop,
    ZMZAI_DSH_HOME: join(dir, 'dsh'),
    ZMZAI_WORKSPACE: workspace,
  };
  delete env.ZMZAI_CUSTOM_PROVIDERS;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    env,
    ...(process.env.PACKAGED_EXEC ? { executablePath: process.env.PACKAGED_EXEC } : { args: ['.'] }),
  });
  const watch = (w) => {
    w.setDefaultTimeout(15000);
    w.on('pageerror', (error) => rendererErrors.push(error.message.slice(0, 140)));
  };
  app.windows().forEach(watch);
  app.on('window', watch);
  page = await app.firstWindow();
  await page.locator('#email').fill('local@example.invalid');
  await page.locator('#password').fill('example-test-password');
  await page.locator('#submit').click();
  const next = page.getByRole('button', { name: '继续', exact: true }).first();
  const editor = page.locator(editorSelector).last();
  await next.or(editor).first().waitFor({ timeout: 40000 });
  if (!(await next.isVisible())) await next.waitFor({ timeout: 1700 }).catch(() => {});
  if (await next.isVisible()) await next.click();
  await editor.waitFor();
}
const findView = (view) => app.windows().find((w) => !w.isClosed() && w.url().endsWith('?view=' + view));
async function view(name) {
  for (let i = 0; i < 150; i++) {
    const w = findView(name);
    if (w) {
      await w.waitForFunction(() => !!window.yunzai);
      return w;
    }
    await sleep(80);
  }
  throw Error('窗口未就绪 ' + name);
}
async function imageFiles() {
  return (await readdir(join(desktop, 'yunzai'), { recursive: true })).filter((p) => p.endsWith('.img'));
}
async function unadopted(settings) {
  const state = await settings.evaluate(() => window.yunzai.get());
  assert.equal(state.adopted, false);
  assert.equal(state.creations.length, 0);
  assert.equal(findView('pet'), undefined, '用户尚未确认，不能出现桌宠');
  assert.deepEqual(await imageFiles(), [], '未经确认，不能保存伙伴图片');
}
async function pasteReference(editor) {
  await editor.click();
  const url = await editor.evaluate(async (el) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 120;
    const c = canvas.getContext('2d');
    c.scale(0.6, 0.6);
    c.fillStyle = '#94e3e5';
    c.fill(
      new Path2D(
        'M141 117Q165 112 162 94Q147 75 161 60Q174 65 176 78Q184 72 195 76Q194 94 175 96Q175 120 157 139Q98 191 42 154C-15 108 47 28 108 58Q143 73 141 117Z',
      ),
    );
    for (const x of [39, 108]) {
      c.fillStyle = '#ff9aab';
      c.beginPath();
      c.ellipse(x, 119, 11, 6, 0, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = '#364158';
    for (const x of [52, 94]) {
      c.beginPath();
      c.ellipse(x, 106, 6, 9, 0, 0, Math.PI * 2);
      c.fill();
    }
    c.strokeStyle = '#364158';
    c.lineWidth = 4;
    c.stroke(new Path2D('M65 116Q73 126 81 116'));
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const data = new DataTransfer();
    data.items.add(new File([blob], 'sea-salt.png', { type: blob.type }));
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    return canvas.toDataURL();
  });
  await page
    .getByRole('button', { name: /移除图片/ })
    .first()
    .waitFor();
  return url;
}
function verifyRequest(payload, input, image) {
  assert.equal(payload.model, model);
  const parts = payload.messages
    .filter((m) => m.role === 'user')
    .flatMap((m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content));
  const text = parts
    .filter((p) => p.type === 'text')
    .map((p) => p.text)
    .join('\n');
  const blocks = [...text.matchAll(/<skill_content name="yunzai">([\s\S]*?)<\/skill_content>/g)];
  assert.equal(blocks.length, 1, '真实主请求中应有且只有一份 yunzai Skill 正文');
  const body = blocks[0][1].match(/<skill_instructions>([\s\S]*?)<\/skill_instructions>/)?.[1];
  assert.ok(body?.includes('yunzai') && body.includes('layers'), 'Skill 正文须包含绘图约定');
  assert.ok(text.includes(input), '创作描述未送达');
  const pictures = parts.filter((p) => p.type === 'image_url');
  if (!image) {
    assert.equal(pictures.length, 0, '纯文本会话不能携带上一会话的素材');
    assert.ok(!text.includes(prompt), '纯文本会话串入了上次描述');
    return;
  }
  assert.equal(pictures.length, 1, '主请求应只含一张图片');
  assert.ok(pictures[0].image_url.url === image, '主请求应带上粘贴的 PNG 原图');
}
async function workflow() {
  await launch();
  stage = '未领养用户从工坊回填草稿';
  await page.locator('#zm-yunzai-invite button').last().click();
  const initial = await view('settings');
  await initial.locator('[data-mode=create]').click();
  await initial.locator('#yz-description').fill(prompt);
  await unadopted(initial);
  await capture(initial, '01-compose');
  await initial.locator('[data-compose-pet]').click();
  const editor = page.locator(editorSelector).last();
  await editor.filter({ hasText: prompt }).waitFor();
  await initial.locator('[data-compose-pet]:enabled').waitFor();
  assert.equal((await editor.innerText()).trim(), '/yunzai ' + prompt);
  // A second attempt must not overwrite the existing unsubmitted text.
  await initial.evaluate(async () => {
    const result = await window.yunzai.composePet('要求替换现有草稿').then(
      () => true,
      () => false,
    );
    if (result) throw Error('已有草稿时不应覆盖');
  });
  assert.equal((await editor.innerText()).trim(), '/yunzai ' + prompt);
  assert.equal(calls.length, 0, '回填草稿不得发送');
  stage = '主会话粘贴原创 PNG';
  const image = await pasteReference(editor);
  await capture(page, '02-pasted');
  assert.equal(calls.length, 0, '粘贴图片不得发送');
  console.log('PASS 工坊回填 /yunzai，粘贴 PNG，未自动发送');
  stage = '手动发送并验证 Skill 和图片';
  await page.getByRole('button', { name: '发送消息' }).first().click();
  for (let i = 0; i < 150 && !main().length; i++) await sleep(100);
  assert.equal(main().length, 1, '未找到唯一的 DSH 主请求');
  verifyRequest(main()[0], prompt, image);
  console.log('PASS DSH 加载 yunzai Skill，主请求携带完整指令、描述和原图');
  stage = '会话卡片预览';
  const card = page.locator('[data-yunzai-card]');
  const preview = card.locator('[data-yunzai-preview]');
  await preview.waitFor();
  assert.equal(await card.count(), 1);
  assert.deepEqual(await imageFiles(), []);
  for (const pose of ['工作', '等你', '庆祝', '日常']) {
    const button = card.getByRole('button', { name: pose, exact: true });
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
  }
  await card.getByRole('button', { name: '查看画稿' }).click();
  await card.getByRole('button', { name: '收起画稿' }).click();
  assert.deepEqual(
    await preview.evaluate((b) => [getComputedStyle(b).appearance, getComputedStyle(b).backgroundColor]),
    ['none', 'rgb(76, 86, 199)'],
  );
  await capture(page, '03-card');
  if (output) await card.screenshot({ path: join(output, '03-card-detail.png'), animations: 'disabled' });
  await preview.click();
  const settings = await view('settings');
  await settings.waitForFunction((name) => document.querySelector('#yz-name')?.value === name, drawing.name);
  await settings.locator('[data-mode=import][aria-pressed=true]').waitFor();
  await settings.locator('[data-save]:enabled').waitFor();
  await unadopted(settings);
  await settings.locator('.ys-drawing [data-pose=working]').click();
  assert.equal(await settings.locator('.ys-stage canvas').getAttribute('data-status'), 'working');
  await settings.locator('.ys-drawing [data-pose=idle]').click();
  await capture(settings, '04-preview');
  console.log('PASS 会话卡片带入导入页，确认前没有写入作品、图片或领养状态');
  stage = '确认领养';
  await settings.locator('[data-save]').click();
  const pet = await view('pet');
  await pet.waitForFunction(() => {
    const c = document.querySelector('#actor canvas');
    if (!c) return false;
    const rgba = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < rgba.length; i += 4)
      if (rgba[i] === 148 && rgba[i + 1] === 227 && rgba[i + 2] === 229 && rgba[i + 3] === 255) return true;
    return false;
  });
  const saved = await pet.evaluate(() => window.yunzai.get());
  assert.ok(saved.adopted && saved.enabled);
  assert.equal(saved.companion.name, drawing.name);
  const id = saved.companion.design.sprite;
  assert.match(id, /^[a-f0-9]{64}$/);
  const files = await imageFiles();
  assert.equal(files.length, 1);
  assert.ok(files[0].endsWith(id + '.img'));
  const bytes = await readFile(join(desktop, 'yunzai', files[0]));
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1536, 1872]);
  assert.equal(main().length, 1, '预览和领养不得再次调用主模型');
  assert.deepEqual(rendererErrors, []);
  await capture(pet, '05-adopted');
  console.log('PASS 确认后只保存一张伙伴图，桌面像素及姓名匹配，无重复创作请求');
  stage = '新会话纯文字创作';
  await page.bringToFront();
  await page.getByRole('button', { name: '新建会话', exact: true }).first().click();
  await card.waitFor({ state: 'detached' });
  await editor.click();
  await page.keyboard.insertText('/yunzai ' + textOnly);
  await editor.filter({ hasText: textOnly }).waitFor();
  await page.getByRole('button', { name: '发送消息' }).first().click();
  await card.filter({ hasText: alt.name }).locator('[data-yunzai-preview]').waitFor();
  assert.equal(main().length, 2);
  verifyRequest(main()[1], textOnly);
  assert.deepEqual((await pet.evaluate(() => window.yunzai.get())).companion, saved.companion);
  assert.deepEqual(await imageFiles(), files);
  assert.equal((await settings.evaluate(() => window.yunzai.get())).creations.length, 1);
  assert.deepEqual(rendererErrors, []);
  await capture(page, '06-text-only');
  console.log('PASS 纯文字 /yunzai 在新会话单独生效，无旧图或描述，未改动或新增伙伴');
}
try {
  await workflow();
} catch (error) {
  console.error(stage, { calls: calls.length, main: main().length, rendererErrors });
  if (page) await capture(page, 'failure').catch(() => {});
  const settings = app && findView('settings');
  if (settings) await capture(settings, 'failure-settings').catch(() => {});
  throw error;
} finally {
  await app?.close().catch(() => {});
  fixture.closeAllConnections();
  fixture.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
}
