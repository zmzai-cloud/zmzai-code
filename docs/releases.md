# ZMZAI Code 发布与恢复

```mermaid
flowchart LR
  T[主分支提交与版本标签] --> B[Actions 并行构建<br/>macOS arm64 与 Windows x64]
  B --> V[全新安装、签名和回滚检查]
  V --> A{发布审批}
  A -->|通过| S[签署清单]
  S -->|rc.N| P[GitHub 预发布<br/>手动下载]
  S -->|正式| G[GitHub Latest<br/>EXE、ZIP、签名清单、SHA256SUMS]
  G --> W[官网验签并生成链接]
  G --> C[客户端验签、比较版本]
  C -->|离线| R[保持原版，稍后重试]
  C -->|Windows 新版| Q{用户确认更新并重启}
  Q -->|稍后或关闭| R
  Q -->|确认| X[下载、校验、解压]
  X --> F[复核 Latest、安装包与任务状态]
  C -->|Mac 新版| D[按设置下载，支持断点续传]
  D --> I[正常退出或确认重启]
  I --> F
  F -->|通过| M[备份与替换]
  F -->|失败| R
  M -->|失败或回滚| R
```

## 发布一个版本

1. 在 `RELEASE_NOTES.md` 写中文变更，每行一项，最多 30 项，每项最多 240 字。连同代码一起合入 main。开发目录的 package.json 只用于本地构建。标签决定发布版本，Actions 在临时检出目录写入版本号和验签公钥。
2. 选定通过 CI 的 main 提交。以下为示例，发布前确认版本和提交。不要复用、移动或强推发布标签。

```sh
git fetch origin main --tags
git tag -a zmzai-code-v1.1.0 origin/main -m '发布 ZMZAI Code 1.1.0'
git push origin refs/tags/zmzai-code-v1.1.0
```

