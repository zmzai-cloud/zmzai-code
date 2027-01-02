import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);

test('Windows 安装阶段只暂存锁定的本地依赖，打包前移除压缩包，ZIP 完成后构建同版本 EXE', async t => {
  const lock = require('./package-lock.json');
  const archives = Object.values(lock.packages).filter(p => p.resolved?.startsWith('file:'));
  assert.ok(archives.length);
  let installed, packaged, zipReady = false;
  const installer = t.mock.method(require('./scripts/build-installer.cjs'), 'buildInstaller', async () => {
    assert.ok(zipReady);
  });
  t.mock.getter(require('electron-builder'), 'build', () => async ({ projectDir }) => {
    packaged = archives.filter(p => existsSync(join(projectDir, p.resolved.slice(5))));
    await Promise.resolve();
    zipReady = true;
  });
  t.mock.method(require('node:child_process'), 'execFileSync', (_node, _args, { cwd }) => {
    const dir = join(cwd, 'vendor');
    installed = existsSync(dir) ? readdirSync(dir).sort().map(file => {
      const hash = createHash('sha512').update(readFileSync(join(dir, file))).digest('base64');
      return ['file:vendor/' + file, 'sha512-' + hash];
    }) : [];
  });
  await require('./scripts/build-win.cjs').buildWindows();
  assert.deepEqual(installer.mock.calls.map(call => call.arguments), [[require('./package.json').version]]);
  assert.deepEqual(installed, archives.map(p => [p.resolved, p.integrity]).sort());
  assert.deepEqual(packaged, []);
});

test('Windows 主程序替换图标和版本信息，拒绝残留的 Electron 图标或不一致的产品版本', async () => {
  const { NtExecutable, NtExecutableResource, Resource, Data } = require('resedit');
  const { windowsIcon, brandExecutable, verifyBrand, fileVersion } = require('./scripts/windows-brand.cjs');
  const ico = await windowsIcon();
  const images = Data.IconFile.from(ico).icons.map(item => item.data);
  assert.deepEqual(images.map(i => i.width), [16, 20, 24, 32, 40, 48, 64, 128, 256]);
  const stub = NtExecutable.createEmpty(false, false);
  const resources = NtExecutableResource.from(stub);
  Resource.IconGroupEntry.replaceIconsForResource(resources.entries, 1, 1033, images.slice(0, 1));
  Resource.VersionInfo.create(1033, {}, [{
    lang: 1033, codepage: 1200, values: { ProductName: 'Electron', OriginalFilename: 'electron.exe' },
  }]).outputToResourceEntries(resources.entries);
  resources.outputResource(stub);
  const original = Buffer.from(stub.generate());
  assert.throws(() => verifyBrand(original, ico, '1.3.2'), /图标/);
  const result = brandExecutable(original, ico, '1.4.0-rc.9');
  verifyBrand(result, ico, '1.4.0-rc.9');
  assert.throws(() => verifyBrand(result, ico, '1.4.0-rc.8'), /版本/);
  const changed = Buffer.from(ico);
  changed[changed.length - 1] ^= 1;
  assert.throws(() => verifyBrand(result, changed, '1.4.0-rc.9'), /图标/);
  assert.equal(fileVersion('1.4.0-rc.9'), '1.4.0.9');
  assert.equal(fileVersion('1.3.2'), '1.3.2.0');
  assert.throws(() => fileVersion('1.4.0-rc.65536'), /版本/);
  const stable = brandExecutable(result, ico, '1.4.0');
  verifyBrand(stable, ico, '1.4.0');
  const entries = NtExecutableResource.from(NtExecutable.from(stable)).entries;
  const version = Resource.VersionInfo.fromEntries(entries)[0];
  const values = version.getStringValues({ lang: 1033, codepage: 1200 });
  assert.equal(values.ProductName, 'ZMZAI Code');
  assert.equal(values.FileDescription, 'ZMZAI Code');
  assert.equal(values.OriginalFilename, 'ZMZAI Code.exe');
  assert.equal(values.ProductVersion, '1.4.0');
  assert.equal(version.fixedInfo.fileVersionLS, 0);
  assert.equal(entries.filter(e => e.type === 3).length, images.length);
});
