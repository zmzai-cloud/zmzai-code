# zmzai CLI 设计（第一步：headless 转发；第二步：zmzai login 自举；第三步：安装器分发 shim）

日期：2026-12-26
状态：三步均已实现并验收。

## 背景与动机

折页（zheye）的本地 AI 通道此前通过 spawn `/Applications/ZMZAI Code.app`（Electron 二进制 + `ELECTRON_RUN_AS_NODE=1`）运行内嵌的 DSH headless CLI。这造成两个问题：

1. 折页 AI 功能硬依赖桌面 App 安装；
2. 启动链路把 Electron 二进制当 node 解释器用，脆弱且难以独立分发。

Spike 验证（2026-12-26）：纯 node v26 直接运行 App 内嵌的 `@deepseek-ai/dsh/lib/bin.js`，`--profile headless --patch ... --json` 全链路可用，凭据（`.credentials.yaml`）与模型补丁（`model-accounts/<hash>/cordis.patch.yml`）照常生效。DSH 本体是纯 Node 包，不需要 Electron。

## 目标 / 非目标 / 反目标

- 目标：一个不依赖 Electron/桌面 App 的 `zmzai` CLI 入口，复用同一账号与模型配置；折页优先走 CLI。
- 非目标（第一步）：独立登录自举（`zmzai login`）、npm 独立发包、SEA 单文件二进制。
- 反目标：复制 muzhi-start 的登录/patch 生成逻辑（漂移风险）；把 Relay 网关搬进 CLI（headless 直连即可）。

## 方案选择

| 方案 | 结论 |
|---|---|
| A. zmzai-dsh 仓库内加 CLI 入口（选定） | 登录/模型配置留在原仓库抽共享，CLI 随包发布，版本同步 |
| B. 独立 npm 包 | 登录、patch 逻辑跨仓库复制，易漂移，否决 |
| C. node SEA 自包含二进制 | DSH 依赖树大，构建签名成本高，否决 |

## 实现（第一步）

新增（zmzai-dsh 仓库）：

- `bin/zmzai.mjs`：PATH 启动壳。按符号链接真实位置解析安装树，import `zmzai-cli.mjs`。npm `bin` 字段与 electron-builder `files` 均已登记。
- `zmzai-cli.mjs`：`status` / `run` / `exec` / `help` / `--version`。`run` 从 stdin 读任务、stdout 逐行转发 NDJSON 事件流（`session/status/thinking/text/final`）；`exec` 只输出 final 文本。spawn `node_modules/@deepseek-ai/dsh/lib/bin.js --profile headless --patch <cli-headless> --patch <model> --json`，env 注入 `DSH_HOME`。
- `zmzai-model.mjs`：模型补丁发现——`model-accounts/*/cordis.patch.yml` 按 mtime 取最新且含有效 `agent-default-model` 行；`ZMZAI_MODEL_PATCH` 显式覆盖。解析兼容 model-settings.mjs 产出的单行 YAML 流式花括号（键值可省引号）。
- headless 补丁（`<home>/cli-headless.patch.yml`，0600）：启用 credentials/authorization/deepseek-account，**禁用 zmzai-go**（桌面插件在 CLI 场景只会产生 stderr 噪音），locale zh。
- `zmzai-cli.test.mjs`：7 项单测（fake DSH bin 断言 spawn 参数/环境/stdin、事件与 final 回调、error/静默非零退出、main 分发、启动壳 symlink 解析、补丁发现与 mtime 排序、0600 权限）。

修改（折页仓库）：

- `src-tauri/src/local_ai.rs`：`find_zmzai_cli` 查找顺序 `ZHEYE_ZMZAI_CLI` → `~/.zmzai/bin/zmzai` → `PATH`；命中即 CLI 模式（`zmzai run --cwd <work-dir>`，模型补丁与 headless 补丁由 CLI 自己合成），未命中回退原 Electron-as-node 链路。新增单测覆盖 override 与目录拒绝路径；`live_headless_smoke` 的 ignore 说明同步更新。
- 文档：`docs/PROGRESS.md` 新增 2026-12-26 小节；`README.md` 问答条目改为「Code 或 zmzai CLI，两者都在时优先 CLI」；zmzai-dsh `docs/usage.md` 新增「zmzai 命令行」小节。

