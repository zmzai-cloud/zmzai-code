const phases = { preparing: '准备请求', waiting: '等待响应头', streaming: '接收响应', done: '已完成', error: '请求失败', cancelled: '连接取消', rejected: '本机拒绝' };
const valid = n => Number.isSafeInteger(n) && n >= 0;
const ms = n => valid(n) ? `${n} ms` : '未测得';
const size = n => valid(n) ? `${(n / 1048576).toFixed(2)} MiB（${n} 字节）` : '未知';
const phase = name => Object.hasOwn(phases, name) ? phases[name] : '未知';

// Explicit allow-list for clipboard output. Never serialize the IPC payload wholesale.
export function requestReport(version, data) {
  if (!data) return '本次登录尚无内置 Relay 聊天请求。直连自定义渠道不在此诊断范围内。';
  return [
    `ZMZAI Code ${version} · 最近一次 Relay 请求`,
    `请求 ID：${/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(data.requestId) ? data.requestId : '未知'}`,
    `模型：${/^[\w.-]{1,120}$/.test(data.model ?? '') ? data.model : '未知'}`,
    `状态：${phase(data.phase)}${valid(data.status) ? ' · ' + data.status : ''}`,
    ...(data.errorPhase ? [`中断阶段：${phase(data.errorPhase)}`] : []),
    `请求体：${size(data.bodyBytes)}`,
    `图片块：${valid(data.imageCount) ? data.imageCount : '未知'} · ${size(data.imageBytes)}`,
    `发出至响应头：${ms(data.headersMs)}`,
    `发出至首个数据事件或首包：${ms(data.firstEventMs)}`,
    `总耗时：${ms(data.totalMs)}`,
  ].join('\n');
}

// Image fingerprints are useful for restoring the current chat, not for support reports.
export function historyNote(history) {
  const refs = name => [...new Set((history?.[name] ?? []).filter(id => /^img-[0-9a-f]{16}$/.test(id)))];
  const old = refs('compacted'), restored = refs('restored'), missing = refs('missing');
  return [
    ...(old.length ? [`本次精简了 ${old.length} 张历史图片，原会话不变。可在原会话单独一行发送：`, ...old.map(id => `恢复图片 ${id}`)] : []),
    ...(restored.length ? [`已保留指定图片：${restored.join('、')}`] : []),
    ...(missing.length ? ['部分图片已不在请求历史中，请重新附图。'] : []),
  ].join('\n');
}
