import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildCli, MODULES } from '../scripts/build-cli.cjs';

test('buildCli：打包独立 npm 包（tarball 文件集、package.json、闭包依赖声明）', async t => {
  const outDir = await mkdtemp(join(tmpdir(), 'zmzai-cli-out-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  const { tarball } = buildCli({ version: '0.0.0-test', outDir });
  const list = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' }).split('\n').filter(Boolean);
  // 逐个断言：CLI 闭包模块 + bin 入口 + 登录页 logo（blog-web 顶层 readFileSync）。
  for (const file of MODULES) assert.ok(list.includes(`package/${file}`), `缺 ${file}`);
  assert.ok(list.includes('package/bin/zmzai.mjs'));
  assert.ok(list.includes('package/assets/zmzai-logo.png'), '登录页需要 logo');
  assert.ok(list.includes('package/assets/keychain-helper.swift'), '钥匙串助手源码随包');
  const pkg = JSON.parse(await readFile(tarball.replace(/[^/]+$/, '') + 'tmp.mjs', 'utf8').catch(() => null) ?? execFileSync('tar', ['-xzOf', tarball, 'package/package.json'], { encoding: 'utf8' }));
  assert.equal(pkg.name, '@zmzai/cli');
  assert.deepEqual(pkg.bin, { zmzai: 'bin/zmzai.mjs' });
  assert.equal(pkg.type, 'module');
  // headless 引擎与运行时依赖必须随包声明（npm 安装时自动解析闭包）。
  for (const name of ['@deepseek-ai/dsh', '@deepseek-ai/dsh-atomic-write', 'yaml']) {
    assert.ok(pkg.dependencies[name], `缺依赖 ${name}`);
  }
  assert.deepEqual(pkg.engines, { node: '^24.22.3 || >=26.13.1' });
  // tarball 不包含 node_modules（交给 npm）也不含桌面专用文件。
  assert.ok(!list.some(p => p.startsWith('package/node_modules/')));
  assert.ok(!list.some(p => /desktop\.mjs|electron\//.test(p)), '不应携带桌面端文件');
});