## 关键决策记录

- **登录态不做只读复刻**：CLI 只发现/消费桌面端（或第二步 login）写好的补丁与凭据，不在第一步碰 PKCE。凭据 0600、账号目录按 sha256(origin, id) 隔离的既有结构不变。
- **凭据行 disabled:false** 与折页原 `local-ai-headless.patch.yml` 完全一致，语义不变。
- **Node 版本**：DSH 引擎范围 `^24.22.3 || >=26.13.1`；本机 PATH node v20 跑不动，需 `/opt/homebrew/bin/node`（v26）。发布时随安装树自带 node（Electron 桌面已如此）或写明 Node 要求。
- **事件流格式**：与折页 `local_ai.rs` 解析的 NDJSON 完全同构（text/final/error），折页侧零解析改动。

## 验收记录（2026-12-26）

- zmzai-dsh：`node --test zmzai-cli.test.mjs` 7/7 通过；全仓 `node --test *.test.mjs` 除一项**先于本次改动即失败**的 ZMZAI Go 测试（stash 验证确认与本工作无关）外全部通过。
- 折页：`cargo fmt --check`、`cargo clippy --workspace --all-targets -- -D warnings`、`cargo test --workspace`（86+1 ignored）全绿；`tsc --noEmit` 通过。
- **端到端**：`ZHEYE_ZMZAI_CLI` 指向 `zmzai` 包装脚本后，`cargo test live_headless_smoke -- --ignored` 经 CLI 真模型调用 2.58s 通过；`zmzai status` 正确显示 `yd2/glm-5.3`。

## 第二步（已实现）：zmzai login 自举与会话模式

### 关键发现（推翻原计划的一处）

原计划「直接用保存的账号补丁」。实测发现保存补丁里 `zmzai-relay` 的 `baseURL` 指向桌面网关的**临时端口**（`http://127.0.0.1:<ephemeral>/relay`），只有桌面 App 运行时存活；且 `ZMZAI_RELAY_API_KEY`（网关能力令牌）是每次启动随机生成的，不落盘。纯 CLI 直连 Relay 需要 cookie——cookie 在 macOS 钥匙串里，keychain-store 纯 node 可用（已实测）。因此会话模式照搬桌面架构：**每次运行起临时本地网关**，恢复会话后生成一次性运行补丁。

### 实现

- `relay-patch.mjs`（新）：模型目录→patch 行的组装从 `muzhi-start.startDsh` 抽出（`rows` 前段 + `tail` 禁用行段，`extraPatch`/go 桥/browserPicker 插中间）。桌面与 CLI 共用，永不漂移；`defaultEffort`/`relayLimits` 一并随迁。
- `zmzai-cli.mjs`：
  - `createSessionStore`：macOS 钥匙串（`keychain-store.mjs`），Windows / `ZMZAI_SESSION_EPHEMERAL=1` 不落盘（与桌面规则一致）。
  - `createRunSession`：起网关 → `restore()` → `gateway.profile()` → `accountSettings` → `relayPatchRows` 生成一次性补丁 `model-accounts/<key>/cli-run-<pid>.patch.yml`（0600，credentials 行指向账号凭据）。返回 `{ gateway, runPatch, capability, model }`。
  - `runHeadless` 接受 `session`：env 注入 `ZMZAI_RELAY_API_KEY=<capability>`，结束后 `gateway.close()` + 删除一次性补丁；`session=null` 回退第一步的保存补丁模式。
  - `cliLogin`：`createBlogGateway({ onHttp: createLoginHandler(...) })` + `handler.renew()` 语义的 `/#<token>` 登录链接；`onReady` 回调（测试/脚本用）拿到 `{ url, token, loginUrl }`；`start` 回调里 `accountSettings`（fresh login，legacy-owner 记 unassigned）+ `writeModelSettings` 写账号补丁。已有有效会话时直接复用（`restore().ok` → 不开浏览器）。
  - `cliLogout`：网关 `logout()`（远端 + 钥匙串清理）。
  - `main` 分发 `login`/`logout`；`run`/`exec` 先 `createSession`（失败回退）。
