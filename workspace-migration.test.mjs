import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { prepareWorkspaceMigration, restoreWorkspaceMigration, verifyWorkspaceMigration } from './workspace-migration.mjs';

const workspace = 'storages/workspace.json';
const schedule = 'storages/schedule.json';
const session = 'sessions/--样例项目--/session-1/session.v4.jsonl.zstd';
const image = 'attachments/v1/ab/image.png';
const old = Buffer.from(' { "unit": {"name":"workspace","version":2}, "global":{"workspaceIds":["w"]},\r\n'
  + ' "tables":{"workspaces":{"w":{"path":"/example","sessionIds":["session-1"]}}}}\r\n');
const unit = (name, version) => JSON.stringify({ unit: { name, version }, tables: {} });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'zmzai-migration-test-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = join(base, 'old');
  const backups = join(home, 'migration-backups');
  const put = async (path, bytes) => {
    const target = join(home, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  };
  return { base, home, backups, put, prepare: () => prepareWorkspaceMigration(home) };
}

test('全新目录、空历史和 0.4 工作区直接跳过，不生成备份或遍历旧日志', async t => {
  const { home, backups, put, prepare } = await fixture(t);
  assert.equal(await prepare(), null);
  await mkdir(join(home, 'sessions'), { recursive: true });
  assert.equal(await prepare(), null);
  await put(workspace, unit('workspace', 3));
  await put(schedule, unit('schedule', 2));
  assert.equal(await prepare(), null);
  await assert.rejects(lstat(backups), { code: 'ENOENT' });
});

test('原字节保存工作区、自动化、会话和本地附件，核验后只恢复到独立新目录', async t => {
  const { base, home, put, prepare } = await fixture(t);
  const originals = new Map([
    [workspace, old], [schedule, Buffer.from(unit('schedule', 2))],
    [session, Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0, 0xff])], [image, Buffer.from([0x89, 0x50, 0, 1])],
  ]);
  for (const [name, bytes] of originals) await put(name, bytes);
  await put('credentials.json', 'private');
  await put('storages/session_projcache/sessions/session-1.json', 'cache');
  await put(dirname(session) + '/session.lock', 'temporary');
  const root = await prepare();
  const { files } = await verifyWorkspaceMigration(root);
  assert.deepEqual(files.map(f => f.path), [...originals.keys()].sort());
  for (const { path, bytes, sha256 } of files) {
    const expected = originals.get(path);
    assert.equal(bytes, expected.length);
    assert.equal(sha256, digest(expected));
    assert.deepEqual(await readFile(join(home, path)), expected);
    assert.deepEqual(await readFile(join(root, path)), expected);
    assert.equal((await lstat(join(root, path))).nlink, 1);
  }
  if (process.platform !== 'win32') {
    for (const name of ['', 'sessions', 'storages', 'attachments/v1', workspace, session, image, 'manifest.json']) {
      assert.equal((await lstat(join(root, name))).mode & 0o077, 0);
    }
  }
  await put(workspace, unit('workspace', 3));
  await put(session, '0.4 新一轮消息');
  assert.equal(await prepare(), null);
  const restored = join(base, 'restored');
  assert.equal(await restoreWorkspaceMigration(root, restored), restored);
  for (const [path, bytes] of originals) assert.deepEqual(await readFile(join(restored, path)), bytes);
  await assert.rejects(restoreWorkspaceMigration(root, home), { code: 'EEXIST' });
  await assert.rejects(restoreWorkspaceMigration(root, restored), { code: 'EEXIST' });
  assert.equal(await readFile(join(home, session), 'utf8'), '0.4 新一轮消息');
});

test('不允许通过快照内的路径或目录别名污染备份', async t => {
  const { base, put, prepare } = await fixture(t);
  await put(workspace, old);
  await put(session, 'keep');
  const root = await prepare();
  await assert.rejects(restoreWorkspaceMigration(root, join(root, 'sessions', 'copy')), /快照内/);
  if (process.platform !== 'win32') {
    const alias = join(base, 'alias');
    await symlink(root, alias);
    await assert.rejects(restoreWorkspaceMigration(root, join(alias, 'copy')), /快照内/);
  }
  await verifyWorkspaceMigration(root);
});

