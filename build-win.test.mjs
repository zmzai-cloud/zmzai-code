import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);

test('Windows 安装阶段只暂存锁定的本地依赖，打包前移除压缩包', t => {
  const lock = require('./package-lock.json');
  const archives = Object.values(lock.packages).filter(p => p.resolved?.startsWith('file:'));
  assert.ok(archives.length);
  let installed, packaged;
  t.mock.getter(require('electron-builder'), 'build', () => ({ projectDir }) => {
    packaged = archives.filter(p => existsSync(join(projectDir, p.resolved.slice(5))));
  });
  t.mock.method(require('node:child_process'), 'execFileSync', (_node, _args, { cwd }) => {
    const dir = join(cwd, 'vendor');
    installed = existsSync(dir) ? readdirSync(dir).sort().map(file => {
      const hash = createHash('sha512').update(readFileSync(join(dir, file))).digest('base64');
      return ['file:vendor/' + file, 'sha512-' + hash];
    }) : [];
  });
  require('./scripts/build-win.cjs');
  assert.deepEqual(installed, archives.map(p => [p.resolved, p.integrity]).sort());
  assert.deepEqual(packaged, []);
});
