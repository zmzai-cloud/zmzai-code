# ZMZAI Code × DSH 跟进记录

北京时间 2026-12-27 15:06 采样。Code 的桌面候选包 `1.2.3-rc.5` 仍用 DSH `0.3.0-rc.2`。先让 Go 复用已有会话队列，保留当前依赖锁。下一次升级先验证长会话和多目录迁移。

**后续进展 · 1.2.3-rc.11**　调整本地索引预热，手机搜索增加分页和索引未完成时的有限补查。桌面与手机复用原生置顶，点击收藏直接回到原会话。参见[操作说明](usage.md#收藏与快速恢复)。

**后续进展 · 1.2.3-rc.10**　[按消息定位和手机搜索](evaluation-1.2.3-rc.10.md)复用 DSH 的会话索引。电脑按事件序号定位原问答，手机保留最近的聊天窗口，点击后再单独读取较早的原文。新增[历史规模检查](history-scale-check.md)，分别检查首次建索引、重复查询、分页和归档。

**后续进展 · 1.2.3-rc.9**　[任务中心全文搜索和文件范围](evaluation-1.2.3-rc.9.md)已接入本地工作台。用双工作区同名会话验证正文搜索与归档恢复，用同名文件验证桌面和手机的目录归属。[长会话检查](long-session-check.md)增加向前加载、草稿隔离与续发验证，超大历史的内存峰值仍需专项评估。

**后续进展 · 1.2.3-rc.8**　已锁定 [DSH 0.4.0-rc.1](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.1) 和 Go 桥接 0.1.13。跟进 [#5505](https://github.com/deepseek-ai/deepseek-harness/discussions/5505) 的多目录工作区和主目录切换，复测同名文件、手机新建、旧会话续聊与独立恢复。原生队列继续改用上游 `resumeQueue`。见[RC8 验收](evaluation-1.2.3-rc.8.md)和[历史迁移](dsh-migration-check.md)。下文保留最初调研时的版本和判断。

**后续进展 · 1.2.3-rc.7**　[跨项目队列](usage.md#给多个项目排任务)在电脑端保存待办，支持两端排序、暂停和继续。DSH 0.3 的原生待发送消息只在当前工作台进程里恢复。原生排序和 0.4 多目录适配仍待单独验证。参见[本地验收](evaluation-1.2.3-rc.7.md)。

**后续进展 · 1.2.3-rc.6**　已完成[手机查看与撤回](usage.md#从手机查看与撤回待发送消息)，桥接升至 0.1.11。两版 DSH 均通过双端队列联调。另见[默认目录迁移修复](dsh-migration-check.md)和[48 轮、96 轮长会话验证](long-session-check.md)。下文保留首次调研时的版本与排期。

## 版本变化

| 渠道 | 与当前版本的差异 | 对 Code 的影响 |
| --- | --- | --- |
| [npm latest](https://registry.npmjs.org/@deepseek-ai%2fdsh) · `0.3.0-rc.5` | [rc.3](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.3) 默认启用电脑操作插件并修正聊天模式工具范围。[rc.4](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.4) 和 [rc.5](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.5) 支持 Bash、pwsh 省略描述，后者还改进后台命令状态显示。 | 先验证插件默认启用时的权限提示、预设工具范围、无描述命令的回执。 |
| [GitHub 预发布](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.1) · npm next · `0.4.0-rc.1` | 北京时间 12 月 27 日 00:14 发布。新增会话全文检索、一个工作区配置多个本地目录、按用途选择辅助模型。优化长会话交互、后台命令列表及停止后继续发送队列的操作。 | 优先复用原生搜索及目录能力。回归时检查工作区隔离、回执文件路径、旧会话重开和辅助模型计费归属。 |

## 高赞反馈

官方仓库关闭了 Issues，开放了 [Discussions](https://github.com/deepseek-ai/deepseek-harness/discussions/1797)。[仓库信息](https://api.github.com/repos/deepseek-ai/deepseek-harness)

本次搜索返回 16,345 条讨论。分别取[主帖 👍 榜](https://github.com/deepseek-ai/deepseek-harness/discussions?discussions_q=sort%3Areactions-%2B1-desc)和[赞成票榜](https://github.com/deepseek-ai/deepseek-harness/discussions?discussions_q=sort%3Atop)前 20 条，再列出与 Code 有关的主题。👍 仅统计主帖表情，Upvotes 是独立投票。未计入评论点赞，两列不相加。排名和计数会变化。

| 讨论 | 👍 | Upvotes | 判断和建议 |
| --- | ---: | ---: | --- |
| [#12755 MIR 卡支付](https://github.com/deepseek-ai/deepseek-harness/discussions/12755) | 631 | 680 | 两榜第一。由支付渠道决定，移出客户端排期。 |
| [#1797 官方社区说明](https://github.com/deepseek-ai/deepseek-harness/discussions/1797) | 219 | 95 | 公告单列。 |
| [#1115 插件市场与审核标准](https://github.com/deepseek-ai/deepseek-harness/discussions/1115) | 47 | 94 | 先明确来源、版本、权限与卸载行为，再评估插件分发。 |
| [#172 桌面、CLI、VS Code](https://github.com/deepseek-ai/deepseek-harness/discussions/172) | 26 | 180 | Code 已有桌面和 CLI 回执。优先从编辑器打开原会话，独立插件仍待评估。 |
| [#10978 官方 CLI / TUI](https://github.com/deepseek-ai/deepseek-harness/discussions/10978) | 26 | 35 | 先完善现有命令行的任务查询与退出码。 |
| [#7035 本轮运行报 prepare 错误](https://github.com/deepseek-ai/deepseek-harness/discussions/7035) | 19 | 55 | 用户报告。先收集版本、操作系统和启动日志，尚未在 Code 复现。 |
| [#5495 OpenCode Go 请求头](https://github.com/deepseek-ai/deepseek-harness/discussions/5495) | 18 | 196 | 按赞成票排第二。只在确有该需求的模型渠道验证会话头，避免将会话标识发给无关服务。这里的 OpenCode Go 与 ZMZAI Go 是两个产品。 |
| [#13025 Windows 更新后版本未切换](https://github.com/deepseek-ai/deepseek-harness/discussions/13025) | 17 | 18 | 加入安装、重启和版本核对。另有 [#16058](https://github.com/deepseek-ai/deepseek-harness/discussions/16058) 反映联接目录误删风险，需在隔离环境复现。 |
| [#320 中文预设提示词](https://github.com/deepseek-ai/deepseek-harness/discussions/320) | 16 | 31 | 先检查预设可读性及改动后的作用范围。 |
| [#5505 多目录与主目录](https://github.com/deepseek-ai/deepseek-harness/discussions/5505) | 11 | 29 | 0.4 已覆盖多目录。待验证旧项目迁移、跨目录同名文件及手机路径归属。 |
| [#12708 超大会话崩溃](https://github.com/deepseek-ai/deepseek-harness/discussions/12708) | 4 | 42 | 优先做大历史冷启动、滚动、切换、重开和峰值内存对比。0.4 的流畅度改进不足以证明内存问题已解决。 |

## 本轮跟进

手机接续来自 [#9703 手机联动](https://github.com/deepseek-ai/deepseek-harness/discussions/9703)（0 👍 / 6 票）与已有任务中心的使用场景。它不在高赞榜前列。当前版本已经有[同会话队列](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/api/session-controller/src/index.ts#L323-L402)，所以可先实现并单独交付 Go 网页。

- **已实现**　运行中主动点「加入队列」发送一次 `session.prompt`，使用 `mode=queue`。等待期间仍可停止当前轮。电脑确认接收后只清理未编辑的原稿。同步缓存期间暂停操作，重连不重发。电脑端可查看、删除待办。
- **已跟进**　RC6 支持手机端查看和按消息标识撤回，RC7 支持停止后唤醒原队列。[#12758](https://github.com/deepseek-ai/deepseek-harness/discussions/12758) 提出更广泛的发送后撤回，[#16179](https://github.com/deepseek-ai/deepseek-harness/discussions/16179) 反映停止后的操作不直观。上游[停止后保留队列的测试](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/apps/web/tests/queue-actions.e2e.ts#L299-L327)和 [resumeQueue](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/packages/api/session-controller/src/commands.ts#L547-L563) 可供接入时核对。旧版不发送空消息模拟恢复。
- **单独验证**　[#6022 分叉继承队列](https://github.com/deepseek-ai/deepseek-harness/discussions/6022) 与 [#773 排序](https://github.com/deepseek-ai/deepseek-harness/discussions/773) 先检查消息归属。当前功能没有跨项目调度、自动授权或失败后自动重试。

## 升级验证记录

| 范围 | 已验证 | 尚未验证 |
| --- | --- | --- |
| 当前 DSH 0.3.0-rc.2 | Code 常规测试及 Web 冒烟，Go 手机与桌面联调 | 公网、系统推送和真实模型 |
| 0.3.0-rc.5 | 11 个上游客户端入口可应用现有定制 | 完整运行时和安装包 |
| 0.4.0-rc.1 隔离副本 | 修正模型选择器新增的 `useProjection` 入参、验收卡工作目录取值后，11 个入口通过。45 项重点测试、Node 24 启动、刷新模型与 18 项跨端联调通过 | 已安装应用升级、Electron 打包、Windows、真实旧数据迁移和大历史内存压力 |

0.4 的隔离安装去掉了该版本未发布的 `dsh-workflow`，同步 Cordis 4.3.0 和 group 1.3.0，沿用 Go bridge 0.1.10。重新解析锁文件还会变更 42 个非 `@deepseek-ai` 依赖的版本，需要独立审查。这次没有将试验锁或依赖变更带回 Code。

联调使用临时目录、两个项目和真实 DSH、Go、Chrome、CLI，账号、模型与推送端点在本机模拟。断言比较手机请求与电脑 `inbox['next-turn']` 的内容和请求标识，确认重连后只有一条，随后从桌面移除。未让这条消息实际触发下一轮模型执行。

本轮 Code 常规测试 183 项通过、12 项跳过，另跑 Web 冒烟 13 项通过。Go 网页、桥接、服务端分别通过 46、36、39 项单测，浏览器通过 42 个场景。两版 DSH 各通过跨端联调 18 项。Go 预览包解压后与测试所用静态资源逐文件一致，服务端复测 39 项通过。

## 下次复查

在 Code 目录执行以下命令。第一条通过 npm 与已登录的 GitHub CLI 只读查询，输出带采样时间的 JSON。其余命令在本地运行。

```sh
node scripts/dsh-watch.mjs
node --test dsh-upstream.test.mjs
npm run test:web
node ../zmzai-go/web/build.mjs
ZMZAI_CODE_ROOT="$PWD" node ../zmzai-go/verify-receipts.mjs
```
