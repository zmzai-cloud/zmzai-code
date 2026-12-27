import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildCli, MODULES } from './build-cli.cjs';

test('buildCli：打包独立 npm 包（tarball 文件集、package.json、闭包依赖声明）', async t => {
  const outDir = await realpath(await mkdtemp(join(tmpdir(), 'zmzai-cli-out-')));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  const { tarball } = buildCli({ version: '0.0.0-test', outDir });
  const list = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' }).split('\n').filter(Boolean);
  // 逐个断言：CLI 闭包模块 + bin 入口 + 登录页 logo（blog-web 顶层 readFileSync）。
  for (const file of MODULES) assert.ok(list.includes(`package/${file}`), `缺 ${file}`);
  assert.ok(list.includes('package/bin/zmzai.mjs'));
  assert.ok(list.includes('package/assets/zmzai-logo.png'), '登录页需要 logo');
  assert.ok(list.includes('package/keychain-helper.swift'), '钥匙串助手源码位于 keychain-store.mjs 同级');
  assert.ok(list.includes('package/receipt.mjs'));
  assert.ok(list.includes('package/file-scope.mjs'));
  execFileSync('tar', ['-xzf', tarball, '-C', outDir]);
  const dir = join(outDir, 'package');
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  const desktopReceipt = new URL(import.meta.resolve('@zmzai/go-bridge/lib/receipt.mjs'));
  assert.deepEqual(await readFile(join(dir, 'receipt.mjs')), await readFile(desktopReceipt));
  assert.equal(pkg.name, '@zmzai/cli');
  assert.deepEqual(pkg.bin, { zmzai: 'bin/zmzai.mjs' });
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.imports['#zmzai/receipt'], './receipt.mjs');
  assert.equal(pkg.dependencies['@zmzai/go-bridge'], undefined);
  // headless 引擎与运行时依赖必须随包声明（npm 安装时自动解析闭包）。
  for (const name of ['@deepseek-ai/dsh', '@deepseek-ai/dsh-atomic-write', 'yaml', 'zod']) {
    assert.ok(pkg.dependencies[name], `缺依赖 ${name}`);
  }
  assert.deepEqual(pkg.engines, { node: '^24.22.3 || >=26.13.1' });
  // tarball 不包含 node_modules（交给 npm）也不含桌面专用文件。
  assert.ok(!list.some(p => p.startsWith('package/node_modules/')));
  assert.ok(!list.some(p => /desktop\.mjs|electron\//.test(p)), '不应携带桌面端文件');

  // The extracted package sees only its declared dependencies, via the existing
  // local installation. No registry, real login, or user sessions are needed.
  for (const name of Object.keys(pkg.dependencies)) {
    const installed = join(dir, 'node_modules', name);
    await mkdir(dirname(installed), { recursive: true });
    await symlink(join(import.meta.dirname, '..', 'node_modules', name), installed, 'junction');
  }
  const cwd = join(outDir, 'project');
  await mkdir(cwd);
  const home = join(outDir, 'home');
  const run = (...args) => execFileSync(process.execPath, [join(dir, pkg.bin.zmzai), ...args], {
    cwd, encoding: 'utf8', timeout: 10000, env: { ZMZAI_DSH_HOME: home },
  }).trim();
  assert.equal(run('--version'), pkg.version);
  const id = 'session-local';
  const session = join(home, 'sessions', '--project--', id);
  await mkdir(session, { recursive: true });
  const call = { turn: 1, step: 1, callId: 'test', name: 'bash', arguments: JSON.stringify({ command: 'npm test', description: '运行单测' }) };
  const message = { source: { callId: 'test' }, content: [{ type: 'text', text: 'FAILED\n[exit code: 1]' }] };
  const events = [
    { type: 'session', version: 4, id, cwd },
    { type: 'turn/start', seq: 1, time: 100, data: { turn: 1 } },
    { type: 'tool/call', seq: 2, time: 110, data: call },
    { type: 'tool/result', seq: 3, time: 120, data: { turn: 1, step: 1, message } },
    { type: 'turn/end', seq: 4, time: 130, data: { turn: 1, reason: { kind: 'completed' } } },
  ];
  await writeFile(join(session, 'session.v4.jsonl'), events.map(event => JSON.stringify(event)).join('\n') + '\n');
  const receipt = JSON.parse(run('receipt', '--latest', '--json'));
  assert.equal(receipt.sessionId, id);
  assert.equal(receipt.status, 'failed');
  assert.match(receipt.draft, /npm test/);
  assert.equal(run('receipt', id, '--draft'), receipt.draft);
});
