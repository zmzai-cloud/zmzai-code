import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createZstdDecompress } from 'node:zlib';

const sessionName = /^session-[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const maxTurnEvents = 512;
const usage = '用法：zmzai receipt <会话 ID> 或 zmzai receipt --latest [目录]，可选 --json 或 --draft';

function parseQuery(args) {
  const flags = args.filter(value => value.startsWith('-'));
  const values = args.filter(value => !value.startsWith('-'));
  const latest = flags.includes('--latest');
  if (flags.some(flag => !['--latest', '--json', '--draft'].includes(flag))
      || flags.length !== new Set(flags).size || values.length > 1
      || (flags.includes('--json') && flags.includes('--draft'))
      || (!latest && !sessionName.test(values[0]))) return null;
  return {
    sessionId: latest ? null : values[0],
    cwd: latest ? resolve(values[0] || '.') : null,
    json: flags.includes('--json'),
    draft: flags.includes('--draft'),
  };
}

// Only visit real directories in the DSH home. Neither the session ID nor a
// path from a log header is ever interpolated into a filesystem operation.
async function* logs(homeDir, sessionId) {
  const root = join(await realpath(homeDir), 'sessions');
  if (!(await lstat(root)).isDirectory()) return;
  for (const project of await readdir(root, { withFileTypes: true })) {
    if (!project.isDirectory()) continue;
    const dir = join(root, project.name);
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !sessionName.test(entry.name) || (sessionId && entry.name !== sessionId)) continue;
      const session = join(dir, entry.name);
      const files = await readdir(session, { withFileTypes: true });
      const candidates = files.filter(file => file.isFile() && /^session\.v4\.jsonl(?:\.zstd)?$/.test(file.name));
      if (candidates.length !== 1) continue;
      const path = join(session, candidates[0].name);
      if (await realpath(path) === path) yield { path, id: entry.name };
    }
  }
}

// Read a bounded snapshot without DSH's live-session lease, index or migration
// code. A pending turn is never merged with the preceding completed one.
async function readTurn({ path, id }, workspaces) {
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || !stat.size) return;
    const source = file.createReadStream({ end: stat.size - 1, autoClose: false });
    const input = path.endsWith('.zstd') ? source.pipe(createZstdDecompress()) : source;
    if (input !== source) source.on('error', error => input.destroy(error));
    const lines = createInterface({ input, crlfDelay: Infinity });
    let header, current, latest;
    try {
      for await (const line of lines) {
        const event = JSON.parse(line);
        if (!header) {
          if (event.type !== 'session' || event.version !== 4 || event.id !== id
              || event.origin === 'subagent' || event.origin === 'side' || event.delegationDepth > 0
              || (event.cwd !== undefined && (typeof event.cwd !== 'string' || !isAbsolute(event.cwd)))
              || (workspaces && (!event.cwd || !workspaces.has(resolve(event.cwd))))) return;
          header = event;
          continue;
        }
        if (event.type === 'session') return;
        if (event.type === 'session/end-seed') {
          current = latest = undefined;
          continue;
        }
        const turn = event.data?.turn;
        if (event.type === 'turn/start') {
          current = Number.isSafeInteger(turn) ? { turn, events: [event] } : null;
          continue;
        }
        if (!current) continue;
        // PTC dispatch events can omit the turn. They still affect whether
        // the surrounding turn's test results are conclusive.
        if (turn == null || turn === current.turn) {
          if (current.events?.length === maxTurnEvents) current.events = null;
          current.events?.push(event);
        }
        if (event.type === 'turn/end') {
          const finishedAt = Number.isSafeInteger(event.time) ? event.time : stat.mtimeMs;
          const events = turn === current.turn ? current.events : null;
          latest = { id, cwd: header.cwd, events, finishedAt };
          current = undefined;
        }
      }
      return latest;
    } finally {
      lines.close();
      input.destroy();
      source.destroy();
    }
  } finally { await file.close(); }
}

export async function readReceipt(homeDir, { sessionId, cwd }, project) {
  if (!cwd && !sessionName.test(sessionId)) return null;
  const workspaces = cwd && new Set([resolve(cwd), await realpath(cwd)]);
  let latest;
  for await (const log of logs(homeDir, sessionId)) {
    // An incomplete write or an unreadable log provides no trustworthy result.
    const turn = await readTurn(log, workspaces).catch(() => null);
    if (!turn) continue;
    if (sessionId && latest) throw Error('本地存在重复的会话 ID，请按目录查询');
    if (!latest || turn.finishedAt > latest.finishedAt) latest = turn;
  }
  if (!latest?.events) return null;
  const receiptForTurn = project ?? (await import('#zmzai/receipt')).receiptForTurn;
  const receipt = receiptForTurn(latest.events, latest.cwd);
  return receipt && { sessionId: latest.id, ...receipt };
}

function formatReceipt(receipt) {
  const lines = [receipt.title, receipt.sessionId + ' · 第 ' + receipt.turn + ' 轮'];
  if (receipt.durationMs !== null) lines.push('耗时 ' + receipt.durationMs + ' ms');
  for (const file of receipt.files) lines.push('文件 ' + file);
  for (const test of receipt.tests) {
    const details = [test.command, test.label];
    if (test.cwd) details.push('目录 ' + test.cwd);
    if (test.attempts > 1) details.push('运行 ' + test.attempts + ' 次');
    if (test.filtered) details.push('输出已截取');
    if (test.stale) details.push('改动后未复验');
    lines.push(details.join(' · '));
  }
  return lines.join('\n');
}

export async function receiptCommand(homeDir, args, project) {
  const query = parseQuery(args);
  if (!query) {
    console.error(usage);
    return 2;
  }
  try {
    const receipt = await readReceipt(homeDir, query, project);
    if (!receipt || (query.draft && !receipt.draft)) {
      console.error(receipt ? '这一轮没有可用的复跑草稿。' : '未找到可核对的已结束任务。');
      return 1;
    }
    const output = query.json ? JSON.stringify(receipt) : query.draft ? receipt.draft : formatReceipt(receipt);
    console.log(output.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ''));
    return 0;
  } catch (error) {
    console.error(error.code === 'ERR_MODULE_NOT_FOUND' ? '验收组件不可用，请检查安装包。' : '无法读取本机会话，请核对数据目录和会话 ID。');
    return 1;
  }
}
