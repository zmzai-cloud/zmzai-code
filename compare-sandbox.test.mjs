import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { sandboxProfile } from './compare-sandbox.mjs';

test('外层沙箱允许工作区与测试临时目录写入，拒绝其他目录', { skip: process.platform !== 'darwin' }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'compare-sandbox-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'workspace'), runtime = join(root, 'runtime'), outside = join(root, 'outside');
  for (const path of [workspace, runtime, outside]) await mkdir(path);
  const script = `const fs=require('fs');fs.writeFileSync(${JSON.stringify(join(workspace, 'ok'))},'ok');fs.writeFileSync(${JSON.stringify(join(runtime, 'ok'))},'ok');try{fs.writeFileSync(${JSON.stringify(join(outside, 'bad'))},'bad');process.exit(2)}catch(e){if(e.code!=='EPERM'&&e.code!=='EACCES')throw e}`;
  const r = spawnSync('/usr/bin/sandbox-exec', ['-p', sandboxProfile([workspace, runtime]), process.execPath, '-e', script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
