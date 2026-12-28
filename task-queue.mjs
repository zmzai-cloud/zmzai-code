import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write';
import { hostBound } from '@zmzai/go-bridge/lib/frames.mjs';
import { resumeNativeQueue } from '@zmzai/go-bridge/lib/native-queue.mjs';
import { taskQueueCommand } from '@zmzai/go-bridge/lib/task-queue.mjs';

export const name = 'zmzai-task-queue';
export const inject = ['connection', 'sessionController', 'workspaceRegistry', 'sessionProjections', 'typertGateway'];

const limit = 80;
const item = z.strictObject({
  id: z.uuid(), sessionId: z.string().min(1).max(128),
  text: z.string().min(1).max(4096).refine(s => !!s.trim()),
  needsReview: z.literal(true).optional(),
});
const disk = z.strictObject({
  revision: z.uuid(), paused: z.boolean(), reason: z.string(),
  active: item.nullable(), items: z.array(item).max(limit),
}).refine(q => {
  const rows = q.active ? [...q.items, q.active] : q.items;
  return rows.length <= limit && new Set(rows.map(r => r.id)).size === rows.length;
});
const review = '上一项可能已发送，请核对会话后删除该待办，再继续队列。';
function reject(message = '队列已变化，请刷新后再操作。', code = 'queue-conflict') {
  throw Object.assign(new Error(message), { code });
}
const invalid = message => reject(message, 'queue-rejected');

