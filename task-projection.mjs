import { z } from 'zod';
import { receiptForTurn } from '#zmzai/receipt';

export const name = 'zmzai-task-projection';
export const inject = ['sessionProjections'];

const taskSchema = z.strictObject({
  version: z.literal(1),
  turn: z.int().nonnegative(),
  status: z.enum(['failed', 'verified', 'review', 'done', 'running']),
  title: z.string().min(1).max(128),
  deliverables: z.int().nonnegative(),
}).nullable();

// DSH 会把 state 整体写入检查点。只在本机借用当前轮的只读工具事件；
// 不可变链表可共享同一前缀，重放和分叉都不修改上一个状态。
const local = new WeakMap();
const MAX_EVENTS = 512;
function stateFor(task, cwd, tail = null) {
  const state = { task };
  local.set(state, { cwd, tail });
  return state;
}

function outcome(end, tail, cwd) {
  const reason = end.data.reason;
  if ((reason?.kind ?? reason) !== 'completed') return { status: 'review', title: '任务未完成，需核对' };
  // 轮中重启、超长记录和旧格式都不能仅凭后半段判定通过。
  if (tail) {
    const events = [end];
    for (let node = tail; node; node = node.prev) events.push(node.event);
    try {
      const receipt = receiptForTurn(events.reverse(), cwd);
      if (!receipt) return { status: 'done', title: '已完成' };
      const status = receipt.status === 'verified' || receipt.status === 'failed' ? receipt.status : 'review';
      return { status, title: receipt.title };
    } catch {
      // 单轮的异常不应中断 DSH 对该会话后续事件的投影。
    }
  }
  return { status: 'review', title: '执行记录不完整，需核对' };
}

export const taskProjectionDefinition = {
  key: 'zmzaiTask',
  stateVersion: 1,
  stateSchema: z.strictObject({ task: taskSchema }),
  init: header => stateFor(null, header?.cwd),
  apply(state, event) {
    const { type, data } = event;
    const turn = data?.turn;
    const { task } = state;
    const { cwd, tail } = local.get(state) ?? {};
    if (type === 'turn/start') {
      if (!Number.isSafeInteger(turn) || turn < 0 || (task && turn <= task.turn)) return state;
      return stateFor({ version: 1, turn, status: 'running', title: '执行中', deliverables: 0 },
        cwd, { event, count: 1, prev: null });
    }
    if (task?.status !== 'running') return state;
    const dispatch = type === 'tool/ptc-dispatch' || type === 'tool/ptc-dispatch-start';
    if (turn !== task.turn && !(dispatch && turn == null)) return state;
    if (type === 'turn/end') return stateFor({ ...task, ...outcome(event, tail, cwd) }, cwd);
    if (type === 'deliverables/presented' && Array.isArray(data.files)) {
      let count = 0;
      for (const file of data.files) if (typeof file?.path === 'string' && file.path.trim()) count++;
      return count ? stateFor({ ...task, deliverables: task.deliverables + count }, cwd, tail) : state;
    }
    // 工具记录只改变内部状态，保留 wire.view 的引用，不向客户端反复发布。
    if (tail && (dispatch || type === 'tool/call' || type === 'tool/result')) {
      return stateFor(task, cwd, tail.count < MAX_EVENTS - 1 ? { event, count: tail.count + 1, prev: tail } : null);
    }
    return state;
  },
  wire: { summary: true, viewSchema: taskSchema, view: state => state.task },
};

export async function apply(ctx) {
  await ctx.sessionProjections.register(taskProjectionDefinition);
}
