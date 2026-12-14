# ZMZAI Code

中文桌面编程工作台。通过 ZMZAI 账号登录，使用现有 Relay 模型，在项目目录里读代码、改文件、查看差异和运行测试。

[下载 macOS Apple Silicon 版](https://github.com/zmzai-cloud/zmzai-code/releases/tag/zmzai-code-v1.0.0) · [使用指南](https://lectern.zmzai.cloud/features.html) · [四轮项目验证](docs/evaluation-1.0.0.md) · [官网维护](website/README.md) · [反馈问题](https://github.com/zmzai-cloud/zmzai-code/issues)

**当前构建为 ad-hoc 调试版，尚未通过 Apple Developer ID 签名和公证。** 仅验证了 Apple Silicon Mac。macOS 可能阻止首次打开。下载前请确认来源，解压前可将 ZIP 的 SHA-256 与发布页核对。

## 开始使用

1. 从 1.0.1 起，解压后将 `ZMZAI Code.app` 拖入「应用程序」。从旧版切换时请先退出旧应用，手动换装一次，避免两个程序共用数据目录。
2. 登录 ZMZAI 账号。会话存放在系统钥匙串，应用不保存密码。使用「账户与用量」查看可用余额和请求数，费用以 Relay 账单为准。
3. 打开自己的项目，或使用 `~/ZMZAI Code/default-workspace`。升级会保留旧文件和原项目的路径，不导入旧产品的历史会话。
4. 可先发「阅读这个项目，列出入口和测试命令，先别改文件」。发送前核对模型、推理强度和访问模式。支持该档位的 GLM 5.3 与 Flash 新会话初始使用「最小」，需要时从输入框切换。
5. 运行中登录过期会弹出登录窗口。重新登录后，核对已经完成的修改，再继续任务。关闭了登录窗口时，可从「账户与用量」重新打开。独立 Web 模式会在启动终端打印新的本机登录入口。

模型流连续 75 秒无响应时中止该次等待，可重试的错误最多自动重试一次。点击停止会取消向 Relay 发出的请求。操作已写入磁盘的修改或已启动的后台作业时，先检查差异和任务状态。测试统计取自可识别的前台 Node 测试输出，验收时建议独立复跑。

## 更新和回滚

默认自动检查、下载更新，退出时验证并安装。可在应用菜单关闭「自动更新」，也可以手动「检查更新」后选择「重启并更新」。安装前再次核对线上清单、文件长度和 SHA-512。断网或版本撤回时跳过安装。

首次全新安装没有回滚点。更新后只在应用数据目录的 `updates/rollback.noindex/previous.zip` 保留一个上版归档。选择「回滚上一版本」会在退出后验证并恢复应用，成功后移除该归档，并暂停自动更新。若回滚到没有开关的旧版，请从发布页重新下载安装。回滚不会撤销项目改动。

## 开发与验证

需要 macOS、Node.js 24.9 或更新版本、Swift 编译器和 Chrome。打包后使用应用无需单独安装 Swift。

```sh
npm ci
npm test
npm run test:web
npm start
npm run desktop
npm run build:mac -- --publish never
node scripts/packaged-smoke.cjs
```

Web 和桌面开发入口会预处理已安装的客户端资源。运行 `npm ci` 可恢复依赖。应用使用独立的数据目录，开发和测试可以通过 `ZMZAI_DSH_HOME`、`ZMZAI_DESKTOP_HOME`、`ZMZAI_WORKSPACE` 指定隔离目录。设置 `ZMZAI_SESSION_EPHEMERAL=1` 可跳过钥匙串读写。不要把带本机令牌的网址复制到公开记录。

真机升级测试在临时目录用指定的 ZIP 演练，重定向网络和最后的系统打开命令，避免更换本机已安装应用。

```sh
PACKAGED_UPDATE_ZIP=dist/ZMZAI-Code-1.0.1-macOS-arm64.zip \
PACKAGED_SMOKE=1 node --test --test-name-pattern='真机安装包' electron/updater.source-test.cjs
```

## 发布维护

通过 `ZMZAI_RELEASE_CONFIG` 指定本机 OSS 配置文件，默认沿用相邻旧项目的配置。不要将凭据写入仓库。确认安装和回滚通过后，先上传并回读独立品牌下载包，再发布新版更新清单。清单维护应串行进行。

```sh
node scripts/publish-debug.mjs download --debug
node scripts/publish-debug.mjs publish --debug
node scripts/publish-debug.mjs rollback <备份对象键> <当前版本> --debug
node scripts/publish-debug.mjs withdraw <当前版本> --debug
```

新版清单和下载共用 `releases/zmzai-code` 中的同一份 ZIP。新版清单发布前，检查更新可能显示服务暂不可用。撤回版本时还需同步调整官网和 GitHub 下载入口。已安装的用户可从本机菜单回滚。旧版客户端可能仍会安装已缓存的更新。历史稳定更新通道保持独立。

macOS 自动更新可复用上一次自动安装的 ZIP。发布时保留同名的 `.zip.blockmap` 文件，发布脚本会在切换清单前上传并核对分块索引。客户端在启动清理时仅保留当前版本的 ZIP，沿用七天过期规则。首次安装、索引缺失、分段请求不受支持或重建校验失败时使用完整包。两种下载方式都需要通过整包 SHA-512 校验。

## 开源说明

本项目使用 DeepSeek Harness 等开源组件，相关许可和版权声明以各依赖包附带的文件为准。历史实现保留在 [legacy-lectern](https://github.com/zmzai-cloud/zmzai-code/tree/legacy-lectern) 分支。
