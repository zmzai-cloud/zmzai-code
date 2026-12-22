import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { LIVESHARE_RELAY_URL, seedLiveshareRelay } from './liveshare-seed.mjs';

test('全新安装预填固定 Relay，升级时仅纠正默认地址', async t => {
  const home = await mkdtemp(join(tmpdir(), 'zmzai-liveshare-seed-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const path = join(home, 'liveshare', 'owner-shares.json');
  await seedLiveshareRelay(home);
  const seeded = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(seeded.relayUrl, LIVESHARE_RELAY_URL);
  assert.match(seeded.instanceId, /^[\w-]{12}$/);
  assert.equal((await stat(path)).mode & 0o777, 0o600);

  const previous = {
    ...seeded,
    relayUrl: 'https://relay.zmzai.cloud/liveshare',
    shares: [{ shareId: 'existing' }],
    pendingRemovals: [{ shareId: 'pending' }],
  };
  await writeFile(path, JSON.stringify(previous));
  await seedLiveshareRelay(home);
  const upgraded = await readFile(path, 'utf8');
  assert.deepEqual(JSON.parse(upgraded), { ...previous, relayUrl: LIVESHARE_RELAY_URL });
  await seedLiveshareRelay(home);
  assert.equal(await readFile(path, 'utf8'), upgraded);

  await writeFile(path, '{invalid state');
  await seedLiveshareRelay(home);
  assert.equal(await readFile(path, 'utf8'), '{invalid state');
});

test('上游 Host 阻止改址或清空，弹窗地址为只读且构建可重跑', async () => {
  const require = createRequire(import.meta.url);
  const { lockRelayHost, lockRelayDialog } = require('./scripts/liveshare-lockdown.cjs');
  const pkg = '@deepseek-ai/dsh-experimental-liveshare';
  const host = lockRelayHost(await readFile(require.resolve(pkg), 'utf8'));
  const client = lockRelayDialog(await readFile(require.resolve(pkg + '/client'), 'utf8'));
  assert.equal(lockRelayHost(host), host);
  assert.equal(lockRelayDialog(client), client);
  assert.match(client, /value:"https:\/\/code\.zmzai\.cloud\/liveshare\/",readOnly:true/);
  assert.doesNotMatch(client, /title:relayDraft,placeholder:t\(`dialog\.relayUnset`\)/);
  assert.doesNotThrow(() => new Script(client));

  const declaration = host.match(/const selectRelayAddress = \(override\) => \{[^}]*\{\}\);[^}]*\};/)?.[0];
  assert.ok(declaration);
  const select = new Script(`let relayOverride, effectiveRelay; const RemoteError = Error; ${declaration} selectRelayAddress;`)
    .runInNewContext();
  assert.throws(() => select(undefined), /liveshareShares\/relay-locked/);
  assert.throws(() => select('https://relay.zmzai.cloud/liveshare'), /liveshareShares\/relay-locked/);
  assert.doesNotThrow(() => select(LIVESHARE_RELAY_URL));
});
