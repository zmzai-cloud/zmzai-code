import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export function resolveDshHome({ platform = process.platform, homeDir = homedir(), env = process.env } = {}) {
  if (env.ZMZAI_DSH_HOME) return resolve(env.ZMZAI_DSH_HOME);
  if (platform === 'darwin') return join(homeDir, 'Library', 'Application Support', 'zmzai-dsh');
  if (platform === 'win32') return join(env.APPDATA || join(homeDir, 'AppData', 'Roaming'), 'zmzai-dsh');
  return join(env.XDG_DATA_HOME || join(homeDir, '.local', 'share'), 'zmzai-dsh');
}
