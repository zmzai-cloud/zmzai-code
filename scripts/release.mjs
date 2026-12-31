import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { createReadStream, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import github from '../electron/github.cjs';
import contract from '../electron/update-contract.cjs';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const save = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const number = '(?:0|[1-9][0-9]{0,7})';
const pattern = new RegExp('^zmzai-code-v(' + [number,number,number].join('\\.') + '(-rc\\.[1-9][0-9]{0,5})?)$');

export function parseTag(tag) {
  const match = pattern.exec(tag);
  if (!match) throw Error('标签格式应为 zmzai-code-vX.Y.Z 或 zmzai-code-vX.Y.Z-rc.N');
  const version = match[1];
  const channel = match[2] ? 'preview' : 'stable';
  const name = 'ZMZAI-Code-' + version + '-macOS-arm64.zip';
  const winName = 'ZMZAI-Code-' + version + '-Windows-x64.zip';
  const winSetupName = 'ZMZAI-Code-' + version + '-Windows-x64-Setup.exe';
  return { version, channel, name, winName, winSetupName };
}

export function newer(tag, previous) {
  const next = parseTag(tag);
  if (next.channel === 'preview') return;
  const current = parseTag(previous === '' ? 'zmzai-code-v0.0.0' : previous);
  const a = next.version.split('.').map(Number), b = current.version.split('.').map(Number);
  const i = a.findIndex((n, i) => n !== b[i]);
  if (current.channel !== 'stable' || i < 0 || a[i] < b[i]) throw Error('正式版本必须高于 GitHub Latest');
}

export function prepare(tag, key) {
  const { version } = parseTag(tag);
  if (!key || createPublicKey({key:Buffer.from(key, 'base64'), type:'spki', format:'der'}).asymmetricKeyType !== 'ed25519')
    throw Error('缺少有效的更新验证公钥');
  save('package.json', { ...read('package.json'), version, updatePublicKey: key });
}

export function readReleaseNotes() {
  return readFileSync('RELEASE_NOTES.md','utf8').trim().split(/\r?\n/).filter(Boolean).map(x=>x.replace(/^- /,''));
}

export async function metadata(tag, directory, items, date) {
  const { version, channel, name, winName, winSetupName } = parseTag(tag);
  if (!items.some(item => /[一-鿿]/.test(item))) throw Error('请填写中文更新说明');
  const releaseNotes = contract.assertReleaseNotes({date,sections:[{title:'本次更新',items}]});
  const platforms = {
    'darwin-arm64': await digest(directory, version, name),
    'win32-x64': await digest(directory, version, winName),
  };
  // Installed and portable clients both update from the existing schema-1 ZIP.
  const installers = { 'win32-x64': await digest(directory, version, winSetupName) };
  return { repository:github.repo, schema:1, channel, version, releaseNotes, platforms, installers };
}

async function digest(directory, version, name) {
  const sha256 = createHash('sha256'), sha512 = createHash('sha512');
  let size = 0;
  for await (const chunk of createReadStream(join(directory, name))) {
    size += chunk.length;
    sha256.update(chunk);
    sha512.update(chunk);
  }
  if (!size || size >= 2 ** 31) throw Error(name + ' 大小不符合 GitHub 限制');
  return { path: 'v' + version + '/' + name, size, sha256:sha256.digest('hex'), sha512:sha512.digest('base64') };
}

export function seal(data, secret, publicKey) {
  const key = createPrivateKey({key:Buffer.from(secret, 'base64'),type:'pkcs8',format:'der'});
  if (key.asymmetricKeyType !== 'ed25519' || createPublicKey(key).export({format:'der',type:'spki'}).toString('base64') !== publicKey)
    throw Error('发布签名与应用内公钥不匹配');
  const payload = JSON.stringify(data);
  return {payload,signature:sign(null, Buffer.from(payload), key).toString('base64')};
}

export function siteInfo(envelope, key, expectedTag) {
  const data = github.verifyManifest(envelope, key);
  const selected = contract.selectRelease(data, '0.0.0', 'darwin', 'arm64');
  if (!selected || github.tag(data.version) !== expectedTag) throw Error('官网版本与 Release 不一致');
  const {date,sections} = contract.assertReleaseNotes(data.releaseNotes);
  const windows = contract.selectRelease(data, '0.0.0', 'win32', 'x64');
  const win_sha256 = data.platforms['win32-x64'].sha256;
  if (!/^[a-f0-9]{64}$/.test(win_sha256)) throw Error('Windows SHA-256 无效');
  const sha256 = data.platforms['darwin-arm64'].sha256;
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw Error('缺少有效的 SHA-256');
  const info = {version:data.version,release_date:date,release_note:sections.flatMap(x=>x.items).join(' '),
    size:selected.size,sha256,win_size:windows.size,win_sha256};
  // Older signed releases have only the two ZIPs.
  if (data.installers !== undefined) {
    const setup = data.installers?.['win32-x64'];
    if (setup?.path !== 'v' + data.version + '/' + parseTag(expectedTag).winSetupName ||
        !Number.isSafeInteger(setup.size) || setup.size <= 0 || setup.size >= 2 ** 31 ||
        typeof setup.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(setup.sha256) ||
        typeof setup.sha512 !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(setup.sha512))
      throw Error('Windows EXE 安装包信息无效');
    info.win_setup_size = setup.size;
    info.win_setup_sha256 = setup.sha256;
  }
  return info;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, ,command,tag,extra] = process.argv;
  const { UPDATE_PUBLIC_KEY:key, UPDATE_SIGNING_KEY:secret } = process.env;
  const {version,channel,name,winName,winSetupName} = parseTag(tag);
  switch (command) {
    case 'prepare': prepare(tag,key); break;
    case 'guard': newer(tag, extra); break;
    case 'sign': {
      const items = readReleaseNotes();
      const data = await metadata(tag, 'dist', items, new Date().toISOString().slice(0,10));
      const mac = data.platforms['darwin-arm64'], win = data.platforms['win32-x64'];
      const envelope = seal(data,secret,key);
      if (channel === 'stable') siteInfo(envelope,key,tag);
      mkdirSync('dist',{recursive:true});
      save('dist/'+github.manifestName,envelope);
      const checksum = mac.sha256+'  '+name+'\n'+win.sha256+'  '+winName+'\n'+
        data.installers['win32-x64'].sha256+'  '+winSetupName+'\n';
      writeFileSync('dist/SHA256SUMS.txt',checksum);
      writeFileSync('dist/notes.md', '# ZMZAI Code '+version+'\n\n'+items.map(x=>'- '+x).join('\n')+
        '\n\nmacOS Apple Silicon · 本地签名，未通过 Apple Developer ID 签名和公证。\n\n'+
        'Windows x64 · 推荐下载 `'+winSetupName+'` 为当前用户安装。ZIP 便携版需完整解压后运行 ZMZAI Code.exe。两种版本均未做 Authenticode 签名。\n\nSHA-256\n\n```\n'+checksum+'```\n');
      break;
    }
    case 'site': {
      const info = siteInfo(read(extra),key,tag);
      const previous = read('website/release.json');
      delete previous.win_setup_size;
      delete previous.win_setup_sha256;
      save('website/release.json',{...previous, ...info});
      break;
    }
    default: throw Error('未知发布步骤');
  }
}
