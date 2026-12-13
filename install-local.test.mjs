import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, writeFile, rm, readFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { installLocal } from './install-local.mjs';
import fixture from './scripts/signed-fixture.cjs';
import mac from './electron/mac-install.cjs';

const onlyMac = { skip: process.platform !== 'darwin' };
async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), "zmzai-local-'"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = join(root, 'Applications', mac.APP);
  const profile = join(root, 'profile');
  const backup = mac.backupPath(profile);
  await mkdir(dirname(target));
  const install = async (version, mode = 'update', alter) => {
    const source = join(root, version, mac.APP);
    await fixture.signedBundle(source, version);
    if (alter) await alter(source);
    return installLocal({ source, target, profile, mode, version });
  };
  const current = () => execFileSync('/usr/bin/plutil',
    ['-extract', 'CFBundleShortVersionString', 'raw', join(target, 'Contents/Info.plist')], {encoding:'utf8'}).trim();
  return { root, install, target, backup, current };
}

test('全新安装后连续更新两次，只保留一个上版 ZIP 和一个应用入口', onlyMac, async t => {
  const { root, install, target, backup, current } = await setup(t);
  assert.equal((await install('1.0.1', 'install')).backup, null);
  await assert.rejects(readFile(backup), {code:'ENOENT'});
  await install('1.0.2');
  await install('1.0.3');
  assert.equal(current(), '1.0.3');
  assert.deepEqual(await readdir(dirname(target)), [mac.APP]);
  assert.deepEqual(await readdir(dirname(backup)), ['previous.zip']);
  const folder = join(root, 'extracted');
  execFileSync('/usr/bin/ditto', ['-x', '-k', backup, folder]);
  assert.equal(execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw',
    join(folder, mac.APP, 'Contents/Info.plist')], { encoding: 'utf8' }).trim(), '1.0.2');
});

test('不覆盖已有安装，签名损坏后保留现有版本和历史备份', onlyMac, async t => {
  const { install, target, backup, current } = await setup(t);
  await install('1.0.1', 'install');
  await assert.rejects(install('1.0.2', 'install'));
  await mkdir(dirname(backup), { recursive:true });
  await writeFile(backup, 'previous');
  await assert.rejects(install('1.0.3', 'update', source =>
    appendFile(join(source, 'Contents/MacOS/ZMZAI Code'), 'tampered')));
  assert.equal(current(), '1.0.1');
  assert.equal(await readFile(backup, 'utf8'), 'previous');
  assert.deepEqual(await readdir(dirname(target)), [mac.APP]);
});
