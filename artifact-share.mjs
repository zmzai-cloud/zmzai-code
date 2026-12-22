import { randomUUID } from 'node:crypto';

export const MAX_ARTIFACT_BYTES = 8 * 1024 * 1024;
const CODE_ORIGIN = 'https://code.zmzai.cloud';

export function validateArtifact(name, bytes) {
  if (typeof name !== 'string' || !name.trim() || /^[.]{1,2}$/.test(name.trim()) ||
      /[\\/\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(name) || Buffer.byteLength(name) > 255) {
    throw Error('产物文件名无效。');
  }
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) throw Error('产物是空文件。');
  if (bytes.byteLength > MAX_ARTIFACT_BYTES) throw Error('产物超过 8 MiB，无法分享。');
}

export function validArtifactLink(value) {
  const url = typeof value === 'string' && URL.parse(value);
  return url && url.origin === CODE_ORIGIN && !url.username && !url.password &&
    url.pathname === '/liveshare/' && !url.hash &&
    /^\?share=[A-Za-z0-9_-]{32}$/.test(url.search);
}

export function requestArtifactShare(child, name, bytes) {
  return new Promise((resolve, reject) => {
    const requestId = randomUUID();
    const settle = (error, value) => {
      clearTimeout(timer);
      child.off('message', onMessage);
      child.off('disconnect', onDisconnect);
      if (error) reject(error);
      else resolve(value);
    };
    const onDisconnect = () => settle(Error('本地服务已断开，请重新打开工作台。'));
    const onMessage = message => {
      if (message?.type !== 'artifact-share-result' || message.requestId !== requestId) return;
      if (validArtifactLink(message.url)) settle(null, message.url);
      else settle(Error(message.error || '无法创建分享链接。'));
    };
    const timer = setTimeout(() => settle(Error('上传超时，请稍后重试。')), 25000);
    child.on('message', onMessage);
    child.once('disconnect', onDisconnect);
    try {
      child.send({ type: 'share-artifact', requestId, name, bytes }, error => { if (error) onDisconnect(); });
    } catch {
      onDisconnect();
    }
  });
}
