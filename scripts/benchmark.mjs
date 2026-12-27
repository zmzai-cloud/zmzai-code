// Run from the repository root. The default check is offline.
//   node scripts/benchmark.mjs
//   node scripts/prepare-web.cjs
//   node scripts/benchmark.mjs --demo [desktop-policy|desktop-lifecycle|request-report]
//   node scripts/benchmark.mjs --live [task] [--starter] [--focused]  # Billed by Relay.
//   node scripts/benchmark.mjs --demo --compare  # Both presets, same starter. --live bills both.
// Live options: RELAY_MODEL=glm-5.3-flash ZMZAI_REASONING=minimal
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { glob, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { zstdDecompressSync } from 'node:zlib';
import { chromium } from 'playwright';
import { createBlogGateway } from '../blog-gateway.mjs';
import { createKeychainStore } from '../keychain-store.mjs';
import { resolveBlogUrl, startDsh, terminateChild } from '../muzhi-start.mjs';

// Each mutation must break an existing assertion on the same checkout.
const mutations = {
  'desktop-policy': ['origins.clear()', 'origins.clear'],
  'desktop-lifecycle': ['return () => pending ??=', 'return () => pending ='],
  'request-report': ['Number.isSafeInteger(n) && n >= 0', 'Number.isSafeInteger(n) && n > 0'],
};

function testSuite(cwd, testFile) {
  const result = spawnSync(process.execPath, [
    '--permission', '--allow-fs-read=' + cwd, '--test', '--test-isolation=none', '--test-reporter=tap', testFile,
  ], { cwd, timeout: 10000, encoding: 'utf8', env: { LANG: 'C' } });
  if (result.error) throw result.error;
  const pass = Number(result.stdout.match(/^# pass (\d+)$/m)?.[1]);
  const fail = Number(result.stdout.match(/^# fail (\d+)$/m)?.[1]);
  assert.ok(pass + fail > 0 && result.status === (fail ? 1 : 0), '独立测试未正常结束');
  const failures = Array.from(result.stdout.matchAll(/^not ok \d+ - (.*)$/gm), match => match[1]);
  return { pass, fail, failures };
}

// Supply deterministic tool calls through the regular gateway, DSH and browser.
async function startDemo(model, effort, { sourceFile, testFile, goodLine, brokenLine }) {
  const test = { name: 'bash', args: { command: 'node --test ' + testFile, description: '运行项目测试' } };
  const patch = ['*** Begin Patch', '*** Update File: ' + sourceFile, '@@', '-' + brokenLine, '+' + goodLine, '*** End Patch'];
  const steps = [test, { name: 'apply_patch', args: { input: patch.join('\n') } }, test];
  const server = createServer(async (request, response) => {
    if (request.url === '/models') {
      response.end(JSON.stringify({ models: [{ model, allowedReasoningEfforts: [effort] }] }));
      return;
    }
    if (request.url !== '/chat/completions') return response.writeHead(404).end();
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const { messages } = JSON.parse(raw);
    const index = messages.filter(message => message.role === 'tool').length;
    const step = steps[index];
    const delta = step ? { role: 'assistant', tool_calls: [{
      index: 0, id: 'call_' + index, type: 'function',
      function: { name: step.name, arguments: JSON.stringify(step.args) },
    }] } : { role: 'assistant', content: '已完成本地模拟，请核对测试结果。' };
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const [chunk, reason] of [[delta, null], [{}, step ? 'tool_calls' : 'stop']]) {
      const choices = [{ index: 0, delta: chunk, finish_reason: reason }];
      response.write('data: ' + JSON.stringify({ model, choices, object: 'chat.completion.chunk' }) + '\n\n');
    }
    response.end('data: [DONE]\n\n');
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return server;
}

// Only retain counts and command categories, never raw commands or output.
export async function readHistory(homeDir, workspace, testFile) {
  const runs = [];
  const steps = [];
  for await (const file of glob('sessions/*/*/session.v4.jsonl*', { cwd: homeDir })) {
    const bytes = await readFile(join(homeDir, file));
    const log = file.endsWith('.zstd') ? zstdDecompressSync(bytes) : bytes;
    const calls = new Map();
    for (const line of log.toString().trim().split('\n')) {
      const { type, data } = JSON.parse(line);
      if (type === 'assistant/message') {
        // DSH reports uncached input separately from cache reads and writes.
        const usage = data.usage;
        const input = usage && usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
        steps.push({
          step: data.step, inputTokens: input ?? null, outputTokens: usage?.outputTokens ?? null,
          cacheReadTokens: usage?.cacheReadTokens ?? null, tools: [],
        });
      }
      if (type === 'tool/call' && steps.at(-1)?.step === data.step) {
        const name = ['read', 'grep', 'glob', 'edit', 'write', 'apply_patch', 'bash', 'pwsh'].includes(data.name) ? data.name : 'other';
        steps.at(-1).tools.push(name);
      }
      if (type === 'tool/call' && ['bash', 'pwsh'].includes(data.name)) {
        let command;
        try { command = JSON.parse(data.arguments).command.trim(); } catch { continue; }
        if (!command.includes('--test')) continue;
        const direct = 'node --test ' + testFile;
        const shape = command === direct ? 'direct' : command === direct + ' 2>&1' ? 'redirect'
          : command.includes('||') ? 'fallback' : command.includes('|') ? 'pipeline' : 'other';
        calls.set(data.callId, shape);
      }
      if (type !== 'tool/result' || data.meta?.cwd !== workspace || !calls.has(data.message.source.callId)) continue;
      const output = data.message.content.map(part => part.text).join('\n');
      const counts = output.match(/^[#ℹ] pass (\d+)\r?\n[#ℹ] fail (\d+)/m);
      if (counts) runs.push({ shape: calls.get(data.message.source.callId), pass: Number(counts[1]), fail: Number(counts[2]) });
    }
  }
  return { runs, steps };
}

async function runWorkbench({ mode, base, workspace, fixture, starter, focused, onReceipt }) {
  const live = mode === 'live';
  const model = live ? process.env.RELAY_MODEL || 'glm-5.3-flash' : 'local-demo';
  const effort = live ? process.env.ZMZAI_REASONING || 'minimal' : 'minimal';
  const demo = live ? null : await startDemo(model, effort, fixture);
  const origin = live ? resolveBlogUrl() : 'http://127.0.0.1:' + demo.address().port;
  const get = live ? createKeychainStore({ origin }).get : async () => 'muzhi_session=demo';
  const requests = [];
  let gateway, child, browser;
  try {
    gateway = await createBlogGateway({
      blogUrl: origin, sessionStore: { get, delete: async () => {} },
      relayUrl: live ? 'https://relay.zmzai.cloud/api/v1' : origin, allowLoopbackHttp: !live,
      onActivity(count) {
        // One isolated session, with title generation disabled.
        if (count !== 0) return;
        // On a stream closed by the client, the next close listener finishes the trace.
        queueMicrotask(() => {
          const trace = gateway.diagnostics();
          if (trace) requests.push({
            model: trace.model, bodyBytes: trace.bodyBytes, headersMs: trace.headersMs,
            firstEventMs: trace.firstEventMs, totalMs: trace.totalMs, status: trace.status,
          });
        });
      },
    });
    const { ok, catalog } = await gateway.restore();
    assert.ok(ok, '请先登录 ZMZAI Code');
    const selected = catalog.models.find(entry => entry.model === model);
    assert.ok(selected, `Relay 未提供模型 ${model}`);
    assert.ok(selected.allowedReasoningEfforts?.includes(effort), `${model} 未提供推理档 ${effort}`);
    const homeDir = join(base, 'home');
    const app = await startDsh({ models: [selected] }, gateway, {
      homeDir, workspace, tempDir: base, modelId: model, reasoningEffort: effort,
      goBridgeDir: join(base, 'disabled'), onChild: process => { child = process; },
      // Nested sandbox-exec fails on macOS. Let DSH confine tools to the task workspace.
      extraPatch: [
        { id: 'session-title-llm', disabled: true },
        { id: 'sandbox-policy', config: { mode: 'workspace-write', workspaceRoot: workspace } },
        { id: 'approval', config: { policy: 'never' } },
      ],
    });
    browser = await chromium.launch({ channel: 'chrome' });
    const page = await browser.newPage();
    await page.goto(app.url).catch(() => { throw Error('无法打开临时工作台'); });
    await page.getByRole('button', { name: '继续', exact: true }).first().click();
    const preset = name => page.getByRole('button', { name: new RegExp(name) }).first();
    await preset('标准模式').waitFor({ timeout: 10000 });
    if (focused) {
      await preset('标准模式').click();
      await page.getByText('专注修复', { exact: true }).first().click({ timeout: 5000 });
      await preset('专注修复').waitFor({ timeout: 5000 });
    }
    const editor = page.locator('[data-composer-input][contenteditable=true]').last();
    const command = 'node --test ' + fixture.testFile;
    if (starter) {
      await page.locator('[data-zmzai-starters]').getByText('修复失败测试', { exact: true }).click();
      await editor.filter({ hasText: '请先复现一条失败测试' }).waitFor();
      await editor.press('ControlOrMeta+End');
      await page.keyboard.insertText(`测试命令为 ${command}，只改 ${fixture.sourceFile}。禁止联网或提交。`);
    } else {
      await editor.click();
      await page.keyboard.insertText(`先运行 ${command}，只改 ${fixture.sourceFile} 修复失败测试，再运行同一条命令验证。禁止改测试、联网或提交。`);
    }
    const start = performance.now();
    await editor.press('Enter');
    const receipt = page.locator('[data-zmzai-receipt]').last();
    try {
      await receipt.waitFor({ timeout: live ? 180000 : 30000 });
    } catch (error) {
      throw Error(`等待验收结果失败，请检查 prepare-web 构建和 Relay 诊断 ${JSON.stringify(requests)}`, { cause: error });
    }
    const elapsedMs = Math.round(performance.now() - start);
    const status = await receipt.getAttribute('data-zmzai-receipt');
    const summary = await receipt.locator('summary strong').innerText();
    const timing = JSON.parse(await receipt.getAttribute('data-timing'));
    await onReceipt?.(page, receipt, { homeDir, workspace });
    assert.ok(requests.length && requests.every(request => request.model === model), '实际请求与指定模型不一致');
    if (demo) {
      assert.equal(status, 'verified', '模拟任务的测试通过结果未被验收卡识别');
      assert.equal(timing?.toolCalls, 3, '验收卡缺少测试、修改或复跑记录');
      assert.equal(requests.length, 4, '模拟任务请求轮数异常');
      assert.ok(requests.every(request => Number.isInteger(request.firstEventMs) && Number.isInteger(request.totalMs)));
    }
    return { model, effort, starter, focused, elapsedMs, status, summary, timing, requests };
  } finally {
    // Chrome can disconnect without resolving close(). Still stop the
    // isolated host and run the independent suite before the next sample.
    if (browser) await Promise.race([browser.close(), delay(5000, null, { ref: false })]);
    await terminateChild(child);
    await gateway?.close();
    demo?.closeAllConnections();
    demo?.close();
  }
}

export async function runBenchmark({ mode = 'check', task, starter = false, focused = false, onReceipt }) {
  assert.ok(['check', 'demo', 'live'].includes(mode) && Object.hasOwn(mutations, task), '参数错误，见脚本开头');
  const [original, mutation] = mutations[task];
  const sourceFile = task + '.mjs', testFile = task + '.test.mjs';
  const source = await readFile(new URL('../' + sourceFile, import.meta.url), 'utf8');
  const tests = await readFile(new URL('../' + testFile, import.meta.url), 'utf8');
  assert.equal(source.split(original).length, 2, '源码已变更，请更新回归样本');
  const goodLine = source.split('\n').find(line => line.includes(original));
  const fixture = { sourceFile, testFile, goodLine, brokenLine: goodLine.replace(original, mutation) };
  const base = await realpath(await mkdtemp(join(tmpdir(), 'code-task-')));
  const workspace = join(base, 'project');
  try {
    await mkdir(workspace);
    await writeFile(join(workspace, sourceFile), source.replace(original, mutation));
    await writeFile(join(workspace, testFile), tests);
    const initial = testSuite(workspace, testFile);
    assert.ok(initial.fail > 0, '预置坏例没有触发失败');
    const metrics = mode === 'check' ? {} : await runWorkbench({ mode, base, workspace, fixture, starter, focused, onReceipt });
    if (mode !== 'check') {
      const { runs, steps } = await readHistory(join(base, 'home'), workspace, testFile);
      metrics.modelSteps = steps;
      metrics.testRuns = runs;
      metrics.reran = runs.length >= 2 && runs[0].fail > 0 && runs.at(-1).fail === 0
        && runs.at(-1).pass === initial.pass + initial.fail;
      if (mode === 'demo') assert.ok(metrics.reran, '模拟任务没有完整的失败及复跑记录');
    }
    assert.ok(await readFile(join(workspace, testFile), 'utf8') === tests, '测试文件已被修改');
    const solution = mode === 'check' ? source : await readFile(join(workspace, sourceFile), 'utf8');
    // Run outside the agent workspace after the backend has stopped. Reuse only the implementation.
    const clean = await mkdtemp(join(base, 'verify-'));
    await writeFile(join(clean, sourceFile), solution);
    await writeFile(join(clean, testFile), tests);
    const verified = testSuite(clean, testFile);
    return { mode, task, initial, ...metrics, verified, passed: verified.fail === 0 && verified.pass === initial.pass + initial.fail };
  } finally { await rm(base, { recursive: true, force: true }); }
}

if (import.meta.main) {
  const compare = process.argv.includes('--compare');
  const starter = compare || process.argv.includes('--starter');
  const focused = process.argv.includes('--focused');
  const [flag = '--check', task, ...extra] = process.argv.slice(2).filter(arg => !['--starter', '--compare', '--focused'].includes(arg));
  assert.ok(['--check', '--demo', '--live'].includes(flag) && extra.length === 0, '参数错误，见脚本开头');
  assert.ok(!(compare && focused) && (flag !== '--check' || !starter && !focused), '模式参数冲突');
  const tasks = task ? [task] : Object.keys(mutations);
  for (const [i, name] of tasks.entries()) {
    try {
      // Alternate the order, without running concurrent requests against the same account.
      const firstBytes = new Map();
      for (const focus of compare ? [i % 2 === 1, i % 2 === 0] : [focused]) {
        const result = await runBenchmark({ mode: flag.slice(2), task: name, starter, focused: focus });
        if (compare) firstBytes.set(focus, result.requests[0].bodyBytes);
        console.log(JSON.stringify(result));
        if (!result.passed || (compare && (!result.reran || result.status !== 'verified'))) process.exitCode = 1;
      }
      if (compare && flag === '--demo') {
        assert.ok(firstBytes.get(true) < firstBytes.get(false), '专注修复模式没有缩小模拟首个请求');
      }
    } catch (error) {
      console.error(JSON.stringify({ task: name, passed: false, error: error.message }));
      process.exitCode = 1;
      break;
    }
  }
}
