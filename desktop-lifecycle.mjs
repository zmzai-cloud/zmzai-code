export function createShutdown({ stopBackend, updater, exit, onError }) {
  let pending;
  return () => pending ??= (async () => {
    try {
      await stopBackend();
      if (!updater.rollbackOnQuitIfRequested()) await updater.installOnQuitIfReady();
    } catch (error) {
      try {
        if (onError) await onError(error);
        else console.error('退出收尾失败：', error?.message ?? error);
      } catch { /* Reporting must not prevent shutdown. */ }
    } finally { exit(); }
  })();
}
