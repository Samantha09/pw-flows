# OpenClaw 风格 Agent 内核设计（模块 1-4）

日期：2026-10-22
状态：待用户审核
标杆：`/usr/local/data/Projects/openclaw`（`packages/agent-core`、`src/tools`、`src/sessions`、`src/permissions` 为空→审批逻辑散在 plugins/config）

## 1. 意图与背景

pw-flows 的对话式测试 agent 目前建立在 langgraph 之上，迭代过程中已攒下 6 个 langgraph 实证坑（见 `docs/lessons/langgraph-channel-seeding-gap.md` 及 chat 相关篇目），且旧代码与业务工具深度缠绕，难以继续演进。

本项目以 OpenClaw 为架构标杆：**先在本仓库完整自研 agent 内核的四个模块（agent-loop、tools、sessions、permissions），跑通端到端；最终把 pw-flows 的业务能力（Playwright ops、scout、禅道提单、测试路线）封装成 OpenClaw 插件集成进去。**

本文档只覆盖第一步的四个模块。

## 2. 已确认决策（用户拍板）

| 决策点 | 结论 |
|---|---|
| loop 架构 | **自研 agent-loop**，弃用 langgraph（不引入任何图框架） |
| 代码来源 | **全新开发**，不基于 `agent/chat`、`agent/tools` 等旧实现改写 |
| 旧文件处置 | 旧文件**保留不删**，新内核放在独立目录，两栈并存直至后续里程碑切换 |
| 本次范围 | 仅模块 1-4；skills、plugin 层、TUI/REPL 重写均不在本次 |

## 3. 目标 / 非目标 / 反目标

**目标**
- 按 OpenClaw agent-core 的架构范式，交付四个模块 + 一个最小 runner，mock LLM 单测全绿 + 真实 LLM 冒烟通过。
- 模块间契约清晰，后续业务工具（ops/capability/diagnose 等）能以「注册 descriptor」的方式接入，无需改动内核。

**非目标（本次不做）**
- TUI/REPL 重写（旧 TUI 继续跑旧栈，不受影响）。
- skills 体系、plugin 集成层、渠道接入。
- 把旧业务工具迁移到新内核（后续里程碑）。

**反目标**
- 引入新的编排框架（langgraph 的替代品一律不要）。
- 照搬 OpenClaw 全部子系统（它是通用个人助手，我们是测试领域 agent，只学内核范式）。
- 删除或修改任何旧文件。

## 4. 标杆架构要点（OpenClaw agent-core 精要）

从标杆提炼、本次要对齐的内核范式：

1. **事件流模型**：loop 返回 `EventStream<AgentEvent, AgentMessage[]>`，事件覆盖 `agent_start / turn_start / message_start / message_update / message_end / tool_execution_start / tool_execution_end / turn_end / agent_end`；消费方（将来的 TUI、日志、测试）只订阅事件流。
2. **Hook 驱动的可扩展性**：loop 核心不内置业务逻辑，全靠 config 钩子：`convertToLlm`、`transformContext`（上下文裁剪/注入）、`beforeToolCall` / `afterToolCall`（权限与审计挂点）、`shouldStopAfterTurn`、`prepareNextTurn`（换模型）、`getSteeringMessages` / `getFollowUpMessages`（排队消息注入）。
3. **消息内容块**：AssistantMessage 的 content 是块数组（`text` / `thinking` / `toolCall`），流式增量更新同一条消息；ToolResultMessage 独立成消息。
4. **工具执行契约**：先 zod 校验参数 → `beforeToolCall`（可阻断）→ 执行 → `afterToolCall`（可改写结果/终止），批内支持 sequential / parallel 两种模式。
5. **错误不外抛**：StreamFn 与 loop 的错误一律编码成事件/带 `stopReason: "error"` 的消息，保证事件序列完整，消费方永远收到 `agent_end`。
6. **会话即文件**：transcript 落盘为 append-only 记录，用户回合（user 输入 + assistant 最终输出 + 用量）单独可提取，支持从文件 resume 上下文。

## 5. 总体结构

新内核全部放在 `agent/core/`，与旧代码物理隔离：

