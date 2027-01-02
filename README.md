<p align="center">
  <img src="website/logo.png" width="64" height="64" alt="ZMZAI Code">
</p>

<h1 align="center">ZMZAI Code</h1>

<p align="center">中文桌面 AI 编程工作台：打开本地项目，用中文交代任务，让它在工作区里读代码、改文件、看差异、跑测试。</p>

<p align="center">
  <a href="README.en.md"><strong>English</strong></a> ·
  <a href="https://code.zmzai.cloud">官网</a> ·
  <a href="https://github.com/zmzai-cloud/zmzai-code/releases">下载</a> ·
  <a href="https://code.zmzai.cloud/features.html">快速上手</a> ·
  <a href="https://code.zmzai.cloud/roadmap.html">常见问题</a> ·
  <a href="https://github.com/zmzai-cloud/zmzai-code/issues">反馈问题</a>
</p>

<p align="center">Apache-2.0 开源 · macOS Apple Silicon · Windows x64</p>

![ZMZAI Code 工作台：在更新管理项目中补充回滚拒绝测试，11 个用例全部通过](website/workbench.png)

## 核心特性

- **中文交代任务，在本地项目里动手**：从「阅读这个项目，先别改文件」开始，也可以直接让它定位问题、修改代码、补测试。工作区里的文件、差异和命令执行都在本机。
- **过程可见，结果可核对**：回复里包含文件差异、命令输出和测试结果；需要授权时由你确认命令和目录，中断后已写入的修改会保留。
- **统一账号与 Relay 模型**：用 ZMZAI 账号登录，选择 Relay 提供的模型和推理强度；在「账户与用量」查看余额、Token 用量和工具调用明细。
- **macOS 与 Windows 桌面端**：原生窗口应用，支持 Apple Silicon Mac 和 Windows x64。会话、项目路径和工作区配置都保存在本机。
- **ZMZAI Go，从手机继续**：手机打开 go.zmzai.cloud 登录同一账号、输入电脑上的配对码，就能查看会话、跟进进度、继续对话、处理授权。模型调用和计费仍在电脑上，手机不接触密钥；远程终端不开放。
- **更新与回滚**：macOS 自动检查、下载并在退出时安装更新，保留上一版回滚点；安装前核对签名清单、文件长度和 SHA-512。

## 1.4.0 桌面伙伴

![云崽工坊的九款精选伙伴](docs/1.4.0-yunzai/studio.png)

在「设置 → 云崽 → 管理云崽」选择伙伴。等你确认时，伙伴会举起问号，打开浮窗可以回到相应的会话。你也可以从助理面板跟进跨项目待办，或用任务获得的星星解锁互动、布置小屋。

工坊支持本地搭配和图片导入。想用自己的描述和参考图创作，可以在会话中输入 `/yunzai`。[创作指南](docs/1.4.0-yunzai-creation.md)介绍了预览、保存和模型用量。日常陪伴不调用模型。

## 图表与推荐回复

![跨项目队列示例。正常完成后自动继续，失败或中断时暂停，确认后再继续](website/diagram-1.3.png)

从任务中心找到旧回答，可以放大 Mermaid 图表、切换手绘白板、复制图片或查看源码。

输入框为空时，回答结束后可能出现一条灰色建议。点击或按 Tab 填入草稿，编辑后手动发送。建议保存在本机。「设置 → 对话」中的「推荐下一条回复」默认开启，生成时会把最近两轮必要文本和相关限制发给所选渠道，未采纳也可能计费。可关闭或更换模型，跨渠道需先确认。