// Some DSH methods check the signal only on entry. Bound the wait as well,
// so an unresponsive agent cannot hold the queue's serial lock indefinitely.
async function bounded(ms, call) {
  const signal = AbortSignal.timeout(ms);
  return Promise.race([call(signal), new Promise((_, fail) => {
    signal.addEventListener('abort', () => fail(signal.reason), { once: true });
  })]);
}
async function read(file) {
  try { return disk.parse(JSON.parse(await readFile(file, 'utf8'))); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

export async function createTaskQueue({ file, controller, registry }) {
  const saved = await read(file);
  let state = saved ?? { revision: randomUUID(), paused: true, reason: '', active: null, items: [] };
  let version = saved?.revision, timer, closed = false, broken = false;
  let turn, matched, claimed, inbox = [], chain = Promise.resolve();
  function serial(job) {
    const result = chain.then(() => {
      if (closed || broken) invalid('队列不可用，请重启电脑端后核对。');
      return job();
    });
    chain = result.catch(() => {});
    return result;
  }
  async function commit(patch) {
    const next = disk.parse({ ...state, ...patch, revision: randomUUID() });
    try {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      await withFileLock(file, async () => {
        if ((await read(file))?.revision !== version) reject('其他进程已更新队列，请重启电脑端后核对。');
        await writeFileAtomic(file, JSON.stringify(next), { mode: 0o600, dirMode: 0o700 });
      });
    } catch (error) {
      broken = true;
      throw error;
    }
    version = next.revision;
    state = next;
  }

  // Persist a claim before crossing into DSH. A crash on either side of the
  // RPC is ambiguous, so the operator must reconcile that row explicitly.
  function uncertain(active) {
    return commit({ paused: true, reason: review, active: null, items: [{ ...active, needsReview: true }, ...state.items] });
  }
  if (state.active) await uncertain(state.active);
  else if (!state.paused) await commit({ paused: true, reason: '电脑端已重启，请确认待办后继续。' });

  async function available(sessionId) {
    const { items } = await bounded(6000, signal => controller.list({}, signal));
    return !registry.archivedSessionIds.includes(sessionId) && items.some(s =>
      s.sessionId === sessionId && !s.blank && s.origin !== 'subagent' && s.origin !== 'side');
  }
  const pause = reason => commit({ paused: true, reason });
  function schedule() {
    clearTimeout(timer);
    if (closed || broken || state.active || state.paused) return;
    // Let DSH leave the just-finished turn before checking its idle state.
    timer = setTimeout(() => serial(dispatch).catch(() => {}), 120);
  }
  async function dispatch() {
    if (state.paused || state.active || closed) return;
    const [row, ...items] = state.items;
    if (!row) return pause('');
    const { sessionId } = row;
    const readState = () => bounded(5000, signal => controller.state({ sessionId }, signal));
    const ready = s => s.active === true && s.running === false && s.pendingInput?.length === 0
      && s.queue?.length === 0 && !registry.archivedSessionIds.includes(sessionId);
    let before;
    try {
      if (!await available(sessionId)) return pause('目标会话已归档或不可用，请核对第一项。');
      before = await readState();
      // Cold snapshots report queue:null. Restore the agent without waking
      // its driver and inspect its real inbox before admitting a new prompt.
      if (before.active === false) {
        const result = await bounded(8000, () => controller.resolveAgent(sessionId));
        if (result?.agent?.id !== sessionId) return pause('请在电脑端打开目标会话后继续。');
        before = await readState();
      }
      if (!ready(before)) return pause('目标会话正在运行、等待输入或已有排队消息，请处理后继续。');
    } catch { return pause('无法确认目标会话状态，请稍后继续。'); }
    if (closed) return;
    turn = matched = claimed = undefined;
    inbox = [];
    await commit({ active: row, items, reason: '' });
    const current = await readState().catch(() => null);
    if (!current || !ready(current) || before.cursor !== current.cursor || closed) {
      return commit({ active: null, items: [row, ...items], paused: true, reason: '目标会话状态已变化，请核对后继续。' });
    }
    try {
      const reply = await bounded(8000, signal => controller.prompt({
        sessionId, requestId: row.id, mode: 'queue', content: [{ type: 'text', text: row.text }],
      }, signal));
      if (reply?.accepted === true) return;
    } catch { /* The RPC may already have reached the agent. */ }
    await uncertain(row);
  }

  async function change(cmd) {
    if (cmd.revision !== state.revision) reject();
    const items = state.items.slice();
    const i = items.findIndex(r => r.id === cmd.itemId);
    const check = items.find(r => r.needsReview);
    switch (cmd.action) {
      case 'add':
        if (items.length + Number(!!state.active) >= limit) invalid('队列已满，最多保留 80 项。');
        if (!await available(cmd.sessionId)) invalid('请选择未归档的主会话。');
        items.push({ id: randomUUID(), sessionId: cmd.sessionId, text: cmd.text.trim() });
        return commit({ items });
      case 'pause':
        return pause(check ? review : state.reason);
      case 'resume':
        if (check) invalid(review);
        if (!items.length && !state.active) invalid('请先添加待办。');
        return commit({ paused: false, reason: '' });
      case 'move': {
        const to = i + (cmd.direction === 'up' ? -1 : 1);
        if (!items[i] || !items[to]) reject();
        if (items[i].needsReview || items[to].needsReview) invalid(review);
        [items[i], items[to]] = [items[to], items[i]];
        return commit({ items, reason: check ? review : state.reason });
      }
      case 'remove':
        if (i < 0) reject();
        items.splice(i, 1);
        return commit({ items, paused: state.paused || (!items.length && !state.active),
          reason: items.some(r => r.needsReview) ? review : check || !items.length ? '' : state.reason });
    }
  }

  function execute(command) {
    return serial(async () => {
      const cmd = taskQueueCommand.safeParse(command);
      if (!cmd.success) invalid('队列参数无效，请检查任务内容。');
      if (cmd.data.action !== 'list') {
        await change(cmd.data);
        schedule();
      }
      return structuredClone(state);
    });
  }
  async function observe(sessionId, event, status) {
    if (sessionId !== state.active?.sessionId || !['turn/start', 'user/message', 'turn/end', 'agent/inbox/spliced'].includes(event.type)) return;
    const id = state.active.id;
    return serial(async () => {
      if (id !== state.active?.id) return;
      const { type, data } = event;
      if (type === 'agent/inbox/spliced') {
        if (data.target !== 'next-turn') return;
        // Splices have positions, no removed IDs. The inbox was empty when
        // dispatched. Track only RPC IDs, including edits retaining the ID.
        const removed = inbox.splice(data.start, data.removedCount ?? 0, ...data.inserted.map(m => m?.source?.rpcId));
        if (!removed.includes(id) || inbox.includes(id)) return;
        if (data.outcome === 'canceled') {
          return commit({ active: null, paused: true, reason: '上一项已从会话撤回，请核对后继续。' });
        }
        claimed = turn;
        return;
      }
      if (type === 'turn/start') { turn = data.turn; return; }
      if (type === 'user/message') {
        if (data.source?.kind === 'user' && data.source.rpcId === id) matched = turn;
        return;
      }
      if (!Number.isSafeInteger(data.turn)) return;
      // preStep can abort after consuming the inbox but before user/message.
      if (matched !== data.turn) {
        if (claimed === data.turn) await uncertain(state.active);
        return;
      }
      const reason = (data.reason?.kind ?? data.reason) !== 'completed' ? '上一项已中断，请核对后继续。'
        : status === 'failed' ? '上一项验证失败，请核对后继续。'
        : !['done', 'verified'].includes(status) ? '上一项结果待核对，请确认后继续。' : '';
      await commit({ active: null, paused: !!reason || state.paused || !state.items.length, reason });
      schedule();
    });
  }
  return { execute, observe, dispose() { closed = true; clearTimeout(timer); return chain; } };
}

export function queueRoute(service, request) {
  return ownerRequest(request, async command => ({ queue: await service.execute(command) }));
}

const resumeCommand = hostBound['session.queue.resume'].pick({ sessionId: true, itemIds: true });
export function resumeRoute(send, request) {
  return ownerRequest(request, async command => {
    const args = resumeCommand.safeParse(command);
    if (!args.success) invalid('请核对待发送消息。');
    const result = await send(args.data);
    if (result?.accepted !== true) reject(result?.message || '未确认继续结果，请核对会话进度。');
    return { accepted: true };
  });
}

// DSH authenticates the owner peer. Require a same-origin, non-simple POST
// as well before accepting commands that could start executing work.
async function ownerRequest(request, run) {
  const reply = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
  const h = request.headers, host = h.get('host');
  if (request.method !== 'POST' || !/^127\.0\.0\.1:\d+$/.test(host) || h.get('origin') !== 'http://' + host
      || h.get('x-zmzai-task-queue') !== '1' || h.get('content-type')?.split(';')[0] !== 'application/json') {
    return reply({ error: '只允许本机工作台访问。' }, 403);
  }
  let command;
  try { command = await request.json(); }
  catch { return reply({ error: '队列参数无效。' }, 400); }
  try { return reply(await run(command)); }
  catch (error) {
    if (error.code === 'queue-conflict') return reply({ error: error.message }, 409);
    if (error.code === 'queue-rejected') return reply({ error: error.message }, 400);
    return reply({ error: '队列暂不可用，请核对电脑端状态。' }, 503);
  }
}

export async function apply(ctx) {
  let service;
  try {
    service = await createTaskQueue({
      file: join(process.env.ZMZAI_MODEL_HOME || process.env.DSH_HOME, 'task-queue.json'),
      controller: ctx.sessionController, registry: ctx.workspaceRegistry,
    });
  } catch {
    console.warn('[zmzai] 无法读取跨项目队列，已保留原文件。');
  }
  ctx.provide('zmzaiQueue', service ? { execute: service.execute } : {});
  ctx.connection.fetch.register({
    path: '/api/zmzai.taskQueue', methods: ['POST'], requestBody: 'buffered',
    fetch: request => queueRoute(service, request),
  });
  ctx.connection.fetch.register({
    path: '/api/zmzai.resumeQueue', methods: ['POST'], requestBody: 'buffered',
    fetch: request => resumeRoute(args => resumeNativeQueue(ctx.sessionController, ctx.get('agents'), args), request),
  });
  if (!service) return;
  ctx.on('session/event', (session, event) => {
    let status;
    if (event.type === 'turn/end') {
      try {
        const p = ctx.sessionProjections.getProjections(session, ['zmzaiTask']);
        const task = p.values?.zmzaiTask;
        if (p.asOfSeq === event.seq && !p.meta?.zmzaiTask?.error && task?.turn === event.data.turn) status = task.status;
      } catch { /* Missing projection will pause the queue. */ }
    }
    service.observe(session.id, event, status).catch(() => {});
  });
  ctx.effect(() => () => service.dispose(), 'zmzai: stop task queue');
}
