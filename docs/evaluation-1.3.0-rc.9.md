# ZMZAI Code 1.3.0-rc.9 推荐回复复验

```mermaid
flowchart LR
    A[本轮回答结束] --> B[沿用 RC8 的渠道选择]
    B --> C[glm-5.3-flash · 最多 512 Token]
    B --> D[其他模型 · 最多 128 Token]
    C --> E{3 秒内得到可用问句}
    D --> E
    E -->|是| F[空输入框显示灰字]
    E -->|否| G[跳过 · 不补发]
    F --> H[设置 · 请求诊断]
    G --> H
```

2026-12-28，Mac arm64 本地候选，未发布。保持主会话参数、推荐提示词、筛选规则和超时不变。Windows 仍由用户验收，RC7 包不含 RC8、RC9 的修复。

## 变更与边界

- RC8 的真实自定义渠道测试曾返回 128 Token 且没有灰字。旧版本没有记录结束原因，不能据此判定为截断。
- [智谱的 GLM-5.3-Flash 说明](https://docs.bigmodel.cn/cn/guide/models/vlm/glm-5.3-flash)明确该模型不能关闭思考。自定义渠道未声明推理档位时，推荐请求指定 `reasoning_effort: low`。已有档位仍取最低可用档位。提高 Flash 的总输出预算可能增加单次费用。推荐每轮仍最多请求一次。
- 「设置 → 请求诊断 → 最近一次推荐回复」仅在当前工作台内存中保存最近一次推荐尝试。记录时间、目标渠道、模型、结果、耗时及可用的输出计数。截断、空返回、超时、网络、HTTP 错误、过滤和未授权等原因分开显示。只收集指标，不保存正文、推理或密钥。开始输入、切换会话等操作可能让已生成的建议失效。未触发推荐的回合不产生新记录。

## 复验方法与观察

- Node 24 下运行 `node --test reply-service.test.mjs conversation-options.test.mjs`，20 项通过。包内工作台配合本地模拟服务验证流式结束、跨渠道授权、禁用与采纳。模拟 `finish_reason=length` 时，完整问句也被丢弃，诊断显示达到输出上限。
- 真实测试在隔离的空工作区用候选包的 DSH 和 Web 客户端，读取本机 yd2 渠道配置，沿用应用自己的凭据解析。仅使用虚构的待办应用误删恢复问题，不带历史会话。首次脚本在主回答完成前提前读取，未取得有效观测，可能产生费用。修正等待逻辑后重跑一次。
- 有效复验共 1 次主请求（yd2 / deepseek-v4-1-flash-261017）和 1 次推荐请求（yd2 / glm-5.3-flash）。推荐输入 248 Token、输出 13 Token，服务端推荐处理耗时 1064 ms。输入框为空，灰字和 Tab 可见，未采纳、未自动发送，诊断显示已生成可用建议。单次观测不代表整体成功率或延迟分位数，未重跑质量评测。

## 本地成品

- `npm test` 通过 258 项、跳过 16 项。Web 首轮通过 14 项后进程停滞并终止，剩余两项单跑通过。随后用 `WEB_SMOKE=1 node --test workspace.test.mjs relay-mcp.test.mjs artifact-share.test.mjs` 完整复跑，16/16 通过。
- `scripts/verify-bundle.mjs`、`scripts/packaged-smoke.cjs` 与成品目录下的 `scripts/verify-conversation.mjs` 回归通过。Mac 安装后确认签名、版本、服务和界面文件与验收包一致，已重新启动并看到工作台，回滚包版本为 1.3.0-rc.8。
- 本机忽略目录 `dist/validation-1.3.0-rc.9/shots/` 保留 `yd2-result.png`、`yd2-diagnostic.png` 及模拟截断的 `reply-truncated.png`。Mac ZIP 的 SHA-256 为 `a55a371d63412a1a39b7282b9f2e4f23e5ab1eb19cbb40da89349638db8afcad`。
