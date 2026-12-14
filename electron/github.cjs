const { createPublicKey, verify } = require('node:crypto');
const repo = 'zmzai-cloud/zmzai-code';
const releases = 'https://github.com/' + repo + '/releases';
const manifestName = 'zmzai-code.json';
const latest = releases + '/latest/download/' + manifestName;
const hosts = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com',
  'github-releases.githubusercontent.com']);

function tag(version) { return 'zmzai-code-v' + version; }
function artifactURL(path) { return releases + '/download/zmzai-code-' + path; }

// Never persist signed CDN URLs. Each retry starts from GitHub and retains Range.
async function githubFetch(fetcher, input, options) {
  let url = new URL(input);
  for (let hop = 0; hop <= 5; hop++) {
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        !(url.hostname === 'github.com' && url.pathname.startsWith('/' + repo + '/releases/') ||
          hop > 0 && hosts.has(url.hostname))) throw Error('拒绝非 GitHub 发布地址');
    const response = await fetcher(url.href, { ...options, redirect: 'manual', cache: 'no-store',
      headers: { 'Accept-Encoding': 'identity', ...options.headers } });
    if (![301,302,303,307,308].includes(response.status)) return response;
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location) throw Error('GitHub 重定向缺少地址');
    url = new URL(location, url);
  }
  throw Error('GitHub 重定向次数过多');
}

function verifyManifest(envelope, publicKey) {
  if (!publicKey || typeof envelope?.payload !== 'string' || typeof envelope.signature !== 'string')
    throw Error('缺少发布签名或验证公钥');
  const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ed25519' ||
      !verify(null, Buffer.from(envelope.payload), key, Buffer.from(envelope.signature, 'base64')))
    throw Error('更新清单签名无效');
  const data = JSON.parse(envelope.payload);
  if (data.repository !== repo || data.channel !== 'stable') throw Error('发布项目或通道不匹配');
  return data;
}
module.exports = { repo, tag, manifestName, latest, artifactURL, githubFetch, verifyManifest };
