# DeepSeek 公司网关：请求不得以 assistant/tool_result 结尾（2026-10-20 实证）

## 现象

TUI 实测中子 Agent 回合间歇性报 400：

```
400 {"error":{"type":"invalid_request_error","message":"The `reasoning_content` in the thinking mode must be passed back to the API. ..."}}
```

「根治」修复（历史 thinking 块 → 顶层 `reasoning_content` 字段）之后仍反复出现，同一形状前后相邻两次请求一次 400 一次 200。

## 根因（探针九阶段实证，非猜测）

网关（DeepSeek 公司端点，Anthropic Messages 兼容层）**拒绝「以 assistant 消息或纯 tool_result 消息结尾」的请求**：

| 探针形状 | 结果 |
|---|---|
| 尾 assistant 纯 text（无 rc / 带 rc 都一样） | 10/10、5/5 全 400，报文与生产逐字一致 |
| 尾 assistant 带未应答 tool_use | 400（报文是 tool pairing 类） |
| 尾 user[tool_result]（封尾后形态） | 5/5 全 400，同样报 reasoning_content |
| 尾 assistant + 补占位 user | 10/10 全 200 |
| 尾悬空 tool_use + 合成 tool_result + 补占位 user | 5/5 全 200 |
| 尾普通 user(str) | 全 200 |
| 部分 assistant 缺 rc（其余带） | 全 200（rc 覆盖度不是判定条件） |

关键认知：**错误报文具有误导性**——报「reasoning_content 必须回传」，但尾 assistant 带上 reasoning_content 照样 400。真实判定是「尾消息角色」，报错文案是网关校验器的固定话术。生产 12/12 次 400 的请求尾角色均为 assistant（逐条统计过）。

请求尾部出现 assistant 的来源：LangGraph 主管经 handoff 移交子 Agent 时，子 Agent 首请求继承主管对话历史，尾部即主管最后一条 assistant 消息；另外 runner 封尾补的 ToolMessage 经 langchain 转换后以 user[tool_result] 结尾，同属被拒形态。

## 正确做法

出网前在模型包装层（`completionWithRetry`/`createStreamWithRetry` 发送前，与 thinking→rc 变换串接）做**请求尾部封尾**（`sealRequestTail`，纯函数）：

1. assistant 消息里未被任何后续 tool_result 应答的 tool_use → 紧跟一条合成 tool_result（content「（该工具调用未执行，已跳过）」）；应答判定全局去重，不重复合成。
2. 转换后尾消息不是「user 且 content 为字符串或含 text 块」→ 追加占位 user「（接续上文，请继续）」。

**不要**做的事：

- 别信错误报文字面意思去补 reasoning_content——T2 实证补了也 400。
- 别只补合成 tool_result 就收工——F2 实证以 tool_result 结尾同样 400，必须再以占位 user 收尾。
- 别用非流式探针诱发 thinking——30 会话非流式 0 次 thinking，流式几乎必现；测 thinking 相关行为必须 `stream: true`。

## 排查方法论附注

- 日志摘要要保留**消息顺序与尾角色**——本轮第一线索是「12/12 次 400 请求尾角色均为 assistant」的统计。
- 线上捕获（SDK `Messages.create` 原型拦截打印 body 形状）是判定「转换是否生效」的决定性手段，比推断可靠。
- 相邻同形状请求一次 400 一次 200 不是「非确定性」——先检查形状里是否还有未建模的差异（本例：尾角色），再考虑后端池。
