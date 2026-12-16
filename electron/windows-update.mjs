// The dialog authorizes one specific version for this session. Background
// checks and ordinary quits never count as consent to download or install.
export function windowsUpdatePrompt({ updater, show, canRestart, isVisible, current }) {
  let pending = false;
  let prompted;
  return async function check(manual = false) {
    if (pending) return;
    pending = true;
    try {
      const state = await updater.check({manual});
      if (state.status !== 'available') {
        if (manual) await show({
          type: state.status === 'error' ? 'warning' : 'info',
          message: state.status === 'current' ? '当前已是最新版本' : '检查更新',
          detail: state.error || (state.status === 'current' ? 'ZMZAI Code ' + current : '正在检查更新…'),
        });
        return;
      }
      if (!manual && (prompted === state.version || !isVisible() || !await canRestart())) return;
      const notes = state.releaseNotes?.sections.flatMap(s => s.items.map(item => '• ' + item)).join('\n');
      prompted = state.version;
      const answer = await show({
        type: 'info', message: '发现新版本 ' + state.version,
        detail: ['当前版本 ' + current, notes,
          '确认后将下载更新并重启应用。请先保存工作并结束后台任务，重启后需要重新登录。'].filter(Boolean).join('\n\n'),
        buttons: ['更新并重启', '稍后'], defaultId: 1, cancelId: 1,
      });
      if (answer?.response !== 0) return;
      if (await canRestart()) {
        const result = await updater.download(state.version);
        if (result.status === 'ready' && result.version === state.version && await updater.install(canRestart)) return;
      }
      await show({
        type: 'warning', message: '更新未安装',
        detail: updater.getState().error || '请等当前任务结束后，再从「ZMZAI Code → 检查更新」重试。',
      });
    } finally { pending = false; }
  };
}
