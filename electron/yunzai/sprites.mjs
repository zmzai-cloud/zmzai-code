// Store only explicitly confirmed image bytes. No renderer-provided path,
// album scan or remote resources. Each account owns its own image directory.
import fs from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { spriteInfo, maxSpriteBytes } from './ui/sprite.js';

const valid = (id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const check = (ok) => {
  if (!ok) throw Error('本机伙伴图片不可用，请重新导入');
};
const stat = (path) => fs.lstatSync(path, { throwIfNoEntry: false });

export function createSprites(dir, owner) {
  check(valid(owner));
  const root = join(dir, owner + '.sprites');
  function ready(create = false) {
    if (create) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const base = stat(dir);
    if (!base) return false;
    check(base.isDirectory());
    if (!stat(root) && create) fs.mkdirSync(root, { mode: 0o700 });
    const info = stat(root);
    if (!info) return false;
    check(info.isDirectory());
    return true;
  }
  const path = (id) => join(root, id + '.img');
  function read(id) {
    check(valid(id) && ready());
    const file = path(id),
      info = stat(file);
    check(info?.isFile() && info.nlink === 1 && info.size > 0 && info.size <= maxSpriteBytes);
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const current = fs.fstatSync(fd);
      check(
        current.dev === info.dev && current.ino === info.ino && current.size === info.size && current.isFile(),
      );
      const bytes = new Uint8Array(current.size);
      let offset = 0;
      while (offset < bytes.length) {
        const n = fs.readSync(fd, bytes, offset, bytes.length - offset, null);
        check(n > 0);
        offset += n;
      }
      check(digest(bytes) === id);
      spriteInfo(bytes, crc32);
      return bytes;
    } finally {
      fs.closeSync(fd);
    }
  }
  function has(id) {
    try {
      read(id);
      return true;
    } catch {
      return false;
    }
  }
  function save(bytes) {
    spriteInfo(bytes, crc32);
    const id = digest(bytes);
    check(ready(true));
    const file = path(id);
    if (stat(file)) {
      read(id);
      return id;
    }
    const tmp = join(root, randomUUID() + '.tmp');
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      try {
        fs.writeFileSync(fd, bytes);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, file);
    } catch (error) {
      fs.rmSync(tmp, { force: true });
      throw error;
    }
    return id;
  }
  function prune(ids) {
    check(Array.isArray(ids) && ids.every(valid));
    if (!ready()) return;
    const keep = new Set(ids);
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isFile() || !/^[a-f0-9]{64}\.img$/.test(entry.name)) continue;
      const id = entry.name.slice(0, 64);
      if (!keep.has(id)) fs.unlinkSync(path(id));
    }
  }
  return { read, has, save, prune };
}
