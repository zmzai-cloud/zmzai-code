// The Electron main process is the sole writer. Windows cannot request a path
// or sign snapshots themselves. The per-profile MAC protects against accidental
// damage and editing an export, not against an attacker owning the OS account.
import fs from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { types } from 'node:util';
import { libraryBackup, restoreLibrary } from './library.mjs';
import { restoreAssistant } from './assistant.mjs';

const invalid = '云崽档案损坏或与当前账号不符，已停止写入';
const wrongBackup = '请使用此账号在本机导出的对应备份，文件内容须保持完整';
function check(ok, message = invalid) {
  if (!ok) throw new Error(message);
}

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) freeze(item);
  }
  return value;
}

function stamp(file) {
  const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  if (!stat) return '';
  check(stat.isFile());
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}

// Keep the previous confirmed file in place through all fallible preparation.
// A same-directory rename is the commit point. No second copy of erased
// memories, no journal of task data, no write after a failed mutation.
function replace(file, bytes) {
  const dir = dirname(file);
  const temp = join(dir, '.' + basename(file) + '.' + randomUUID() + '.tmp');
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, bytes);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
  if (process.platform !== 'win32') {
    try {
      const parent = fs.openSync(dir, 'r');
      try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
    } catch { /* Some local volumes do not support fsync on directories. */ }
  }
}

function personalBackup(assistant) {
  const { id, memoryEpoch, memories, todos } = assistant;
  return { id, memoryEpoch,
    memories: memories.map(({ id, text, project, expires }) => ({ id, text, project, expires })),
    todos: todos.filter(t => !t.managed).map(({ id, title, project, due, muted, status, reply }) =>
      ({ id, title, project, due, muted, status, reply })) };
}

// Restoring the entire computer can fork the same profile. A revision number
// alone cannot show that the candidate contains all currently settled turns.
function covers(before, after) {
  if (after.xp < before.xp || after.earned < before.earned || after.fed < before.fed ||
      before.milestones.some(id => !after.milestones.includes(id)) ||
      before.gifts.some(id => !after.gifts.includes(id)) ||
      before.themes.some((id, i) => after.themes[i] !== id) ||
      Object.keys(before.levels).some(id => after.levels[id] < before.levels[id])) return false;
  for (const [day, rows] of Object.entries(before.days)) {
    const incoming = new Map((after.days[day] ?? []).map(row => [row.key, row]));
    for (const row of rows) {
      const match = incoming.get(row.key);
      if (!match || match.at !== row.at || match.active !== row.active || match.steps !== row.steps ||
          row.passed && !match.passed || row.delivered && !match.delivered) return false;
    }
  }
  return true;
}

function restoreLife(current, saved, older) {
  const before = current.growth, after = saved.growth;
  check(covers(before, after), '本地已有新的工作或收藏记录，未覆盖现有进度');
  if (older) {
    if (before.touch.days >= after.touch.days) after.touch = before.touch;
    if (before.sharing.days >= after.sharing.days) after.sharing = before.sharing;
    if (before.constellation) after.constellation = before.constellation;
  }
  after.cards = after.cards.filter(c =>
    !before.milestones.includes(c.id) || before.cards.some(kept => kept.id === c.id));
  current.growth = after;
  current.home = saved.home;
  restoreLibrary(current, saved);
}

export function openStore(dir, owner, create) {
  check(typeof owner === 'string' && /^[a-f0-9]{64}$/i.test(owner), '请先确认云崽所属账号');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  check(fs.lstatSync(dir).isDirectory());
  const file = join(dir, owner + '.json'), keyFile = join(dir, owner + '.key');
  // After a crash, ignore uncommitted data and discard just our own leftover
  // private temp files. Never follow links or scan another profile's contents.
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.startsWith('.' + owner + '.') &&
        /^(json|key)\.[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.tmp$/.test(entry.name.slice(owner.length + 2))) {
      fs.unlinkSync(join(dir, entry.name));
    }
  }
  if (!stamp(keyFile)) {
    check(!stamp(file));
    replace(keyFile, randomBytes(32));
  }
  const keyVersion = stamp(keyFile);
  const key = fs.readFileSync(keyFile);
  check(key.length === 32);
  const mac = body => createHmac('sha256', key).update(JSON.stringify(body)).digest();
  let state, serialized, fingerprint, profile, revision;

  function decode(path, section) {
    const message = section === 'profile' ? invalid : wrongBackup;
    let record;
    try { record = JSON.parse(fs.readFileSync(path, 'utf8')); }
    catch { throw new Error(message); }
    check(record && typeof record === 'object', message);
    const { signature, ...body } = record;
    check(typeof signature === 'string' && /^[0-9a-f]{64}$/.test(signature) &&
      timingSafeEqual(Buffer.from(signature, 'hex'), mac(body)) && body.version === 1 &&
      body.owner === owner && body.section === section && body.profile &&
      (!profile || body.profile === profile) && Number.isSafeInteger(body.revision), message);
    return body;
  }

  function save(path, section, data, number) {
    const body = { version: 1, profile, owner, section, revision: number, data };
    replace(path, JSON.stringify({ ...body, signature: mac(body).toString('hex') }));
  }

  function read() {
    const current = stamp(file);
    check(current && stamp(keyFile) === keyVersion);
    if (current !== fingerprint) {
      const body = decode(file, 'profile');
      check(revision === undefined || body.revision >= revision);
      profile = body.profile;
      revision = body.revision;
      state = freeze(body.data);
      serialized = JSON.stringify(state);
      fingerprint = current;
    }
    return state;
  }

  function update(fn) {
    check(!types.isAsyncFunction(fn), '存档修改必须同步完成');
    const draft = structuredClone(read());
    const original = fingerprint;
    const result = fn(draft);
    check(typeof result?.then !== 'function', '存档修改必须同步完成');
    check(stamp(file) === original && stamp(keyFile) === keyVersion, '云崽状态已经变化，请重试');
    const next = JSON.stringify(draft);
    if (next !== serialized) {
      const canonical = freeze(JSON.parse(next));
      save(file, 'profile', canonical, revision + 1);
      revision++;
      serialized = next;
      state = canonical;
      fingerprint = stamp(file);
    }
    return result;
  }

  function validate(section, path) {
    check(['life', 'work'].includes(section) && typeof path === 'string' && isAbsolute(path) &&
      !/^[a-f0-9]{64}\.(?:json|key)$/i.test(basename(path)), wrongBackup);
    stamp(path); // Reject directory and symbolic-link targets.
  }
  function backup(section, path) {
    validate(section, path);
    const s = read();
    const data = section === 'life' ? { growth: s.growth, home: s.home, ...libraryBackup(s) } : personalBackup(s.assistant);
    save(path, section, data, revision);
    return true;
  }
  function restore(section, path, ctx) {
    validate(section, path);
    return update(draft => {
      const saved = decode(path, section);
      if (section === 'life') restoreLife(draft, saved.data, saved.revision < revision);
      else draft.assistant = restoreAssistant(draft.assistant, saved.data, ctx);
      return true;
    });
  }

  if (!stamp(file)) {
    profile = randomUUID();
    save(file, 'profile', create(), 0);
  }
  read();
  return { read, update, backup, restore };
}
