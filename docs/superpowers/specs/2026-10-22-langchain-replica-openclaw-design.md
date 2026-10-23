# langchain 复刻 OpenClaw agent 内核——设计文档（spec）

日期：2026-10-22
状态：待用户审核
学习标杆：`/usr/local/data/Projects/openclaw/packages/agent-core`（已移植到 `/usr/local/data/Projects/agent-core`）
前置背景：`docs/superpowers/specs/2026-10-22-openclaw-style-agent-kernel-design.md`

## 1. 意图

以学习为目的：**用 langchain 零件（@langchain/core 的 Message/Tool 抽象 + ChatAnthropic provider）复刻 OpenClaw agent-core 的架构**——事件流、8 类 hook、双层循环、工具执行契约，结构与命名一一对照标杆，便于 diff 学习。

与已移植到 `agent-core` 仓库的自研版的区别：那边逐字搬标杆代码；这边用 langchain 生态的零件**重新实现同一套契约**，看清「框架提供了什么、设计本质是什么」。

## 2. 决策（用户已拍板）

| 决策点 | 结论 |
|---|---|
| 代码位置 | pw-flows 仓库，新目录 `agent/lc-core/`（不触碰现有 `agent/chat` 等旧栈） |
| 深度 | langchain 零件 + 自研 loop（不用 langgraph 图） |
| 命名 | 文件与函数名镜像 OpenClaw（types.ts / agent-loop.ts / runAgentLoop…），便于对照 |

## 3. 范围

**做**：llm 类型与事件流复刻、LangChain→StreamFn 适配器（含 deepseek 兼容）、双层 agent-loop、8 类 hook、工具执行（sequential/parallel）、MockChatModel 测试、playwright test 场景对齐标杆 20 例核心路径。

**不做**：sessions、permissions、skills、TUI、langgraph 图、真实 LLM 冒烟（保留手动验证入口）。

## 4. 接口设计

### 4.1 消息类型（`llm/message.ts`）

与 OpenClaw `AgentMessage` 对齐的本地类型（不 import 标杆仓库）：

```ts
type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string }
  | { type: 'toolCall'; id: string; name: string; arguments: Record<string, unknown> };

type UserMessage = { role: 'user'; content: ContentBlock[]; timestamp: number };
type AssistantMessage = {
  role: 'assistant';
  content: ContentBlock[];
  provider: string; model: string;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number; totalTokens: number };
  stopReason: 'stop' | 'length' | 'toolUse' | 'error' | 'aborted';
  errorMessage?: string;
  timestamp: number;
};
type ToolResultMessage = {
  role: 'toolResult'; toolCallId: string; toolName: string;
  content: ContentBlock[]; isError: boolean; timestamp: number;
};
type AgentMessage = UserMessage | AssistantMessage | ToolResultMessage;
```

### 4.2 流式事件（`llm/stream.ts`）

复刻 OpenClaw 事件协议：

```ts
type AssistantMessageEvent =
  | { type: 'start'; partial: AssistantMessage }
  | { type: 'text_start'|'text_delta'|'text_end'; ... }
  | { type: 'thinking_start'|'thinking_delta'|'thinking_end'; ... }
  | { type: 'toolcall_start'|'toolcall_delta'|'toolcall_end'; ... }
  | { type: 'done' } | { type: 'error'; error: Error };

class EventStream<TEvent, TResult> implements AsyncIterable<TEvent> {
  result(): Promise<TResult>;   // 流收束后的定稿结果
}
```

### 4.3 StreamFn 契约与适配器（`llm/adapter.ts`）

```ts
type StreamFn = (
  model: { provider: string; model: string },
  context: { systemPrompt?: string; messages: AgentMessage[]; tools: AgentToolLike[] },
  options: { apiKey?: string; signal?: AbortSignal },
) => AssistantMessageEventStream;
```

- 实现：`streamWithLangChain(model, chatModel)` 把 `BaseChatModel` 包装为 StreamFn；
- **错误契约复刻**：`chatModel.stream()` 抛出的任何异常不得外抛——catch 后编码为流内 `error` 事件 + 最终 `stopReason: 'error'` 且带 `errorMessage` 的消息；
- **流式映射**：`AIMessageChunk` 流的 `content` 字符串增量 → `text_delta`；`tool_call_chunks`（index/name/args 增量）→ `toolcall_start/delta/end`；thinking 块（`content` 中的 `thinking` 类型块）→ `thinking_*`；
- **provider 解析**（沿用 pw-flows 现有三网关）：`ANTHROPIC_API_KEY`（官方）/ `ANTHROPIC_AUTH_TOKEN_DEEPSEEK_COMPANY` / `ANTHROPIC_AUTH_TOKEN_KIMI`，均为 Anthropic 协议换 baseURL + token，`AGENT_LLM_MODEL` 可覆盖模型；
- **deepseek 兼容重新实现**（思路提取自 `agent/llm/deepseek-diag.model.ts`，全新代码、注释注明来源）：
  1. 历史 assistant 消息 thinking 块发送前转 `reasoning_content` 字段（否则 400：reasoning_content must be passed back）；
  2. `sealRequestTail`：出网请求尾部封尾，根治 deepseek 400（见 pw-flows 提交 `f70392a`）；
  3. 通过 ChatAnthropic 的 `buildRequest`/请求变换挂钩实现，保留简化版诊断埋点（响应含 thinking 块记警告）。

