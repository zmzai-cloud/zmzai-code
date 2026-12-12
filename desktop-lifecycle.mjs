export function createShutdown({ stopBackend, updater, exit }) {
  let pending;
  return () => pending ??= (async () => {
    try {
      await stopBackend();
      if (!updater.rollbackOnQuitIfRequested()) await updater.installOnQuitIfReady();
    } catch (error) {
      console.error('退出收尾失败：', error.message);
    } finally { exit(); }
  })();
}
