# ZMZAI Code

中文桌面编程工作台。通过 ZMZAI 账号登录，使用现有 Relay 模型，在项目目录里读代码、改文件、查看差异和运行测试。

[下载 macOS arm64 和 Windows x64 版](https://github.com/zmzai-cloud/zmzai-code/releases) · [使用指南](https://code.zmzai.cloud/features.html) · [四轮项目验证](docs/evaluation-1.0.0.md) · [官网维护](website/README.md) · [反馈问题](https://github.com/zmzai-cloud/zmzai-code/issues)

**Windows x64 便携版需完整解压后运行 ZMZAI Code.exe，未签名，手动更新，退出后需重新登录。** 下文介绍 Apple Silicon Mac 版。Mac 版采用 ad-hoc 调试签名，尚未通过 Apple Developer ID 签名和公证。macOS 可能阻止首次打开。下载前请确认来源，解压前可将 ZIP 的 SHA-256 与发布页核对。

## 开始使用

1. 解压后将 `ZMZAI Code.app` 拖入「应用程序」。从旧版切换时请先退出旧应用，手动换装一次，避免两个程序共用数据目录。
2. 选择「通过浏览器登录」，在 [ZMZAI 账号中心](https://auth.zmzai.cloud) 核对账号并确认，也可在客户端输入邮箱和密码。会话存放在系统钥匙串，应用不保存密码。使用「账户与用量」查看可用余额和请求数，费用以 Relay 账单为准。
3. 打开自己的项目，或使用 `~/ZMZAI Code/default-workspace`。升级会保留旧文件和原项目的路径，不导入旧产品的历史会话。
4. 可先发「阅读这个项目，列出入口和测试命令，先别改文件」。发送前核对模型、推理强度和访问模式。支持该档位的 GLM 5.3 与 Flash 新会话初始使用「最小」，需要时从输入框切换。
5. 运行中登录过期会弹出登录窗口。重新登录后，核对已经完成的修改，再继续任务。关闭了登录窗口时，可从「账户与用量」重新打开。独立 Web 模式会在启动终端打印新的本机登录入口。

模型流连续 75 秒无响应时中止该次等待，可重试的错误最多自动重试一次。点击停止会取消向 Relay 发出的请求。操作已写入磁盘的修改或已启动的后台作业时，先检查差异和任务状态。测试统计取自可识别的前台 Node 测试输出，验收时建议独立复跑。

### GLM-5.3 图片输入

当模型列表显示「glm-5.3（Flash 辅助识图）」时，可以直接上传图片，也能从 glm-5.4 切换过来追问上下文中保留的图片。客户端把每张图片和固定识图提示单独发送给 glm-5.3-flash，再将文字记录交给 glm-5.3 回答。图片里的小字和细节可能识别不准，精细分析可直接使用视觉模型。

未缓存的图片会额外产生识图调用和费用。客户端在内存中最多保留 32 条图片识别结果，退出登录或关闭应用后清空。纯文本对话无需识图。若目录没有可用的 Flash 视觉模型，glm-5.3 保持原有能力。若目录已声明 glm-5.3 原生支持图片，则直接传图。

## 更新和回滚

默认自动检查、下载更新，退出时验证并安装。可在应用菜单关闭「自动更新」，也可以手动「检查更新」后选择「重启并更新」。安装前再次核对线上清单、文件长度和 SHA-512。断网或版本撤回时跳过安装。

首次全新安装没有回滚点。更新后只在应用数据目录的 `updates/rollback.noindex/previous.zip` 保留一个上版归档。选择「回滚上一版本」会在退出后验证并恢复应用，成功后移除该归档，并暂停自动更新。若回滚到没有开关的旧版，请从发布页重新下载安装。回滚不会撤销项目改动。

## 开发与验证

需要 macOS、Swift 编译器和 Chrome。开发推荐 Node.js 24.24.0，支持范围为 `^24.22.3 || >=26.13.1`。打包后使用应用无需单独安装 Swift。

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

参见[发布、下载、更新与回滚操作手册](docs/releases.md)。标签触发 GitHub Actions，审批通过后发布。官网和客户端使用 GitHub Releases 的同一份签名清单和安装包。

## 开源说明

本项目使用 DeepSeek 等开源组件，相关许可和版权声明以各依赖包附带的文件为准。

### Relay MCP 工具

登录后，工作台自动发现 Relay 已启用的付费工具。在「账户与用量」查看本次登录的工具调用次数、金额和启动时的单价。每次成功调用独立计费，模型可能在同一轮调用多次。管理员关闭工具或变更单价后旧报价会被拒绝，重启工作台刷新。客户端使用本机网关和当前登录会话，不保存智谱密钥。

基础网页读取仍用本地 web_fetch。只有调用 Relay 工具才产生 MCP 费用。图片链接分析只接收公开 HTTPS 地址，本地附件仍由模型原生能力或 Flash 辅助识图处理，按原有模型用量计费。

### 窗口和账号

macOS 点击红色关闭按钮会隐藏窗口，点击 Dock 图标恢复。Windows 点击关闭按钮会最小化到任务栏。后台任务可继续运行。彻底退出请使用「退出应用」，macOS 也可按 Cmd+Q。

点击左下角账号，选择「退出登录」并确认。请先结束正在运行的任务。退出仅清除客户端登录状态，浏览器保持登录，本机项目和会话记录仍保留在原来的系统用户目录中。
