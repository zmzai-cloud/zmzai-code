const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const mac = require('./mac-install.cjs');

const onlyMac = { skip: process.platform !== 'darwin' };

test('cliShimCommands：install 生成事务后写 shim 的命令，路径替换与执行正确', onlyMac, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zmzai-shim-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fakeApp = join(dir, 'Fake.app');
  const appBin = join(fakeApp, 'Contents/Resources/app/bin/zmzai.mjs');
  const appRunner = join(fakeApp, 'Contents/MacOS/ZMZAI Code');
  await mkdir(join(appBin, '..'), { recursive: true });
  await mkdir(join(appRunner, '..'), { recursive: true });
  await writeFile(appBin, 'console.log("from-app")\n');
  await writeFile(appRunner, '#!/bin/sh\nexec /usr/bin/true "$@"\n', { mode: 0o755 });

  const commands = mac.cliShimCommands(fakeApp, 'install');
  assert.equal(commands.length, 1);
  assert.match(commands[0], /usr\/local\/bin\/zmzai/, '优先 /usr/local/bin');
  assert.match(commands[0], /Contents\/MacOS\/ZMZAI Code/, '走 Electron 运行时');
  assert.doesNotMatch(commands[0], /\/usr\/bin\/node/, '不依赖系统 node');
  // 生成脚本的 shell 语法有效。
  execFileSync('/bin/sh', ['-n', '-c', commands.join('\n')]);

  // /usr/local/bin 不可写是常态：替换目标到临时目录验证完整执行。
  const script = commands.join('\n').replaceAll('/usr/local/bin/zmzai', join(dir, 'bin-root/zmzai'));
  execFileSync('/bin/sh', ['-c', script], { stdio: 'inherit' });
  const shim = await readFile(join(dir, 'bin-root/zmzai'), 'utf8');
  assert.match(shim, /^#!\/bin\/sh$/m);
  assert.match(shim, /ELECTRON_RUN_AS_NODE=1 exec/);
  assert.ok(shim.includes(fakeApp), 'shim 指向实际 App 路径');
  const info = execFileSync('/usr/bin/stat', ['-f', '%Sp', join(dir, 'bin-root/zmzai')], { encoding: 'utf8' }).trim();
  assert.match(info, /^-rwxr-xr-x$/, 'shim 可执行权限');
});

test('cliShimCommands：rollback 删除两个位置的 shim', onlyMac, () => {
  const commands = mac.cliShimCommands('/Applications/ZMZAI Code.app', 'rollback');
  assert.equal(commands.length, 2);
  assert.match(commands[0], /rm -f '\/usr\/local\/bin\/zmzai'/);
  assert.match(commands[1], /rm -f \$HOME\/\.zmzai\/bin\/zmzai/);
});

test('macInstallScript：install/update 脚本尾部包含 shim 写入，脚本整体 sh -n 通过', onlyMac, () => {
  for (const mode of ['install', 'update']) {
    const script = mac.macInstallScript({
      root: '/Applications/ZMZAI Code.app', profile: '/tmp/zmzai-profile', mode,
      source: '/tmp/zmzai-source.zip', version: '1.2.3', sha512: 'QUJDRA==',
    });
    execFileSync('/bin/sh', ['-n', '-c', script]);
    assert.ok(script.includes('/usr/local/bin/zmzai'), `${mode} 脚本应包含 shim 写入`);
    // shim 写入是事务成功后的最后一步（在 mv 落位之后）。
    const mvIndex = script.lastIndexOf('mv "$candidate" "$root"');
    const shimIndex = script.indexOf('/usr/local/bin/zmzai');
    assert.ok(mvIndex < shimIndex, `${mode} 模式 shim 写入应在应用落位后`);
  }
});