ZMZAI Go 手机端可查看进度、继续对话和处理授权。手机端暂不开放推荐回复，图表请以桌面端为准。详见[图表与推荐回复](docs/usage.md#conversation-13)。

## 与常见 AI 编程工具的差异

| 维度 | ZMZAI Code（开源） | Cursor / Windsurf | 纯终端 Coding Agent |
| :--- | :--- | :--- | :--- |
| **开源协议** | **Apache-2.0 开源可审计** | 闭源商业软件 | 部分开源 |
| **交互与审查** | **独立桌面端：可视化逐处审 Diff + 命令/目录显式授权** | 绑定整套 IDE 分叉 | 终端纯文本输出 |
| **离开电脑继续** | **内置 ZMZAI Go：手机扫码配对查进度、审批授权（密钥留本机）** | 无原生配套 | 需自行配 SSH / 远程套壳 |
| **模型与成本** | 统一 Relay 多模型路由 + 按任务透明展示 Token 与工具调用明细 | 固定月费订阅套餐 | 自行管理各家 Key |

## 实机记录

我们把它用在自己的更新模块上：只允许修改测试文件，禁止联网和发布，让它补一条「回滚目标版本高于当前版本时应被拒绝」的测试。它新增了用例，我们在工作台外重新运行，11 项全部通过。另有四轮真实项目验证记录，见 [docs/evaluation-1.0.0.md](docs/evaluation-1.0.0.md)。

## 下载与安装

安装包统一发布在 [GitHub Releases](https://github.com/zmzai-cloud/zmzai-code/releases)，发布页附有文件大小和 SHA-256 校验值；也可以从[官网下载页](https://code.zmzai.cloud/download.html)获取。

| 平台 | 安装包 | 说明 |
| --- | --- | --- |
| macOS Apple Silicon | `ZMZAI-Code-<版本>-macOS-arm64.zip` | 解压后将 `ZMZAI Code.app` 拖入「应用程序」。当前为 ad-hoc 调试签名，尚未通过 Apple Developer ID 签名和公证，首次打开可能被系统拦截。 |
| Windows x64 安装版 | `ZMZAI-Code-<版本>-Windows-x64-Setup.exe` | 推荐。双击为当前用户安装，自动创建桌面和开始菜单快捷方式，可从系统设置卸载。 |
| Windows x64 便携版 | `ZMZAI-Code-<版本>-Windows-x64.zip` | 完整解压到独立可写目录，运行 `ZMZAI Code.exe`。已有便携版可以继续原地更新。 |

请确认下载来源，运行或解压前核对发布页的 SHA-256。Windows 两种包均未做 Authenticode 签名，退出后需重新登录。若目标版本只提供 ZIP，请使用便携版。更新与换装详见 [Windows 安装和更新](docs/usage.md#windows-安装和更新)，也可查看[快速上手](https://code.zmzai.cloud/features.html)。

## 快速开始

1. 安装并打开 ZMZAI Code，用 ZMZAI 账号登录。可以从浏览器确认，也可以输入邮箱和密码；macOS 会话保存在系统钥匙串，应用不保存密码。
2. 打开自己的项目，或选择「不在项目中工作」，直接在默认目录 `~/ZMZAI Code/default-workspace` 开始对话。初次尝试建议先选一份项目副本，并核对当前目录与访问权限。
3. 发一条只读任务熟悉工作台：「阅读这个项目，列出入口和测试命令，先别改文件」。确认模型、推理强度和访问模式后，再让它改文件、跑测试。

模型用量和余额在「账户与用量」查看，费用以 Relay 账单为准。遇到登录过期、权限确认、任务中断、更新回滚等问题，见[常见问题](https://code.zmzai.cloud/roadmap.html)与[使用说明](docs/usage.md)。

## 开发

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

数据目录隔离、真机升级测试与发布流程见 [docs/development.md](docs/development.md) 和 [docs/releases.md](docs/releases.md)；官网维护见 [website/README.md](website/README.md)。

## 参与贡献与开源协议

欢迎提交 Issue 与 PR，详见 [CONTRIBUTING.md](CONTRIBUTING.md)。本项目采用 [Apache-2.0](LICENSE) 开源协议。

## 开源说明

本项目使用 DeepSeek 等开源组件，相关许可和版权声明以各依赖包附带的文件为准。
