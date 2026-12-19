import { createHash } from 'node:crypto';

const imageKey = url => createHash('sha256').update(url).digest('hex');
const refFromKey = key => `img-${key.slice(0, 16)}`;
export const imageRef = url => refFromKey(imageKey(url));

function visibleText(content) {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => p.text);
}

// History remains intact. References are checked only against answered turns in
// this request, so old recovery commands still work without cross-session lookup.
export function compactImageHistory(messages) {
  const result = { messages, compacted: [], restored: [], missing: [] };
  if (!Array.isArray(messages)) return result;
  const turns = [];
  let turn, lastUser;
  for (const message of messages) {
    if (message?.role === 'assistant') {
      if (turn && !message.tool_calls?.length && !message.function_call && visibleText(message.content).some(t => t.trim())) turn.answered = true;
    } else if (message?.role === 'user') {
      if (!turn || turn.answered) { turn = { images: [], answered: false }; turns.push(turn); }
      lastUser = message;
      if (Array.isArray(message.content)) {
        for (const part of message.content) {
          const url = part?.image_url?.url;
          if (part?.type === 'image_url' && typeof url === 'string' && url.trim()) turn.images.push(url);
        }
      }
    }
  }
  const requested = new Set();
  for (const text of visibleText(lastUser?.content)) {
    for (const match of text.matchAll(/^[ \t]*恢复图片[ \t]+(img-[a-f0-9]{16})[ \t]*$/gim)) requested.add(match[1].toLowerCase());
  }
  const found = new Set();
  for (const history of turns) {
    if (history === turn || !history.answered) continue;
    for (const url of history.images) {
      const ref = imageRef(url);
      if (requested.has(ref)) found.add(ref);
    }
  }
  result.restored = [...found];
  result.missing = [...requested].filter(ref => !found.has(ref));
  return result;
}