```
agent/core/
├── llm/           # 模块1支撑：消息类型、StreamFn 契约、Anthropic 协议适配器
│   ├── message.ts       # UserMessage / AssistantMessage / ToolResultMessage / 内容块
│   ├── stream.ts        # EventStream<T> 与 AssistantMessageEvent 流式事件
│   ├── stream-fn.ts     # StreamFn 契约与错误编码约定
│   └── anthropic-provider.ts  # fetch+SSE 实现的 Anthropic Messages 协议客户端
├── loop/          # 模块1：agent-loop
│   ├── agent-loop.ts    # runAgentLoop / runAgentLoopContinue / runLoop
│   ├── events.ts        # AgentEvent 判别联合
│   └── config.ts        # AgentLoopConfig 与各 hook 类型
├── tools/         # 模块2
│   ├── descriptor.ts    # ToolDescriptor（name/description/parameters/availability/risk）
│   ├── registry.ts      # 注册表 + 按名查找 + 可见性过滤
│   ├── availability.ts  # 可用性信号求值（env/config 前置是否满足）
│   ├── execution.ts     # 执行流程：校验→before→执行→after
│   └── boundary.ts      # 执行器引用（kind: core，预留 plugin/mcp）
├── sessions/      # 模块3
│   ├── session-id.ts    # 会话 id 生成/解析
│   ├── store.ts         # 会话目录与元数据读写（.agent-output/<id>/）
│   └── transcript.ts    # append-only transcript.jsonl + user-turn 提取 + resume
├── permissions/   # 模块4
│   ├── rule.ts          # 权限规则模型（allowlist / 只读自动放行 / 写操作审批）
│   ├── evaluator.ts     # 规则求值：toolCall+args → 决策（allow / deny / ask）
│   └── memory.ts        # remember 决策持久化
└── runner/        # 组装件：把四模块拼成可跑的 turn runner（CLI/测试入口）
    └── turn-runner.ts
```

命名遵循仓库约定：kebab-case 文件名、英文标识符、中文注释、中文 test.step 名。

## 6. 模块设计

### 6.1 llm（支撑层）

- `Message` 判别联合：`user` / `assistant` / `toolResult`；assistant content 块：`text` / `thinking` / `toolCall { id, name, arguments }`；toolResult content 块：`text` / `image`（图片本次仅类型预留）。
- `AssistantMessage` 带元数据：`api / provider / model / usage(input/output/cacheRead/cacheWrite/totalTokens) / stopReason("stop"|"error"|"aborted") / errorMessage? / timestamp`。
- `StreamFn = (model, context, options) => AssistantMessageEventStream`；**契约：任何请求/模型/运行时失败不得抛出**，必须编码为流内 error 事件 + 最终 `stopReason: "error"` 的消息。
- `anthropic-provider.ts`：用全局 `fetch` + SSE 解析实现 Anthropic Messages API（`/v1/messages`），**零新增依赖**。当前 `agent/llm/chat-model.ts` 的三个 provider（anthropic 官方 / deepseek-company / kimi）都是 Anthropic 协议换 baseURL + token，一套客户端全覆盖，env 选择逻辑保留（`ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN_DEEPSEEK_COMPANY` / `ANTHROPIC_AUTH_TOKEN_KIMI`）。
- **深 seek 兼容要点必须重新实现并注释来源**（从旧代码与 lessons 提取，不 import 旧文件）：
  - `sealRequestTail`：出网请求尾部封尾，根治 deepseek 400（见 git 提交 `f70392a`）；
  - 历史 thinking 块发送前转 `reasoning_content` 字段（见提交 `20271e7`）。

### 6.2 loop（模块 1）

- 公开入口对齐标杆：
  - `runAgentLoop(prompts, context, config, signal?, streamFn?) => EventStream<AgentEvent, AgentMessage[]>`
  - `runAgentLoopContinue(context, config, ...)`：不新增 prompt 的续跑（用于重试/恢复）。
- `AgentContext = { systemPrompt, messages, tools }`；`AgentLoopConfig` 含 model、全部 hook、工具执行模式 `toolExecutionMode: "sequential" | "parallel"`（默认 sequential）。
- 循环结构（双层）：
  - 外层：turn 自然结束后若 `getFollowUpMessages` 返回消息则继续；
  - 内层：注入 steering 消息 → 流式请求 LLM（`transformContext` → `convertToLlm`）→ 增量事件透传 → 无 toolCall 则 turn 结束；有 toolCall 则走 `execution.ts` 批处理（支持 terminate 提前终止）→ `turn_end` → `prepareNextTurn` → `shouldStopAfterTurn`。
- 中止与错误：全程响应 `AbortSignal`，中止时构造 `stopReason: "aborted"` 的失败消息落 context 并保证事件序列收束到 `agent_end`（标杆同款做法，根治旧栈「子图失败静默收束」类问题）。

### 6.3 tools（模块 2）

- `ToolDescriptor`：`{ name, description, parameters: zodSchema → JSON Schema, execute(args, ctx), availability?: AvailabilitySignal[], risk: "read" | "write", executor: ExecutorRef }`。
  - 参数 schema 用 **zod**（仓库 devDep 已有），校验在 execution 内完成，校验失败作为 error toolResult 返回，不抛给 loop。
