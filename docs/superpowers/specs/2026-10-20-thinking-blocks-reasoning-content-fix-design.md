# thinking 块回传修复设计（reasoning_content 400）

日期：2026-10-20
状态：待审核
关联：docs/superpowers/specs/2026-10-20-deepseek-diag-and-subagent-error-visibility-design.md（埋点已坐实根因）

## 1. 背景与根因

埋点日志（agent-run.log 2026-10-20 13:25-13:38）坐实因果链：

1. 真实长会话中 `deepseek-flash-official` 会进入 thinking 模式（17 条「流式响应出现 thinking」警告；
   单轮短 prompt 不触发，故 6 组合成探针未复现）。
2. 网关以 Anthropic 格式返回 thinking 块，`@langchain/anthropic` 存入 `AIMessage.content`，
   历史中出现 `assistant[thinking,text,tool_use]` 形态消息。
3. 下一次调用历史原样回传，网关（DeepSeek 兼容层）校验 assistant 消息必须带 DeepSeek 原生的
   `reasoning_content` 字段——Anthropic content 块不认 → 400
   `The 'reasoning_content' in the thinking mode must be passed back to the API`。
4. 子 Agent（exploreAgent/planAgent）带累积历史运行，历史越长 thinking 块越多，必炸。

## 2. 方案

发送前变换请求（`DeepseekDiagChatModel` 两个 seam：`completionWithRetry` / `createStreamWithRetry`，
在调用 super 前对 `request.messages` 做变换）：

- 对每个 `role === 'assistant'` 且 `content` 为数组的消息：
  1. 摘出所有 `type === 'thinking'` 块，文本按出现顺序拼接；
  2. 若摘出非空：消息对象浅拷贝（不改动原引用），置 `reasoning_content` 字段，
     `content` 移除 thinking 块；
  3. thinking 块全移除后 content 为空数组且消息无 tool_use/text → 保留一个空 text 块兜底。
- 其他角色（user/tool/system）与字符串 content 原样不动。
- 变换在诊断 emit 之后做（诊断仍按原始请求结构计数 `thinking块=N`，保持埋点语义连续）。

只改写发送载荷，不改 langchain 消息对象本身——检查点里的历史保持原样，
每个请求独立变换，幂等（已变换消息无 thinking 块，二次变换为空操作）。

## 3. 接口

- `export function normalizeAssistantThinking(messages: unknown[]): unknown[]`（纯函数，
  放 `agent/llm/deepseek-diag.model.ts` 并导出，便于单测）。
- `DeepseekDiagChatModel` 两个 seam 各加一行：`const messages = normalizeAssistantThinking(request.messages);
  ...args[0] = { ...request, messages }`（等价变换，不 mutate 入参）。

## 4. 错误处理

- 变换是纯函数，输入异常（非数组 content、缺字段）按原样透传，不抛错。
- 非 deepseek_company 分支不受影响（变换只在该子类内）。

## 5. 测试策略

单测（`deepseek-diag.model.spec.ts` 追加）：

1. 纯函数：assistant[thinking,text,tool_use] → `reasoning_content` 字段 + [text,tool_use]；
   多 thinking 块按序拼接；纯 text 消息不动；user/tool 消息不动；字符串 content 不动；
   已是 reasoning_content 形态的消息幂等。
2. 端到端（假 fetch 捕获请求体）：上一次响应带 thinking 块 → 下一次 invoke/stream 的
   fetch body 中 assistant 消息含 `reasoning_content` 且无 thinking 块（RED：当前会原样回传）。
3. 回归：原有 8 测试全绿。

## 6. 验收

- `npx tsc --noEmit` 干净；`deepseek-diag.model.spec.ts` 全绿；全量 agent 套件绿。
- 实跑 TUI 复现原场景：长会话出现 thinking 后不再 400。

## 7. 回滚

revert 两个 seam 的变换一行与纯函数，即回到「埋点透出、原样回传」状态，无状态迁移。
