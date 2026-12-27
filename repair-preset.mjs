import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';

// Keep the pinned workbench's project instructions, plan policy, and
// compaction rules. Never evaluate its !!js expressions in the desktop host.
const standard = new URL('./node_modules/@deepseek-ai/dsh-web-app/presets/standard.patch.yml', import.meta.url);

export async function repairPreset(platform = process.platform) {
  const rows = parse(await readFile(standard, 'utf8'), {
    customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: () => null }],
  });
  const { plugins } = rows[0].insert.find(entry => entry.id === 'preset-standard').config;
  const shell = platform === 'win32' ? 'tool-pwsh' : 'tool-bash';
  const selected = [
    'persona', 'agent-instructions', 'time-context', shell, 'tool-fs', 'tool-fs-search',
    'tool-jobs', 'planning', 'compaction', 'tool-ask-user',
  ].map(id => {
    const plugin = plugins.find(entry => entry.id === id);
    if (!plugin) throw Error('工作台缺少修复工具 ' + id);
    if (id === shell) delete plugin.disabled;
    if (id === 'tool-fs') plugin.config = { ...plugin.config, readLimit: 240, readMaxBytes: 16384 };
    if (id === 'tool-fs-search') plugin.config.grepMaxMatches = 40;
    return plugin;
  });
  return {
    id: 'preset-zmzai-repair', name: '@deepseek-ai/dsh-agent-preset',
    config: {
      id: 'zmzai-repair', name: '专注修复', order: 1.5,
      description: '适合修复本地失败测试。按需读取代码，保留文件、搜索和终端工具。',
      plugins: selected,
    },
  };
}