### 4.4 agent-loop（`loop/agent-loop.ts`）

函数签名与标杆一致：

```ts
runAgentLoop(prompts, context, config, signal?, streamFn?) => EventStream<AgentEvent, AgentMessage[]>
runAgentLoopContinue(context, config, signal?, streamFn?) => EventStream<AgentEvent, AgentMessage[]>
```

- `AgentContext = { systemPrompt?, messages, tools }`；
- `AgentLoopConfig` 复刻 8 类 hook：`convertToLlm`（本次**内置 LangChain 映射实现**，同时保留 override 入口）、`transformContext`、`beforeToolCall`、`afterToolCall`、`shouldStopAfterTurn`、`prepareNextTurn`、`getSteeringMessages`、`getFollowUpMessages`，外加 `toolExecution: 'sequential' | 'parallel'`；
- 双层循环、steering 注入、abort 收束（补齐 message_start/end/turn_end/agent_end 完整序列）、parallel 整批降级串行、`terminate` 需批次内全部工具结果置 true——逐条对照标杆 `runLoop`/`executeToolCalls`；
- `AgentEvent` 9 种：`agent_start / turn_start / message_start / message_update / message_end / tool_execution_start / tool_execution_end / turn_end / agent_end`。

### 4.5 工具契约（`tools/tool.ts`）

```ts
interface AgentToolLike {
  name: string;
  description: string;
  schema: z.ZodType;                    // zod schema → 转 JSON Schema 挂给 LangChain（createTool/useLangChain 生态格式）
  execute: (args: unknown, ctx: { signal?: AbortSignal }) => Promise<ContentBlock[]>;
  risk: 'read' | 'write';
}
```

- 执行流程复刻标杆：`zod 校验（失败 → error toolResult）→ beforeToolCall（可阻断）→ execute → afterToolCall（可改写/terminate）`；
- parallel 模式先按声明顺序 prepare 再并发执行，结果按声明顺序发消息。

### 4.6 测试辅助（`llm/mock-chat-model.ts`）

`MockChatModel extends BaseChatModel`：按脚本（消息数组或回调）产出 `AIMessageChunk` 流，支持模拟：纯文本回复、多 toolCall、流中抛错、停止原因异常。用于不触网驱动 loop 全路径。

## 5. 错误处理

1. StreamFn 不得抛错——一切请求/模型/运行时失败编码进流（复刻标杆契约）；
2. loop 不得把异常泄漏给事件流订阅者——abort/失败均构造兜底 assistant 消息补齐事件序列；
3. 工具 zod 校验失败、执行抛错：产出 `isError: true` 的 toolResult 消息，loop 继续；
4. hook（用户注入）抛错：捕获后记为 toolResult 错误/turn 失败消息，不中断进程（对齐标杆「hook 契约：不得抛错」的防御姿态）。

## 6. 测试策略

- 运行器：playwright test（仓库约定），spec.ts 与实现同目录；
- 场景对齐 OpenClaw `agent-loop.test.ts` 核心路径：
  1. 完整事件序列（agent_start→…→agent_end 全断言）；
  2. 消息落序（assistant/toolResult 交替进 context 与 newMessages）；
  3. steering 注入（turn 中途插入用户消息）；
  4. follow-up 触发外层循环续跑；
  5. `shouldStopAfterTurn` 早停；
  6. `beforeToolCall` 阻断 → error toolResult；
  7. `afterToolCall` 改写结果与 terminate；
  8. abort 事件序列收束 + `stopReason: 'aborted'` 兜底消息落 context；
  9. StreamFn 抛错 → 流内 error + stopReason 'error'，序列完整；
  10. parallel 执行顺序与整批降级。
- 类型检查：`npx tsc --noEmit` 全绿；
- 真实 LLM 冒烟：手动跑 `anthropic` / `deepseek-company` 各一条（不进 CI）。
