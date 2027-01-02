// Cross-build the application resources without Wine. Only edit the staged,
// unsigned Windows executable. Signing, if enabled later, must come afterwards.
const { join } = require('node:path');
const { Data, NtExecutable, NtExecutableResource, Resource } = require('resedit');
const sharp = require('sharp');

const product = 'ZMZAI Code';
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];

async function windowsIcon() {
  const icon = new Data.IconFile();
  const source = join(__dirname, '../assets/icon-mac.png');
  for (const size of sizes) {
    const png = await sharp(source).resize(size, size).ensureAlpha().png().toBuffer();
    icon.icons.push({ data: Data.RawIconItem.from(png, size, size, 32) });
  }
  return Buffer.from(icon.generate());
}

// The four numeric Windows fields are WORDs. Keep the full RC tag in the
// display strings while using the last numeric field for the RC number.
function fileVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/.exec(version);
  if (!match || match.slice(1).some(n => Number(n) > 65535)) throw Error('无效的 Windows 文件版本 ' + version);
  return [match[1], match[2], match[3], match[4] || 0].join('.');
}

function brandExecutable(input, icon, version) {
  const exe = NtExecutable.from(input);
  const resources = NtExecutableResource.from(exe);
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
  const versions = Resource.VersionInfo.fromEntries(resources.entries);
  if (!groups.length || !versions.length) throw Error('Electron 缺少图标或版本资源');
  const items = Data.IconFile.from(icon).icons.map(item => item.data);
  for (const group of groups)
    Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, items);
  const numeric = fileVersion(version);
  for (const info of versions) {
    info.setFileVersion(numeric);
    info.setProductVersion(numeric);
    for (const language of info.getAllLanguagesForStringValues()) {
      info.setStringValues(language, {
        CompanyName: 'ZMZAI', FileDescription: product, ProductName: product,
        InternalName: product, OriginalFilename: product + '.exe',
        FileVersion: version, ProductVersion: version,
      });
    }
    info.outputToResourceEntries(resources.entries);
  }
  resources.outputResource(exe);
  return Buffer.from(exe.generate());
}

// Verify the actual icon data for each size, not just the filename or a
// version string. A leftover 16/32px Electron frame can still show in Explorer.
function verifyBrand(input, icon, version, setup = false) {
  const exe = NtExecutable.from(input);
  const { entries } = NtExecutableResource.from(exe);
  const groups = Resource.IconGroupEntry.fromEntries(entries);
  const expected = Data.IconFile.from(icon).icons.map(item => item.data);
  if (!groups.length || expected.length !== sizes.length) throw Error('Windows 缺少品牌图标');
  for (const group of groups) {
    if (group.icons.length !== sizes.length) throw Error('Windows 图标尺寸不完整');
    for (const size of sizes) {
      const frame = group.icons.find(i => (i.width || 256) === size && (i.height || 256) === size);
      const entry = entries.find(e => e.type === 3 && e.lang === group.lang && e.id === frame?.iconID);
      const source = expected.find(i => i.width === size && i.height === size);
      if (!entry || !source || !Buffer.from(entry.bin).equals(Buffer.from(source.bin)))
        throw Error('Windows 图标与品牌原图不一致 ' + size + 'px');
    }
  }
  const versions = Resource.VersionInfo.fromEntries(entries);
  if (!versions.length) throw Error('Windows 缺少版本信息');
  for (const info of versions) {
    const languages = info.getAllLanguagesForStringValues();
    if (!languages.length) throw Error('Windows 缺少版本字符串');
    for (const language of languages) {
      const v = info.getStringValues(language);
      if (v.ProductName !== product || v.CompanyName !== 'ZMZAI' ||
          v.ProductVersion !== version || v.FileVersion !== version ||
          (!setup && (v.FileDescription !== product || v.OriginalFilename !== product + '.exe')))
        throw Error('Windows 产品名或版本信息不匹配 ' + version);
    }
  }
}
module.exports = { windowsIcon, fileVersion, brandExecutable, verifyBrand };
