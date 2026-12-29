// Offline replay never authenticates. Paid sampling is a separate, explicit CLI.
import assert from 'node:assert/strict';
import { open, readFile } from 'node:fs/promises';

export async function prompts() {
  const text = await readFile(new URL('../docs/evaluation-1.3.0-rc.1.md', import.meta.url), 'utf8');
  const rows = text.split('\n').filter(line => /^\| \d\d \|/.test(line)).map(line => line.split('|').map(s => s.trim()));
  assert.equal(rows.length, 20);
  return rows.map(([, n, question], i) => {
    assert.equal(n, String(i + 1).padStart(2, '0'));
    assert.ok(question);
    return ['A' + n, question];
  });
}

export function collect(records, cases) {
  const started = new Set(), results = new Map();
  const expected = new Set(cases.map(([id]) => id));
  for (const row of records) {
    if (!expected.has(row.id)) continue; // B and C are separate controls.
    if (row.started) {
      assert(!started.has(row.id), '重复尝试 ' + row.id);
      started.add(row.id);
    } else {
      assert(started.has(row.id) && !results.has(row.id), '结果无对应请求或重复 ' + row.id);
      results.set(row.id, row);
    }
  }
  return cases.map(([id]) => results.get(id) || {id, status: started.has(id) ? 'incomplete' : 'absent'});
}

export async function review(page, file) {
  const rows = collect((await readFile(file, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)), await prompts());
  let decoded = 0, first = 0;
  for (const {id, answer = '', status, finish} of rows) {
    const codes = Array.from(answer.matchAll(/^\x60{3}mermaid[ \t]*\r?\n([\s\S]*?)^\x60{3}[ \t]*\r?$/gmi), m => m[1].trim());
    const leading = /^\x60{3}mermaid[ \t]*\r?\n/i.test(answer);
    const valid = await page.evaluate(async blocks => {
      for (const code of blocks) {
        for (const style of ['default', 'board']) {
          const result = await window.zmConversation.diagram(code, {style});
          if (!result.svg) return false;
          const image = new Image();
          image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(result.svg);
          try { await image.decode(); } catch { return false; }
          if (!image.naturalWidth || !image.naturalHeight) return false;
        }
      }
      return blocks.length > 0;
    }, codes);
    const ok = !status && finish === 'stop' && valid;
    if (ok) decoded++;
    if (ok && leading) first++;
    console.log(JSON.stringify({id, status: status ?? finish, diagrams: codes.length, decoded: ok, leading}));
  }
  console.log(JSON.stringify({total: rows.length, decoded, first, semanticReview: 'required'}));
  // Successful rendering alone cannot prove that a graph is appropriate or accurate.
  if (decoded < 18) process.exitCode = 2;
}

async function sample(destination) {
  const { createKeychainStore } = await import('../keychain-store.mjs');
  const { createBlogGateway } = await import('../blog-gateway.mjs');
  const { visualGuidance } = await import('../conversation-options.mjs');
  const cases = await prompts();
  const log = await open(destination, 'wx', 0o600);
  let gateway;
  async function record(row) {
    await log.appendFile(JSON.stringify(row) + '\n');
    await log.sync();
  }
  try {
    const blogUrl = 'https://auth.zmzai.cloud', model = 'deepseek-flash';
    const store = createKeychainStore({origin:blogUrl});
    gateway = await createBlogGateway({blogUrl, relayUrl:'https://relay.zmzai.cloud/api/v1',
      sessionStore:{get:store.get, delete:async () => {}}});
    const {ok, catalog} = await gateway.restore();
    if (!ok || !catalog.models.some(m => m.model === model)) throw Error('当前会话或目标模型不可用');
    for (const [id, question] of cases) {
      await record({id, started:true});
      const body = {model, stream:false, max_tokens:4096,
        messages:[{role:'system', content:visualGuidance}, {role:'user', content:question}]};
      const response = await fetch(gateway.url + '/relay/chat/completions', {
        method:'POST', body:JSON.stringify(body), redirect:'error', signal:AbortSignal.timeout(120000),
        headers:{authorization:'Bearer ' + gateway.capability, 'content-type':'application/json'},
      });
      if (!response.ok) {
        await record({id, status:response.status});
        console.log(id, response.status);
        if ([401, 402, 403, 429].includes(response.status)) throw Error('停止评测，请检查权限、余额或限流');
        continue;
      }
      const data = await response.json(), choice = data.choices?.[0];
      const row = {id, model:data.model, answer:choice?.message?.content ?? '', finish:choice?.finish_reason,
        input:data.usage?.prompt_tokens, output:data.usage?.completion_tokens};
      await record(row);
      console.log(id, row.finish, row.input, row.output);
    }
  } finally {
    await log.close();
    await gateway?.close();
  }
}

if (import.meta.main) {
  const [mode, file, ...rest] = process.argv.slice(2);
  if (mode !== '--live' || !file || rest.length) throw Error('仅在获准使用额度后运行 --live <新建本机文件>，最多 20 题');
  await sample(file);
}
