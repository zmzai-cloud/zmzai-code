import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { withFileLock } from '@deepseek-ai/dsh-atomic-write';

// 0.4 rewrites workspace and schedule domains. Its new environment/change
// event is required even though both Session generations are labelled v4.
const format = 'zmzai-dsh-0.3-before-0.4/v1';
const metadata = ['workspace', 'schedule'];
const readFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
const copyFlags = constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE;

async function inspect(path, directory, privateOnly = false) {
  const stat = await lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!stat) return;
  if (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) {
    throw Error('升级保护只允许普通目录和独立文件，请检查链接或特殊文件。');
  }
  if (privateOnly && process.platform !== 'win32' && ((stat.mode & 0o077) || stat.uid !== process.getuid())) {
    throw Error('备份目录或文件的访问权限不安全。');
  }
  return stat;
}

async function readJson(path) {
  const bytes = await readFile(path, { flag: readFlags });
  try { return JSON.parse(bytes.toString('utf8')); }
  catch { throw Error('升级保护无法读取元数据，请检查 JSON 文件。'); }
}

async function legacy(home) {
  if (!await inspect(home, true) || !await inspect(join(home, 'storages'), true)) return false;
  for (const name of metadata) {
    const path = join(home, 'storages', name + '.json');
    if (!await inspect(path, false)) continue;
    const { unit } = await readJson(path);
    if (unit?.name !== name || ![2, 3, ...(name === 'schedule' ? [1] : [])].includes(unit.version)) {
      throw Error('升级保护无法确认 ' + name + ' 的存储版本。');
    }
    // Workspace is authoritative. A 0.4 installation may keep older schedule
    // records indefinitely if no automation has been updated.
    return unit.version < 3;
  }
  return false;
}

// Enumerate only DSH-owned data. Never visit project paths recorded inside
// workspace.json, model credentials, profile links, search indexes or caches.
async function inventory(root, privateOnly = false) {
  const rows = [];
  async function visit(path, directory) {
    const file = join(root, path);
    const stat = await inspect(file, directory, privateOnly);
    if (!stat) return;
    if (!directory) {
      rows.push({ path, bytes: stat.size, mtime: stat.mtimeMs, ctime: stat.ctimeMs, ino: stat.ino });
      return;
    }
    for (const entry of await readdir(file, { withFileTypes: true })) {
      if (entry.name === 'session.lock' && path.startsWith('sessions')) continue;
      await visit(path + '/' + entry.name, entry.isDirectory());
    }
  }
  if (await inspect(join(root, 'storages'), true, privateOnly)) {
    for (const name of metadata) await visit('storages/' + name + '.json', false);
  }
  await visit('sessions', true);
  if (await inspect(join(root, 'attachments'), true, privateOnly)) await visit('attachments/v1', true);
  return rows.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { flags: readFlags })) hash.update(chunk);
  return hash.digest('hex');
}

async function copyVerified(from, to, rows) {
  const files = [];
  for (const { path, bytes, sha256: expected } of rows) {
    const src = join(from, path), dest = join(to, path);
    await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
    await inspect(src, false);
    await copyFile(src, dest, copyFlags);
    await chmod(dest, 0o600);
    const digest = await sha256(dest);
    if (digest !== (expected ?? await sha256(src))) throw Error('升级保护复制校验失败。');
    files.push({ path, bytes, sha256: digest });
  }
  return files;
}

/** Read-only check. Match paths from a new directory walk before using any manifest entry. */
export async function verifyWorkspaceMigration(snapshotDir) {
  const root = resolve(snapshotDir);
  const path = join(root, 'manifest.json');
  if (!await inspect(root, true, true) || !await inspect(path, false, true)) throw Error('升级保护快照不完整。');
  const manifest = await readJson(path);
  const rows = await inventory(root, true);
  if (manifest?.format !== format || !Array.isArray(manifest.files) || manifest.files.length !== rows.length
      || !await legacy(root)) throw Error('升级保护快照清单不匹配。');
  for (const [i, { path, bytes }] of rows.entries()) {
    const file = manifest.files[i];
    if (file?.path !== path || file.bytes !== bytes || file.sha256 !== await sha256(join(root, path))) {
      throw Error('升级保护快照校验失败。');
    }
  }
  return manifest;
}

/** Complete the private snapshot before the first 0.4 process starts. */
export async function prepareWorkspaceMigration(homeDir) {
  const home = resolve(homeDir);
  if (!await legacy(home)) return null;
  const backups = join(home, 'migration-backups');
  await mkdir(backups, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  await inspect(backups, true, true);
  const lock = join(backups, 'prepare');
  await inspect(lock + '.lock', false, true);
  return withFileLock(lock, async () => {
    if (!await legacy(home)) return null;
    const rows = await inventory(home);
    const revision = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    const target = join(backups, 'dsh-0.3-' + revision);
    if (await inspect(target, true, true)) {
      await verifyWorkspaceMigration(target);
      return target;
    }
    const stage = await mkdtemp(join(backups, '.pending-'));
    try {
      const files = await copyVerified(home, stage, rows);
      if (!isDeepStrictEqual(rows, await inventory(home)) || !await legacy(stage)) {
        throw Error('升级保护期间数据发生变化，请先退出其他工作台后重试。');
      }
      const handle = await open(join(stage, 'manifest.json'), 'wx', 0o600);
      try {
        await handle.writeFile(JSON.stringify({ format, createdAt: new Date().toISOString(), files }, null, 2) + '\n');
        await handle.sync();
      } finally { await handle.close(); }
      await rename(stage, target);
      return target;
    } catch (error) {
      await rm(stage, { recursive: true, force: true });
      throw error;
    }
  }, { waitMs: 120_000 });
}

/** Restore to a new, private directory. Never merge with or replace a running installation. */
export async function restoreWorkspaceMigration(snapshotDir, destination) {
  const source = resolve(snapshotDir), target = resolve(destination);
  const { files } = await verifyWorkspaceMigration(source);
  const parent = relative(await realpath(source), await realpath(dirname(target)));
  if (!isAbsolute(parent) && parent !== '..' && !parent.startsWith('..' + sep)) {
    throw Error('恢复目录不能建在快照内部，请选择独立的新目录。');
  }
  await mkdir(target, { mode: 0o700 });
  try {
    await copyVerified(source, target, files);
  } catch (error) {
    throw Error('恢复未完成，请勿使用不完整的目录 ' + target + '。' + error.message, { cause: error });
  }
  return target;
}