- `registry`：模块级注册表，`registerTool / listTools / getTool / clearTools`；`visibleTools()` 结合 availability 求值过滤出当前可挂给 LLM 的工具列表。
- `availability`：信号求值——`{ kind: "env", path: "ENV_VAR" }` / `{ kind: "config", path, check: "exists" | "available" }`，descriptor 声明前置，注册时不满足则该工具不可见（对齐标杆 descriptor-driven planning）。
- `execution`：`validateArgs → beforeToolCall(可阻断) → execute → afterToolCall(可改写/terminate)`，产出 `ToolResultMessage`；parallel 模式先全部 prepare 再并发执行，结果按 assistant 消息内原始顺序发消息。
- `boundary`：执行器引用 `{ kind: "core", executorId }`，为后续 plugin/mcp 工具预留判别联合。

### 6.4 sessions（模块 3）

- `sessionId`：`会话id = 时间戳-随机段`，如 `20261022-143000-a1b2c3`；同时保留可读 label（用户输入的主题或首条消息摘要）。
- 存储布局：`.agent-output/sessions/<sessionId>/` 下：
  - `meta.json`：`{ sessionId, label, provider, model, createdAt, updatedAt }`；
  - `transcript.jsonl`：append-only，每行一条 `{ type: "user" | "assistant" | "toolResult" | "event"?, ... }` 记录；
  - `permissions.json`：模块 4 的 remember 决策。
- `transcript`：提供 `appendTurn / loadContext / extractUserTurns`；`loadContext` 从 jsonl 重建 `AgentContext.messages` 供 `runAgentLoopContinue` resume；`extractUserTurns` 提取「user 输入 + assistant 最终文本 + 用量」供将来 TUI 展示历史。
- 写盘失败只记日志不抛错（会话持久化不能打断主流程，与仓库失败处理约定一致）。

### 6.5 permissions（模块 4）

- 规则模型（求值顺序从上到下，先命中先出）：
  1. **deny 规则**：工具名/参数前缀命中 → 直接拒绝，不给审批机会；
  2. **allowlist**：`permissions.json` 配置 `{ tool, argsPrefix? }` 列表（语义同现有 `agent/chat/permissions.ts` 的 allowlist，重新实现）；
  3. **risk 规则**：`risk: "read"` 且无 deny 命中 → 自动放行；`risk: "write"` → 需审批；
  4. 兜底：未分类工具按 write 处理（安全默认）。
- 决策类型：`{ decision: "allow" | "deny" | "ask", reason }`；`ask` 时通过 `ApprovalCallback` 询问（内核期提供 CLI 回调；将来 TUI 注入自己的回调）。
- `remember`：用户选择「总是允许」后把规则写入会话目录 `permissions.json`，同会话后续命中即放行（对齐现有 remember 语义，重新实现）。
- 挂点：以 `beforeToolCall` hook 形式接入 loop，权限模块本身不依赖 loop。

### 6.6 runner（组装件）

- `turn-runner.ts`：组装 `llm + loop + tools + sessions + permissions` 为 `runTurn(input, options)`：加载/创建会话 → 构建 context → 注册内置工具（本次只有一个 `echo` 示例工具 + `readFile` 只读工具用于演示权限差异）→ 跑 loop → 落 transcript → 返回最终消息与用量。
- 提供最小 CLI（`npx tsx agent/core/runner/cli.ts "你好"`）用于真实 LLM 冒烟。

## 7. 测试策略

- 测试运行器沿用仓库现状：**playwright test**（`npx playwright test agent/core`），不引入 vitest。
- 用 `MockStreamFn`（按脚本推送事件的假流）驱动 loop，断言完整事件序列、消息落序、steering 注入、terminate、abort、错误编码六条主路径。
- tools：zod 校验失败、before 阻断、after 改写、parallel 执行顺序四组单测。
- sessions：transcript 写读往返、context 重建等价性、user-turn 提取。
- permissions：规则表驱动测试（deny > allowlist > risk > 默认、remember 持久化）。
- 真实 LLM 冒烟：anthropic 与 deepseek-company 各一条，手动执行不进 CI。

## 8. 实现者的拍板（已替你决定，review 时可推翻）

- 新代码目录定为 `agent/core/`（旧 `agent/chat` 等同名冲突全部避开）。
- 参数校验用 zod 而非标杆的 typebox（仓库已有 zod，零新增依赖）。
- LLM 客户端用全局 fetch 自研（不引 @anthropic-ai/sdk，Anthropic 协议足够窄）。
- 内核期不接 TUI，验证入口是 runner CLI + 测试。
- 模块实现顺序：llm → loop → tools → sessions → permissions → runner。

## 9. 后续路线（本次之后的里程碑，仅列方向）

1. 模块 5 skills；模块 6 plugin 层（对齐 `packages/plugin-sdk` 的 plugin-entry 契约）。
2. 旧业务工具（ops/capability/diagnose/system/browser）逐个改写为 `agent/core/tools` 的 descriptor。
3. TUI/REPL 基于新事件流重写，旧栈退役后删除旧文件。
