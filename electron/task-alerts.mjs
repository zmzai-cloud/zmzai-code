import { readFileSync, renameSync, writeFileSync } from 'node:fs';

const messages = {
  approval: '有任务等待授权，点按查看请求。',
  failed: '任务测试失败，点按查看结果。',
  delivered: '任务已交付，点按查看文件。',
};

// Only local preferences go to disk. Keep the destination in the click
// closure and always use fixed copy, including on the lock screen.
export function createTaskAlerts({ file, Notification, background, open }) {
  let prefs = { approval: false, failed: false, delivered: false };
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    for (const key of Object.keys(prefs)) prefs[key] = data?.[key] === true;
  } catch { /* First use or invalid settings: opt in explicitly. */ }

  const active = new Map();
  function clear(id) {
    const entry = active.get(id);
    if (!entry) return;
    active.delete(id);
    clearTimeout(entry.timer);
    entry.notice?.close();
  }

  function report(kind, id) {
    if (typeof id !== 'string' || !id || id.length > 128) return;
    if (kind === 'clear') return clear(id);
    if (!Object.hasOwn(messages, kind)) return;
    clear(id);
    if (!prefs[kind] || !background() || !Notification.isSupported()) return;
    const entry = { kind };
    if (active.size >= 64) clear(active.keys().next().value);
    active.set(id, entry);
    const current = () => active.get(id) === entry;
    const dismiss = () => { if (current()) active.delete(id); };
    const show = () => {
      if (!current() || !background()) return dismiss();
      try {
        const notice = new Notification({ title: 'ZMZAI Code', body: messages[kind], silent: true });
        entry.notice = notice;
        notice.once('close', dismiss);
        notice.once('failed', dismiss);
        notice.once('click', () => {
          if (!current()) return;
          dismiss();
          open(id);
        });
        notice.show();
      } catch { dismiss(); }
    };
    if (kind === 'approval') entry.timer = setTimeout(show, 2000);
    else show();
  }
  return {
    report,
    settings: () => ({ ...prefs, supported: Notification.isSupported() }),
    set(kind, enabled) {
      if (!Object.hasOwn(messages, kind) || typeof enabled !== 'boolean') return;
      const next = { ...prefs, [kind]: enabled };
      writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 });
      renameSync(file + '.tmp', file);
      prefs = next;
      if (!enabled) for (const [id, entry] of active) if (entry.kind === kind) clear(id);
    },
    reset() { for (const id of active.keys()) clear(id); },
  };
}
