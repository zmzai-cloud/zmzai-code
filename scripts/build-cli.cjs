// 把 zmzai CLI 打成独立可安装的 npm 包（tarball）。
// 独立包让没装 ZMZAI Code 桌面端的机器直接 npm install -g 使用同一账号与模型。
// 依赖闭包交给 npm：声明 @deepseek-ai/dsh 等为 dependencies，安装时自动解析。
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');

// CLI 运行时实际加载的本仓模块（bin/zmzai.mjs → zmzai-cli.mjs 的 import 闭包）。
const MODULES = [
  'zmzai-cli.mjs', 'cli-receipt.mjs', 'zmzai-model.mjs', 'relay-patch.mjs', 'relay-mcp.mjs',
  'blog-gateway.mjs', 'windows-proxy.mjs', 'visual-guidance.mjs', 'blog-web.mjs', 'diagnostics.mjs', 'image-history.mjs',
  'vision.mjs', 'keychain-store.mjs', 'model-settings.mjs', 'muzhi-start.mjs',
  'compare-sandbox.mjs', 'relay-model-refresh.mjs', 'repair-preset.mjs', 'task-projection.mjs',
  'dsh-home.mjs', 'workspace-migration.mjs', 'artifact-share.mjs',
];
const KEYCHAIN_HELPER = 'keychain-helper.swift';

function buildCli({ outDir = path.join(root, 'dist', 'cli'), version, registry } = {}) {
  if (!version) throw Error('请指定 CLI 版本号（与 zmzai-code 同步）');
  outDir = path.resolve(outDir);
  const stage = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'zmzai-cli-pkg-'));
  try {
    fs.mkdirSync(path.join(stage, 'bin'), { recursive: true });
    for (const file of MODULES) fs.copyFileSync(path.join(root, file), path.join(stage, file));
    // Receipt projection is a pure module. The CLI does not run the desktop bridge.
    const receiptFiles = ['receipt.mjs', 'file-scope.mjs'];
    for (const file of receiptFiles) fs.copyFileSync(require.resolve('@zmzai/go-bridge/lib/' + file), path.join(stage, file));
    fs.copyFileSync(path.join(root, 'bin', 'zmzai.mjs'), path.join(stage, 'bin', 'zmzai.mjs'));
    // 钥匙串助手源码随包分发：无预编译二进制时 keychain-store 会回退 /usr/bin/swift。
    fs.mkdirSync(path.join(stage, 'assets'), { recursive: true });
    fs.copyFileSync(path.join(root, KEYCHAIN_HELPER), path.join(stage, KEYCHAIN_HELPER));
    fs.copyFileSync(path.join(root, 'assets', 'zmzai-logo.png'), path.join(stage, 'assets', 'zmzai-logo.png'));
    const main = require(path.join(root, 'package.json'));
    fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({
      name: '@zmzai/cli',
      version,
      description: 'ZMZAI Code headless CLI：同一账号与模型配置的命令行入口，无需安装桌面端',
      type: 'module',
      bin: { zmzai: 'bin/zmzai.mjs' },
      imports: { '#zmzai/receipt': './receipt.mjs' },
      engines: main.engines,
      // 闭包交给 npm。@deepseek-ai/dsh 是 headless 引擎本体（版本与桌面端一致，
      // 由 build-cli 与 zmzai-code 的 package-lock 保持同步）。
      dependencies: {
        '@deepseek-ai/dsh': main.dependencies['@deepseek-ai/dsh'],
        '@deepseek-ai/dsh-atomic-write': main.dependencies['@deepseek-ai/dsh-atomic-write'],
        undici: main.dependencies.undici,
        yaml: main.dependencies.yaml,
        zod: main.dependencies.zod,
      },
      files: ['bin/', 'assets/', KEYCHAIN_HELPER, ...receiptFiles, ...MODULES],
    }, null, 2) + '\n');
    fs.writeFileSync(path.join(stage, 'README.md'), [
      '# zmzai CLI',
      '',
      'ZMZAI Code 的命令行入口：同一账号、同一份模型配置，无需安装或打开桌面端。',
      '',
      '```sh',
      'npm install -g @zmzai/cli',
      'zmzai login    # 浏览器登录，会话存系统钥匙串（macOS）',
      'zmzai status   # 检查登录与模型配置',
      'echo 任务 | zmzai run          # NDJSON 事件流',
      'zmzai exec "一句话任务"        # 只输出最终文本',
      'zmzai receipt --latest          # 当前工作区最近已结束的一轮',
      'zmzai receipt --latest --json   # 包含 sessionId、测试记录、涉及文件和耗时',
      'zmzai receipt <会话ID> --draft   # 只打印可用的复跑草稿',
      'zmzai migration list           # 列出 DSH 0.4 升级前的本地快照',
      'zmzai migration verify <快照目录>',
      'zmzai migration restore <快照目录> <新目录>   # 仅恢复升级前的数据，拒绝覆盖',
      'zmzai logout',
      '```',
      '',
      '详细用法与折页（Zheye）等本地应用的接入说明见 ZMZAI Code 文档。',
      '',
    ].join('\n'));
    fs.mkdirSync(outDir, { recursive: true });
    const result = execFileSync('npm', ['pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', outDir,
      ...(registry ? ['--registry', registry] : [])], { cwd: stage, encoding: 'utf8' });
    const [{ filename }] = JSON.parse(result);
    return { tarball: path.join(outDir, path.basename(filename)) };
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const version = process.argv[2];
  if (!version || version.startsWith('-')) {
    console.error('用法：node scripts/build-cli.cjs <版本号> [输出目录]');
    process.exitCode = 2;
  } else {
    const { tarball } = buildCli({ version, outDir: process.argv[3] });
    console.log('已打包 ' + tarball);
  }
}
module.exports = { buildCli, MODULES };
