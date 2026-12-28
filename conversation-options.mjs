import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { openReplyCache } from './reply-cache.mjs';
import { createReplyService } from './reply-service.mjs';
import { defaultReply } from './reply-model.mjs';

export const name = 'zmzai-conversation';
export const inject = ['connection', 'systemPrompt', 'agentPresets', 'sessionProjections', 'settings', 'credentials'];

// Distinguish an actual answer from tool-only turns, cancellations and autonomous jobs.
// Neither the checkpoint nor the browser projection needs to contain the answer text.
const replyState = z.strictObject({
  turn: z.int().nonnegative(), phase: z.enum(['running', 'answered', 'skip']),
  human: z.boolean(), finalText: z.boolean(), endedAt:z.int().optional(),
}).nullable();
export const replyProjection = {
  key: 'zmzaiReply', stateVersion: 1, stateSchema: replyState, init: () => null,
  apply(state, { type, data, time }) {
    if (type === 'turn/start') return { turn: data.turn, phase: 'running', human: false, finalText: false };
    if (state?.phase !== 'running') return state;
    if (type === 'user/message' && data.source?.kind === 'user') return { ...state, human: true };
    if (data?.turn !== state.turn) return state;
    if (type === 'assistant/message') {
      const parts = data.message?.content;
      const finalText = !data.interrupted && Array.isArray(parts) && !parts.some(p => p.type === 'tool-call')
        && parts.some(p => p.type === 'text' && p.text?.trim());
      return { ...state, finalText };
    }
    if (type === 'turn/end') {
      const ok = (data.reason?.kind ?? data.reason) === 'completed' && state.finalText && state.human;
      return { ...state, endedAt:time, phase: ok ? 'answered' : 'skip' };
    }
    return state;
  },
  wire: { summary: false, viewSchema: replyState, view: state => state },
};

export const visualGuidance = [
  '视觉表达偏好（仅适用于面向用户的最终回答，用户和项目指定的格式优先）：',
  '解释流程、架构、状态和对象关系时，如果图解更清晰，先用标准 mermaid 代码块展示，再简述结论、关键条件及例外。',
  '流程和依赖优先用 flowchart LR，以箭头和分支标签表达方向、条件和汇合。多角色交互用 sequenceDiagram，生命周期用 stateDiagram-v2，方案对比优先用 Markdown 表格。',
  '使用用户的语言和简短的节点名，保留关键术语。复杂图拆分展示。用双引号包裹含标点的流程图节点文字，不添加颜色、初始化指令、链接或 HTML。',
  '只描述已知事实。简单问答、简短修改和执行结果直接回答。不要改写工具参数、结构化输出、标题或内部摘要。',
].join('\n');

const options = z.strictObject({
  guide: z.boolean(),
  render: z.boolean(),
  style: z.enum(['default', 'board']),
  suggest: z.boolean(),
  replyModel: z.strictObject({
    provider:z.string().min(1).max(160), model:z.string().min(1).max(256),
    crossProvider:z.literal(true).optional(),
  }).nullable(),
});

// RC7 also persisted its default on unrelated changes such as switching diagram style.
// Version the file, not the settings API, so an explicit Relay Flash choice survives restart.
const storedOptions = options.extend({version:z.literal(2).optional()});

export async function apply(ctx) {
  await ctx.sessionProjections.register(replyProjection);
  const home = process.env.ZMZAI_MODEL_HOME || process.env.DSH_HOME;
  const file = join(home, 'conversation-options.json');
  let prefs = { guide: true, render: true, style: 'default', suggest: true, replyModel:null };
  try {
    const {version,...saved}=storedOptions.parse({replyModel:null,...JSON.parse(await readFile(file, 'utf8'))});
    if (!version && saved.replyModel?.provider===defaultReply.provider && saved.replyModel.model===defaultReply.model)
      saved.replyModel=null;
    prefs=saved;
  }
  catch (error) {
    if (error.code !== 'ENOENT') {
      prefs.suggest = false;
      console.warn('[zmzai] 对话偏好读取失败，已暂停推荐。');
    }
  }
  const cache = await openReplyCache(join(home,'reply-cache.json'));
  if (!prefs.suggest) await cache.clear();
  const replies = createReplyService(ctx,()=>prefs,undefined,cache);
  ctx.on('session/event',replies.observe);
  ctx.effect(()=>async()=>{ replies.reset(); await cache.flush(); },'zmzai: abort pending suggestions');
  ctx.systemPrompt.section({
    name: 'zmzai:visual-guidance',
    order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX') - 1,
    replacement: '从本轮起，先前的视觉表达偏好不再适用。以本轮指示为准。',
    retirement: '此前的视觉表达偏好已关闭，按用户和项目要求回答。',
    text({ agent }) {
      const session = agent?.session;
      if (!prefs.guide || !session || ['subagent', 'side'].includes(session.header.origin)) return '';
      const id = ctx.agentPresets.presetForSession(session) ?? ctx.agentPresets.defaultId;
      return id === 'standard' || id === 'zmzai-repair' ? visualGuidance : '';
    },
  });
  let saving = false;
  ctx.connection.fetch.register({
    path: '/api/zmzai.conversation', methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      const h = request.headers, host = h.get('host');
      if (!/^127\.0\.0\.1:\d+$/.test(host) || h.get('origin') !== 'http://' + host ||
          h.get('x-zmzai-conversation') !== '1' || h.get('content-type') !== 'application/json') {
        return new Response(null, { status: 403 });
      }
      const body = await request.json().catch(() => null);
      if (body?.action === 'read') return Response.json(replies.snapshot());
      if (body?.action === 'diagnostic') return Response.json(replies.diagnostic(),{headers:{'cache-control':'no-store'}});
      if (body?.action === 'usage') return Response.json(replies.usage());
      if (body?.action === 'restore') {
        const text = replies.restore(body);
        return Response.json({text},{headers:{'cache-control':'no-store'}});
      }
      if (body?.action === 'dismiss') {
        await cache.dismiss(body.sessionId,body.turn,body.endedAt);
        return Response.json({});
      }
      if (body?.action === 'cancel') {
        replies.cancel(body);
        return Response.json({});
      }
      if (body?.action === 'suggest') {
        const text = await replies.suggest(body,request.signal).catch(()=>'');
        return Response.json({ text },{headers:{'cache-control':'no-store'}});
      }
      const update = options.partial().safeParse(body?.update);
      if (!update.success || body?.action !== 'save') return new Response(null, { status: 400 });
      if (saving) return new Response(null, { status: 409 });
      saving = true;
      try {
        const next = { ...prefs, ...update.data };
        if (update.data.replyModel && !replies.snapshot().models.some(m =>
          m.provider===next.replyModel.provider && m.model===next.replyModel.model)) return new Response(null,{status:400});
        await writeFile(file + '.tmp', JSON.stringify({version:2,...next}), { mode: 0o600 });
        await rename(file + '.tmp', file);
        const changed = next.guide !== prefs.guide;
        const invalidate = next.suggest!==prefs.suggest || 'replyModel' in update.data;
        prefs = next;
        if (invalidate) {
          replies.reset();
          await cache.clear();
        }
        if (changed) ctx.emit('system-prompt/change');
        return Response.json(replies.snapshot());
      } catch { return new Response(null, { status: 503 }); }
      finally { saving = false; }
    },
  });
}