3. 在 [发布工作流](https://github.com/zmzai-cloud/zmzai-code/actions/workflows/release.yml) 查看测试、构建与安装演练。核对标签、提交与发布说明后，在 Review deployments 中批准 code-release。未批准不会签发或公开版本。正式版 X.Y.Z 必须大于当前 Latest。预发布加后缀，例如 `zmzai-code-v1.1.0-rc.1`，仅供手工安装，客户端不检查正式通道。两种标签都经过审批。
4. 工作流创建 GitHub Release，上传 macOS ZIP、Windows 安装 EXE 与便携 ZIP、`zmzai-code.json` 和 `SHA256SUMS.txt`。构建与签名任务间使用一天有效的 Actions 临时产物，建议当天审批。过期后重新运行构建。官网使用主分支模板，只从 GitHub Latest 读取已签署版本。无正式版时隐藏安装包入口。首次公开的版本需要手动安装。

## 统一开放和撤回正式版

| 操作 | 入口及效果 |
| --- | --- |
| 暂不开放 | 在 [发布工作流](https://github.com/zmzai-cloud/zmzai-code/actions/workflows/release.yml) 保持 `code-release` 待审批，或拒绝本次发布。官网和两端继续使用原 Latest。 |
| 全量开放 | 在同一处批准正式标签。正式发布成功后，官网和两个客户端读取相同的 Latest 签名清单。预发布不进入该通道。 |
| 撤回某版 | 将 [Releases](https://github.com/zmzai-cloud/zmzai-code/releases) 中上一个可用正式版设为 Latest，重新运行主分支 [官网工作流](https://github.com/zmzai-cloud/zmzai-code/actions/workflows/website.yml)。原标签和附件仍存在。 |

所有 Windows 用户共用这个版本选择。撤回后，安装前复查会拦截已撤回的版本，已安装客户端不会降级。更旧的客户端仍能看到当前 Latest。Windows 1.1.4 及更早版本需先手动换装一次。

Windows 构建会在便携目录根部写入 `zmzai-portable.json`。更新前检查当前和候选目录、安装包摘要及内置公钥。用户确认后才会下载，解压到同卷临时目录，待客户端退出后切换。原目录保留在 `.zmzai-update-*/previous`，替换或启动命令失败时尝试恢复。若启动后才发现异常，可退出客户端后手工恢复旧目录。

## 信任与下载

- [正式发布页](https://github.com/zmzai-cloud/zmzai-code/releases/latest) 是唯一正式分发入口。[客户端清单](https://github.com/zmzai-cloud/zmzai-code/releases/latest/download/zmzai-code.json) 在首次正式发布后可用。每个 macOS 版本只分发一个 `ZMZAI-Code-X.Y.Z-macOS-arm64.zip`，全新安装和升级共用。静态官网服务器只提供网页资源。
- GitHub 环境 code-release 限定 `zmzai-code-v*` 标签，发布审批人为 Ulanxx。Ed25519 私钥只在受保护的环境机密 UPDATE_SIGNING_KEY 中保存，签名步骤单独注入。仓库变量 UPDATE_PUBLIC_KEY 为可公开的 SPKI 验签值。私钥丢失后无法从 GitHub 导出。更换前应先用原密钥签发含新信任根的版本，否则必须手工重装。禁止在工作流或日志打印环境变量。
- 发布清单签署原始 JSON 字节，包含仓库、通道、版本、中文说明、大小、SHA-256 与 SHA-512。客户端验证签名后自己构造固定仓库 URL，拒绝其他来源和降级。重定向最多五次，仅允许 GitHub 发布路径和指定 HTTPS 附件域名。CDN 临时 URL 不落盘。网络错误最多尝试三次。残片保留七天，重启后按实际字节数续传。服务器不支持分段时重新下载。
- macOS 使用 ad-hoc 代码签名检查包内完整性。发布方身份由已安装客户端内的公钥验证。首次安装需从正式仓库获取并核对 SHA-256。此机制不等于 Apple Developer ID 或公证，Gatekeeper 可能阻止首次启动。选择 electron-builder 打包并复用可测试的安装事务，以支持无付费证书时的验签、跨进程续传和本机回滚。
- Mac 用户开启自动更新后启动约五秒首次检查，之后每六小时检查。下载进度显示在应用菜单和 Dock，完成时尝试发送系统通知。选择「检查更新」可看中文说明。关闭自动更新后仍可手动检查、下载和重启。自动下载不会触发退出。重启前先确认没有其他后台命令，客户端会检查活动模型请求和工作台运行标记。普通退出会安装已下载的自动更新。更新不会恢复项目文件。

## 故障处理

- 发布前校验失败时不公开附件。若同标签已有草稿或发布记录，先诊断并使用新版本标签，不覆盖历史附件。官网失败只需重新运行 [Code website](https://github.com/zmzai-cloud/zmzai-code/actions/workflows/website.yml) 的 main 分支。发布任务使用默认令牌时显式触发官网工作流。
- **跨 RC8 版本回退时**，先确认目标应用使用的 DSH 版本。旧版 0.3 无法直接使用升级后的工作区。需[独立恢复升级前的快照](dsh-migration-check.md#如何独立恢复旧版)，切勿让旧版直接打开 0.4 数据目录。
- 发现正式版异常时，可在 GitHub 将上一个可用正式版设为 Latest，再重跑官网工作流。客户端安装前会重新读取清单并拒绝已撤回的缓存。已安装新版的用户可手动回滚，随后默认关闭自动更新。修复请使用更高版本号。
- 更新先在同卷临时目录复核 ZIP、签名、应用标识和版本，再备份并替换。落位失败恢复原应用。若新版本已安装但无法启动，用 Finder 打开 `~/Library/Application Support/zmzai-code-desktop/updates/rollback.noindex/`，将 previous.zip 解压到临时目录，检查应用签名，退出应用后备份并手动换回，或通过 GitHub 下载已验证版本。诊断日志在同一用户数据目录的 logs/update-install.log。
- 新增平台时需同时增加独立构建与实机验收、受信签名与安装策略、清单平台条目和官网入口。Windows x64 两种包均未做 Authenticode 签名。首次下载核对 SHA-256，后续仅在用户确认后更新，退出后需重新登录。

## 双平台构建

每次应用 CI、手动运行检查和标签发布都共用 ci.yml。两个平台使用同一提交、版本号和验签公钥。macOS 构建 arm64，Windows 构建 x64。两者都需要在原生系统中通过验收，缺包或校验失败就停止发布。

- `npm ci` 后用 `npm run build:win` 同时生成 `ZMZAI-Code-X.Y.Z-Windows-x64.zip` 和 `ZMZAI-Code-X.Y.Z-Windows-x64-Setup.exe`。构建使用 electron-builder 校验过的 NSIS 工具链。EXE 内嵌同一份 ZIP，安装时离线解压到当前用户的应用目录。
- 安装程序在 `%LOCALAPPDATA%\Programs\ZMZAI Code` 放置卸载器，实际程序位于其 `app` 子目录。在线升级仅替换该子目录。卸载保留用户资料和已有升级备份。参见[安装与换装](usage.md#windows-安装和更新)。
- 签名清单保持 schema 1。`platforms.win32-x64` 始终是 ZIP，`installers.win32-x64` 单列 EXE。官网核对两者，回滚到无安装器的历史版本时隐藏 EXE。
- 在隔离的 Windows 账户先跑 `node scripts/verify-win.cjs "$BUILD_TAG"`。再用 PowerShell 运行 `./scripts/verify-installer.ps1 -Version 1.3.2-rc.1`，换成候选包的实际版本。遇到现有安装或同名快捷方式时停止，防止覆盖。CI 会从 EXE 安装目录再次验证工作台、登录页与更新兼容性。

## 隔离验证

在 macOS arm64 上使用 Node.js（`^24.22.3 || >=26.13.1`）、Xcode 命令行工具和 Chrome。以下测试用临时数据目录和模拟服务，不替换“应用程序”中的客户端。

升级 Harness 或 Electron 后，须用打包后的可执行文件验证工作台启动。登录页不会加载 Harness 的原生模块。Harness 0.3.0-rc.2 使用的 `node-addon-require-builtin` 0.1.10 支持 Electron 44.11.5，在 44.12.2 下启动失败。保留 `@deepseek-ai/dsh-host-webserver` 和 `@deepseek-ai/dsh-session-data` 直接依赖，避免打包时遗漏 Web 服务依赖和会话模块。Mac 和 Windows 验收脚本都会运行 `scripts/packaged-harness.mjs`。

```sh
npm ci
npm test
npm run test:web
npm run build:mac -- --publish never
PACKAGED_UPDATE_ZIP="dist/ZMZAI-Code-$(node -p 'require("./package.json").version')-macOS-arm64.zip" \
  PACKAGED_SMOKE=1 node --test --test-name-pattern='真机安装包' electron/updater.source-test.cjs
python3 website/scripts/check-release.py
```
