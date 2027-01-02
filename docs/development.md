# 开发与验证

1.4.0 的云崽功能见[产品范围与交互边界](1.4.0-scope-and-acceptance.md)、[养成数值与图鉴](1.4.0-yunzai-growth.md)、[视觉与小屋设计](1.4.0-yunzai-design.md)和 [RC1–RC5 验收清单](1.4.0-rc-plan.md)。运行 `node scripts/verify-yunzai-studio.cjs` 验证伙伴工坊，运行 `npm run test:yunzai` 和 `npm run test:yunzai-creation` 验证桌面流程和会话创作。两项桌面验证都使用临时档案和本地模拟服务。

1.3.0 的交付边界和验收编号见[功能范围与验收标准](1.3.0-scope-and-acceptance.md)。各候选版本的开发顺序、演示场景与通过条件见[RC1–RC6 开发计划](1.3.0-rc-plan.md)。

运行 `node scripts/dsh-watch.mjs` 可只读查询 DSH 版本、GitHub 发布记录、两种讨论榜单和重点跟进帖。需要能访问公共 npm 仓库，并已登录 GitHub CLI。参见[上游变更与验证记录](dsh-followup-2026-12-27.md)。

## 环境要求

需要 macOS、Swift 编译器和 Chrome。开发推荐 Node.js 24.24.0，支持范围为 `^24.22.3 || >=26.13.1`。打包后使用应用无需单独安装 Swift。

## 常用命令

RC4 默认开启真实推荐。使用本人账号体验前可在「设置 → 对话」关闭。常规测试与 `test:conversation` 使用临时环境和固定回复，不走付费评测。

真实评测脚本 `scripts/evaluate-replies.mjs` 仅在已明确授权额度时运行。参数为 `--live <本地记录路径> [1-51]`，数量为题号上限。前 50 条使用默认模型，最后一条使用备选模型。只使用[固定虚构任务](../scripts/reply-samples.mjs)和当前 Mac 登录会话，按题号先登记再调用，不重试，不在仓库中保存原始账单或请求标识。

```sh
npm ci
npm test
npm run test:web
npm run test:conversation
npm start
npm run desktop
npm run build:mac -- --publish never
node scripts/packaged-smoke.cjs
```

图表与推荐回复专项验证使用临时工作区、本地 SSE 和 Chrome。设置 `ZMZAI_PREVIEW_SHOTS` 保存界面截图，`ZMZAI_GRAPH_PERF=1` 追加普通与复杂图各 20 次测量。复验 Mac 预览包内的 DSH 与客户端资源时，将 `ZMZAI_TEST_APP_ROOT` 指向应用内的 `Contents/Resources/app`，运行 `node scripts/verify-conversation.mjs`。该检查不启动正式账号或真实模型。

Web 和桌面开发入口会预处理已安装的客户端资源。运行 `npm ci` 可恢复依赖。应用使用独立的数据目录，开发和测试可以通过 `ZMZAI_DSH_HOME`、`ZMZAI_DESKTOP_HOME`、`ZMZAI_WORKSPACE` 指定隔离目录。设置 `ZMZAI_SESSION_EPHEMERAL=1` 可跳过钥匙串读写。不要把带本机令牌的网址复制到公开记录。

## 失败测试修复评测

运行 `node scripts/benchmark.mjs` 可离线检查三组样本。工作台模拟、真实 Relay 对比和计时口径见[修复失败测试评测](evaluation-task-receipts.md)。

## 跨端验收

共享解析函数来自固定版本的 `@zmzai/go-bridge/lib/receipt.mjs`。桌面在构建时嵌入函数，手机从已配对的桌面接收摘要，独立 CLI 在打包时复制同一个模块。修改解析逻辑后请在 Go 仓库重新打包桥接插件，并同步本仓库的 vendor 包、依赖和锁文件。

```sh
node scripts/prepare-web.cjs
node --test scripts/build-cli.test.mjs
node scripts/build-cli.cjs 1.2.3-rc.9
if [ -f ../zmzai-go/web/renderer/package-lock.json ]; then
  npm ci --prefix ../zmzai-go/web/renderer --ignore-scripts
fi
node ../zmzai-go/web/build.mjs
ZMZAI_CODE_ROOT="$PWD" node ../zmzai-go/verify-bridge.mjs
ZMZAI_CODE_ROOT="$PWD" node ../zmzai-go/verify-receipts.mjs
```

跨端脚本使用两个临时项目、本机模拟账号与模型、真实 DSH 和 Chrome。需先在 Go 的 server 目录安装依赖。通过 `RECEIPT_SHOTS` 指定本地目录可保存任务中心与手机验收卡截图。

