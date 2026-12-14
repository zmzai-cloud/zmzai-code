import { execFileSync as run } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { parseTag } from './release.mjs';
import { installLocal } from '../install-local.mjs';

const { version, name } = parseTag(process.argv[2]);
const dir = mkdtempSync(join(tmpdir(), 'zmzai-code-install-'));
const target = join(dir, 'ZMZAI Code.app');
try {
  await installLocal({source:join('dist',name), target, profile:join(dir,'profile'), version});
  const read = file => JSON.parse(readFileSync(join(target,'Contents/Resources/app',file),'utf8'));
  const pkg = read('package.json');
  assert.equal(pkg.name,'zmzai-code');
  assert.equal(pkg.version,version);
  assert.ok(process.env.UPDATE_PUBLIC_KEY);
  assert.equal(pkg.updatePublicKey,process.env.UPDATE_PUBLIC_KEY);
  assert.equal(run('/usr/bin/lipo',['-archs',join(target,'Contents/MacOS/ZMZAI Code')],{encoding:'utf8'}).trim(),'arm64');
  run('/usr/bin/codesign',['--verify','--deep','--strict',target]);
  console.log('隔离全新安装、版本、签名、公钥、架构通过', version);
} finally { rmSync(dir,{recursive:true,force:true}); }