test('进程并发和重试复用完整快照，忽略中断残留，旧版数据更新后另存', async t => {
  const { base, home, backups, put, prepare } = await fixture(t);
  await put(workspace, old);
  await put(session, 'first');
  await mkdir(join(backups, '.pending-interrupted'), { recursive: true, mode: 0o700 });
  const script = 'import {prepareWorkspaceMigration as prepare} from '
    + JSON.stringify(new URL('./workspace-migration.mjs', import.meta.url).href) + '; console.log(await prepare(process.argv[1]));';
  const run = async () => (await promisify(execFile)(process.execPath,
    ['--input-type=module', '-e', script, home], { cwd: base, env: { ...process.env, HOME: home } })).stdout.trim();
  const [one, two, three] = await Promise.all([run(), run(), prepare()]);
  assert.equal(one, two);
  assert.equal(two, three);
  assert.equal(await prepare(), one);
  assert.equal((await readdir(backups)).filter(name => name.startsWith('dsh-0.3-')).length, 1);
  await put(session, 'second');
  const changed = await prepare();
  assert.notEqual(changed, one);
  assert.equal(await readFile(join(one, session), 'utf8'), 'first');
  assert.equal(await readFile(join(changed, session), 'utf8'), 'second');
});

test('仅有旧版自动化记录时仍做保护，空会话目录无需伪造记录', async t => {
  const { home, put, prepare } = await fixture(t);
  await put(schedule, unit('schedule', 1));
  await mkdir(join(home, 'sessions'));
  assert.deepEqual((await verifyWorkspaceMigration(await prepare())).files.map(f => f.path), [schedule]);
});

test('备份失败或旧文件格式无效时阻断，原文件保持不变', async t => {
  const { home, backups, put, prepare } = await fixture(t);
  await put(workspace, '{');
  await assert.rejects(prepare(), /JSON/);
  await put(workspace, unit('unknown', 2));
  await assert.rejects(prepare(), /存储版本/);
  await put(workspace, old);
  await writeFile(backups, 'occupied');
  await assert.rejects(prepare());
  assert.deepEqual(await readFile(join(home, workspace)), old);
  assert.equal(await readFile(backups, 'utf8'), 'occupied');
});

test('同尺寸损坏也不复用、不覆盖、不恢复', async t => {
  const { base, put, prepare } = await fixture(t);
  await put(workspace, old);
  await put(session, '1234');
  const root = await prepare();
  await writeFile(join(root, session), '9876');
  await assert.rejects(verifyWorkspaceMigration(root), /校验失败/);
  await assert.rejects(prepare(), /校验失败/);
  const target = join(base, 'target');
  await assert.rejects(restoreWorkspaceMigration(root, target), /校验失败/);
  await assert.rejects(lstat(target), { code: 'ENOENT' });
  assert.equal(await readFile(join(root, session), 'utf8'), '9876');
});

test('清单篡改不能引导恢复写出目标目录', async t => {
  const { base, put, prepare } = await fixture(t);
  await put(workspace, old);
  const root = await prepare();
  const manifest = await verifyWorkspaceMigration(root);
  manifest.files[0].path = '../outside';
  await writeFile(join(root, 'manifest.json'), JSON.stringify(manifest));
  await assert.rejects(restoreWorkspaceMigration(root, join(base, 'target')), /校验失败/);
  await assert.rejects(lstat(join(base, 'outside')), { code: 'ENOENT' });
});

test('不跟随会话树里的符号链接，不复制硬链接，不接受权限过宽的备份目录', { skip: process.platform === 'win32' }, async t => {
  const { home, backups, put, prepare } = await fixture(t);
  await put(workspace, old);
  await put(session, 'history');
  const alias = join(home, 'sessions', 'alias');
  await symlink(dirname(join(home, session)), alias);
  await assert.rejects(prepare(), /链接/);
  await rm(alias);
  await link(join(home, session), alias);
  await assert.rejects(prepare(), /链接/);
  await rm(alias);
  await chmod(backups, 0o755);
  await assert.rejects(prepare(), /权限/);
  assert.deepEqual(await readdir(backups), []);
});
