import { readFile, unlink } from 'node:fs/promises';
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write';
import { z } from 'zod';
import { validSuggestion } from './reply-model.mjs';

// Private to one account's workbench. No prompt, source messages, or model credentials.
const record = z.strictObject({
  sessionId:z.string().min(1).max(256), turn:z.int().nonnegative(), endedAt:z.int().positive(),
  text:z.string().min(1).max(150).refine(text=>validSuggestion(text,{turns:[]})===text),
});
export async function openReplyCache(file) {
  const entries = new Map();
  let writes = Promise.resolve();
  try {
    const saved = JSON.parse(await readFile(file,'utf8'));
    if (Array.isArray(saved)) for (const row of saved) {
      const parsed = record.safeParse(row);
      if (parsed.success) entries.set(row.sessionId,parsed.data);
    }
  } catch (error) {
    if (error.code!=='ENOENT') console.warn('[zmzai] 已忽略不可用的推荐缓存。');
  }
  // Invalidate synchronously, then serialize atomic snapshots so a delayed save
  // cannot undo a dismissal. A disk failure must never block the main conversation.
  function persist() {
    writes = writes.then(async()=>{
      if (!entries.size) return unlink(file);
      await writeFileAtomic(file,JSON.stringify([...entries.values()]),{mode:0o600,dirMode:0o700});
    }).catch(error=>{
      if (error.code!=='ENOENT') console.warn('[zmzai] 推荐缓存未能写入磁盘。');
    });
    return writes;
  }
  function restore(sessionId,turn,endedAt) {
    const row=entries.get(sessionId);
    return row && row.turn===turn && row.endedAt===endedAt ? row.text : '';
  }
  function remove(sessionId) {
    return entries.delete(sessionId) ? persist() : writes;
  }
  return {
    restore, remove, flush:()=>writes,
    save(sessionId,turn,endedAt,text) {
      const row=record.safeParse({sessionId,turn,endedAt,text});
      if (!row.success) return writes;
      entries.set(sessionId,row.data);
      return persist();
    },
    dismiss(sessionId,turn,endedAt) {
      return restore(sessionId,turn,endedAt) ? remove(sessionId) : writes;
    },
    clear() {
      entries.clear();
      return persist();
    },
  };
}