新版 Go 网页单独安装构建时使用的 Mermaid。旧版网页缺少该目录时跳过。版本组合、手机图表、草稿和双平台成品复验见 [RC6 验收](evaluation-1.3.0-rc.6.md)。

1.2.3 使用 DSH `0.4.0-rc.1` 和 Go 桥接 `0.1.17`。在本机 Chrome 以临时项目和模拟模型复测。以下脚本也可以检查解压包，见 [RC10 验收](evaluation-1.2.3-rc.10.md)。

```sh
node scripts/verify-session-search.mjs
node scripts/verify-history-scale.mjs --sessions 240 --compare-warmup
node scripts/verify-long-session.mjs --turns 56 --rounds 3
```

全文搜索复用原生侧栏、快捷键状态和索引。`scripts/prepare-web.cjs` 会通过 `scripts/history-jump.cjs` 把索引的事件序号带到会话搜索结果，工作台按序号与消息类型定位。升级 DSH 时要复测任务中心带词、同名项目、归档、重启后检索早期消息和用户操作取消。跑浏览器长测时使用独立构建目录，避免并发重写前端。

桌面收藏和手机收藏都调用工作区原生置顶接口。手机分页使用已见会话 ID 排除已展示的命中。手机通过已连接电脑的 `session-search` 能力搜索。桥接直接调用 DSH 的 `sessionSearch.search`，限定标题和问答，保留事件序号。跨端脚本验证点击旧结果后才请求目标消息。详见[历史规模检查](history-scale-check.md)。

验收卡仅在有工具调用或重试时挂载，展开详情才订阅工作区目录。桌面和手机共用桥接包的 `lib/file-scope.mjs`，CLI 打包时同时复制该模块和回执模块。

RC8 使用 DSH `0.4.0-rc.1` 和 Go 桥接 `0.1.13`。运行 `node scripts/verify-dsh-migration.mjs /path/to/rc7 /path/to/rc8` 检查多目录、旧会话续聊和从快照恢复。两个路径可以用解压的 Mac 应用内的 `Contents/Resources/app`。详见[RC8 验收](evaluation-1.2.3-rc.8.md)。

升级 DSH 时检查 `runtime-peers.test.mjs` 和打包后的 `auditPeerClosure`。会话搜索包必须列为直接依赖，否则 Electron 收集不到。浏览器目录选择器使用上游内部初始化语句，更新后用 `browser-picker.test.mjs` 和跨端脚本实际添加目录。Windows 暂存按依赖路径带入本地 tgz，装好依赖后删除归档。

队列联调沿用 RC7 场景。先验证重连、撤回和停止后继续，再核对跨项目排序、重启保留待办、暂停与手动继续。参见[RC7 本地验收](evaluation-1.2.3-rc.7.md)和[RC6 撤回测试](evaluation-1.2.3-rc.6.md)。DSH 升级前另查[工作区迁移](dsh-migration-check.md)和[长会话实测](long-session-check.md)。

任务通知的桌面设置、后台判断、延迟与注销清理由 `node --test task-alerts.test.mjs` 和 `npm run test:web` 验证。跨端脚本核对桌面事件与手机推送是否定位到同一条会话。另运行 `node ../zmzai-go/verify-push.mjs` 测试 Chrome 冻结页面时的 Service Worker。自动化使用模拟推送端点，系统通知权限和公网送达需另行真机确认。

`task-projection.mjs` 在桌面 DSH 注册 `zmzaiTask` 会话摘要。只保留本轮状态、标题、交付文件数与版本、轮次。未打开的旧会话沿用现有缓存，打开后由 DSH 重放。工具事件只在进程内用于核对，检查点恢复时丢失本轮开头会降级为待核对。两个入口均通过桥接包中的 `lib/task-center.mjs` 处理优先级。新增状态时可运行 `node --test task-center.test.mjs task-projection.test.mjs` 和 Go 的 Web 测试。

## 真机升级测试

真机升级测试在临时目录用指定的 ZIP 演练，重定向网络和最后的系统打开命令，避免更换本机已安装应用。

```sh
PACKAGED_UPDATE_ZIP=dist/ZMZAI-Code-<版本>-macOS-arm64.zip \
PACKAGED_SMOKE=1 node --test --test-name-pattern='真机安装包' electron/updater.source-test.cjs
```

## 发布维护

参见[发布、下载、更新与回滚操作手册](releases.md)。标签触发 GitHub Actions，审批通过后发布。官网和客户端使用 GitHub Releases 的同一份签名清单和安装包。