- `package.json`：`bin/zmzai.mjs`、`zmzai-cli.mjs`、`zmzai-model.mjs`、`relay-patch.mjs` 全部进打包清单；`bin.zmzai` 注册。

### 测试与验收

- `zmzai-cli.test.mjs` 15/15：fake DSH bin、事件解析、错误路径、main 分发、补丁发现、`createRunSession` 会话/回退、`runHeadless` 会话参数与清理、`cliLogin`（onReady 驱动真实 POST /login；legacy-owner 规则、账号补丁同构断言）、`cliLogin` 会话复用不开浏览器、`cliLogout` 清钥匙串、`createSessionStore` 平台规则、`relayPatchRows` 与桌面同构断言。测试用 `--test-timeout 20000` 防悬挂；`--test-reporter=tap` 打失败详情（spec reporter 的 diff 序列化在本机有悬挂问题）。
- 全仓 106 tests / 99 pass / 1 fail —— 该 fail 是先于本工作即存在的 ZMZAI Go 测试（stash 验证）。
- 真机端到端：`zmzai status` → `zmzai exec` 走真实钥匙串会话 + 临时网关，模型返回正常；一次性补丁运行后清理；`zmzai logout` 清会话；`zmzai login` 正确打印 `/#<token>` 链接并起网关等待浏览器。

## 第三步（已实现）：安装器分发 shim

### macOS（mac-install.cjs `cliShimCommands`）

- 安装/更新事务**成功落位之后**执行：优先写 `/usr/local/bin/zmzai`（管理员目录，无权限时失败），回退 `~/.zmzai/bin/zmzai`；两处折页 `find_zmzai_cli` 都会查找。rollback 模式删除两处 shim。
- shim 用 **Electron-as-node**（`ELECTRON_RUN_AS_NODE=1 exec "<App>/Contents/MacOS/ZMZAI Code" .../bin/zmzai.mjs`）而不是 `/usr/bin/node`：DSH 引擎要求 `^24.22.3 || >=26.13.1`，系统 node 版本不可控（本机就没有 /usr/bin/node），Electron 二进制自带确定的 node 运行时。
- 关键坑（调试 40 分钟才定位）：POSIX `!` 优先级高于 `&&`。`if ! mkdir … && { … }` 在 mkdir 成功时 `!` 立即把条件判为假、**右侧整组被跳过**（shim 根本不写）。必须写成 `if ! ( mkdir … && { … } ) 2>/dev/null; then …`。
- 测试（`electron/mac-install-cli.source-test.cjs`，3 项）：shim 生成/语法/执行（替换 /usr/local/bin 为临时目录实测完整写入+权限 0755）、rollback 两处删除、install/update 完整脚本 `sh -n` 通过且 shim 写入在 `mv` 落位之后。原有 install-local 集成测试 2 项照常通过。

### Windows（build-win.cjs + assets/zmzai.cmd）

- 便携版无安装事务：构建时把 `assets/zmzai.cmd` 复制到应用根目录（`%~dp0..` 相对自引用，应用移动无需改写），并在 afterPack 校验 `bin/zmzai.mjs` 确实进了包。用户把应用目录加入 PATH 即可。

### 验收（真实链路）

- 手工在 `~/.zmzai/bin/zmzai` 写 shim（Electron-as-node 指向已装 App）：
  `zmzai --version` → 1.1.6；`zmzai exec` 走真实钥匙串会话网关返回「终验完成」。
- 折页 Rust `live_headless_smoke -- --ignored`（**不带任何环境变量**，纯默认发现路径）4-5s 通过 —— find_zmzai_cli → shim → Electron-as-node → CLI → 网关 → 模型，全链路零依赖 ZHEYE_ZMZAI_CLI。
- 全仓 152 tests / 143 pass / 1 fail（既有 ZMZAI Go 失败，与本工作无关）。
