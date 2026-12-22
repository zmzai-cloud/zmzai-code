import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveDshHome } from './dsh-home.mjs';

export const LIVESHARE_RELAY_URL = 'https://relay.zmzai.cloud/liveshare';

// The Seed only migrates the default for new shares. Existing share rows and
// credentials still belong to the Relay that issued them.
export async function seedLiveshareRelay(home = resolveDshHome()) {
  const dir = join(home, 'liveshare');
  const file = join(dir, 'owner-shares.json');
  let temporary;
  try {
    const text = await readFile(file, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return '{}';
      throw error;
    });
    const state = JSON.parse(text);
    if (state === null || typeof state !== 'object' || Array.isArray(state)) return;
    if (state.relayUrl === LIVESHARE_RELAY_URL) return;
    state.instanceId ??= randomBytes(9).toString('base64url');
    state.shares ??= [];
    state.pendingRemovals ??= [];
    state.relayUrl = LIVESHARE_RELAY_URL;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    temporary = join(dir, `.owner-shares-seed-${randomUUID()}.json`);
    await writeFile(temporary, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } catch {
    // A bad or unwritable state file must survive startup for recovery.
  } finally {
    if (temporary) await unlink(temporary).catch(() => {});
  }
}
