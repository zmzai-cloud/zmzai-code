const authOrigin = 'https://auth.zmzai.cloud';
const params = new URLSearchParams(window.location.search);
const share = params.get('share');
const shareId = params.get('shareId');
const status = document.getElementById('status');
const title = document.getElementById('status-title');
const detail = document.getElementById('status-detail');
const signIn = document.getElementById('sign-in');
const retry = document.getElementById('retry');
const article = document.getElementById('artifact');
const nameLabel = document.getElementById('name');
const preview = document.getElementById('preview');
const download = document.getElementById('download');
const shareKind = document.getElementById('share-kind');

const imageTypes = new Map([
  ['avif', 'image/avif'], ['gif', 'image/gif'], ['jpeg', 'image/jpeg'], ['jpg', 'image/jpeg'],
  ['png', 'image/png'], ['webp', 'image/webp'], ['bmp', 'image/bmp'],
]);
const textTypes = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'yaml', 'yml', 'xml', 'log', 'css',
  'js', 'ts', 'jsx', 'tsx', 'py', 'sh', 'sql', 'svg', 'toml',
]);
const dates = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

function showStatus(heading, message = '', action) {
  title.textContent = heading;
  detail.textContent = message;
  signIn.hidden = action !== 'login';
  retry.hidden = action !== 'retry';
  status.setAttribute('aria-busy', String(action === 'pending'));
}

function unavailablePreview() {
  const message = document.createElement('p');
  message.textContent = '可以下载原文件，在支持此格式的应用中打开。';
  preview.replaceChildren(message);
}

function objectUrl(blob) {
  const url = URL.createObjectURL(blob);
  window.addEventListener('pagehide', event => { if (!event.persisted) URL.revokeObjectURL(url); }, { once: true });
  return url;
}

async function openArtifact(name, expires, blob) {
  const extension = name.includes('.') ? name.split('.').at(-1).toLowerCase() : '';
  const imageType = imageTypes.get(extension);
  const fileUrl = objectUrl(blob);
  download.href = fileUrl;
  download.download = name;
  nameLabel.textContent = name;
  const size = blob.size < 1024 ? `${blob.size} B` : blob.size < 1024 ** 2
    ? `${Math.round(blob.size / 1024)} KiB` : `${(blob.size / 1024 ** 2).toFixed(1)} MiB`;
  const expiry = new Date(expires);
  const expiration = Number.isFinite(expiry.getTime()) ? ` · ${dates.format(expiry)} 到期` : '';
  const staticPreview = extension === 'html' || extension === 'htm';
  document.getElementById('metadata').textContent = size + expiration + (staticPreview ? ' · 静态预览' : '');

  if (imageType) {
    const image = document.createElement('img');
    image.alt = name;
    image.addEventListener('error', unavailablePreview, { once: true });
    image.src = objectUrl(blob.slice(0, blob.size, imageType));
    preview.replaceChildren(image);
  } else if (extension === 'pdf' || staticPreview) {
    const frame = document.createElement('iframe');
    frame.title = name;
    frame.referrerPolicy = 'no-referrer';
    if (staticPreview) {
      frame.setAttribute('sandbox', '');
      frame.srcdoc = '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' + await blob.text();
    } else {
      frame.src = objectUrl(blob.slice(0, blob.size, 'application/pdf'));
    }
    preview.replaceChildren(frame);
  } else if (textTypes.has(extension)) {
    const text = document.createElement('pre');
    text.textContent = await blob.text();
    preview.replaceChildren(text);
  } else {
    unavailablePreview();
  }

  document.title = `${name} · ZMZAI Code`;
  status.hidden = true;
  article.hidden = false;
  nameLabel.focus();
}

async function load() {
  if (!/^[A-Za-z0-9_-]{32}$/.test(share ?? '')) {
    showStatus('分享链接无效', '请让分享者重新发送完整链接。');
    return;
  }
  showStatus('正在打开产物', '', 'pending');
  try {
    const response = await fetch(`${authOrigin}/api/code/artifacts/${share}`, {
      credentials: 'include', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000),
    });
    if (response.status === 401) {
      const returnTo = new URL('/liveshare/', location.origin);
      returnTo.searchParams.set('share', share);
      const login = new URL('/login', authOrigin);
      login.searchParams.set('next', returnTo.href);
      signIn.href = login.href;
      showStatus('登录后打开产物', '使用 ZMZAI 账号登录，完成后会回到这份产物。', 'login');
      return;
    }
    if (response.status === 404) {
      showStatus('产物已失效', '请联系分享者重新创建链接。');
      return;
    }
    if (!response.ok) throw Error();
    const name = decodeURIComponent(response.headers.get('X-Code-Artifact-Name') || '');
    if (!name) throw Error();
    await openArtifact(name, response.headers.get('X-Code-Artifact-Expires') || '', await response.blob());
  } catch {
    showStatus('暂时无法打开产物', '请检查网络后重试。', 'retry');
  }
}

function openSession() {
  shareKind.textContent = '会话分享';
  document.title = '会话分享 · ZMZAI Code';
  if (shareId !== null && !/^[A-Za-z0-9_-]{1,128}$/.test(shareId)) {
    showStatus('分享链接无效', '请让分享者重新发送完整链接。');
    return;
  }
  // The session shell and plugin bundles are served by the share owner. Their
  // browsing context must remain on the Relay origin so it cannot act as Code.
  const upstream = new URL(shareId === null ? '/liveshare/shares' : '/liveshare/', 'https://relay.zmzai.cloud');
  if (shareId !== null) upstream.searchParams.set('shareId', shareId);
  const frame = document.getElementById('session');
  frame.parentElement.classList.add('session-layout');
  frame.src = upstream.href;
  status.hidden = true;
  frame.hidden = false;
}

if (share === null) {
  openSession();
} else {
  shareKind.textContent = '产物分享';
  retry.addEventListener('click', load);
  load();
}
