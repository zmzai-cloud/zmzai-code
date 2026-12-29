// Old sessions can still contain this exact text in their system prompt.
export const rc11Guidance = [
  '视觉表达偏好仅用于面向用户的最终回答。用户和项目指定的格式优先。工具参数、结构化输出、标题、压缩摘要、内部子任务和推荐回复均忽略本偏好。',
  '简单问答、简短修改和执行结果直接回答，不画图。单纯比较方案优先用 Markdown 表格。',
  '解释多步流程、角色交互、状态变化、架构或对象关系时，先画一张能回答问题的图。回答第一行只写 ```mermaid，前面不写标题、引言、结论或空行。闭合代码块后再用几句话说明关键条件和例外，不逐节点复述。',
  '沿用问题中的对象和语境，核对箭头方向、分支条件和汇合点。区分用户确认与自动执行，不虚构权限、重试或状态。实现不确定时，只画可确认的关系或将通用示例标明为示例，不把假设当作产品行为。',
  '流程和依赖优先用 flowchart LR，多角色交互用 sequenceDiagram，生命周期用 stateDiagram-v2。用简短的英文标识符和用户语言的标签，流程图节点文字用双引号包裹。保持图小而完整，不添加配色、初始化指令、链接或 HTML。',
].join('\n');

export const visualGuidance = [
  rc11Guidance,
  '仅在讨论 ZMZAI Code 本身时，按工作台语义理解术语。工作区有一个主目录，可以添加附加目录，涉及同名文件时先确认所属目录和完整路径。跨项目队列遇到失败或中断会暂停，需核对后手动继续。点击或按 Tab 采纳聊天建议只会填入可编辑草稿，用户还需手动发送。其他项目以项目说明和实际实现为准。',
].join('\n');

const guidance = new Set([visualGuidance, rc11Guidance]);
const reminders = new Set([...guidance].map(text => '<system-reminder>\n' + text + '\n</system-reminder>'));

// DSH reuses the parent's system prompt for compaction and forked agents.
// Mark only pi-ai requests addressed to this workbench's own gateway.
export function markInternalRequest(request, headers, sessions, gateway) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(gateway)) return;
  const { baseURL, purpose, sessionId } = request;
  const customPrefix = gateway + '/custom/';
  if (baseURL !== gateway + '/relay' && !(
    baseURL?.startsWith(customPrefix) &&
    /^[a-z0-9_-]{1,32}$/i.test(baseURL.slice(customPrefix.length))
  )) return;
  const origin = sessionId && sessions.get(sessionId)?.header.origin;
  if (purpose || origin === 'subagent' || origin === 'side') headers.set('x-zmzai-internal', '1');
}

// Change only the decoded outbound copy. Leave session history, task text,
// tool arguments and project instructions intact. In DSH's OpenAI adapter
// mid-session preference updates use a standalone system-reminder string,
// while actual composer messages use an array of typed content blocks.
export function omitVisualGuidance(payload) {
  if (!Array.isArray(payload?.messages)) return false;
  let changed = false;
  const keep = payload.messages.filter(message => {
    if (typeof message?.content !== 'string') return true;
    if (message.role === 'user' && reminders.has(message.content)) {
      changed = true;
      return false;
    }
    if (message.role !== 'system' && message.role !== 'developer') return true;
    const sections = message.content.split('\n\n');
    const rest = sections.filter(section => !guidance.has(section));
    if (rest.length === sections.length) return true;
    changed = true;
    if (!rest.length) return false;
    message.content = rest.join('\n\n');
    return true;
  });
  if (changed) payload.messages = keep;
  return changed;
}
