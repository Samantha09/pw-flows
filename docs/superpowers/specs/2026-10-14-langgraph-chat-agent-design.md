# 对话式 Agent 迁移到 LangGraph 框架 — 设计说明（spec）

- 日期：2026-10-14
- 状态：已按实测修订（core 版本锁 + interrupt 检测/resume 细节），待用户复核
- 相关：本 spec 取代 `docs/superpowers/specs/2026-10-14-conversational-agent-design.md`（其描述的「手写工具循环 + Anthropic SDK」实现将被本方案改写）。

## 1. 背景与目标

### 1.1 背景

仓库内当前存在两套 Agent 运行时，成熟度不一致：

| 组件 | 位置 | 运行时 | 是否使用框架 |
|---|---|---|---|
| 流程 Agent（Supervisor + 8 个节点） | `agent/graph.ts` | LangGraph `StateGraph<AgentState>` | 是 |
| 对话 Agent | `agent/chat/` | 手写 ReAct 循环（`session.ts`）+ 自研 Provider | 否 |

对话 Agent 的「手写循环」指：`agent/chat/session.ts` 里 `runTurn()` 用 `while` 循环逐跳调用 `llm.chatWithTools()`、手动解析 `toolCalls`、手动回填 `tool_result`、手写 `maxHopsPerTurn` 收敛、手写破坏性工具 y/n 确认。LLM 侧则自研了 `LLMProvider` 接口、`ClaudeProvider` / `KimiProvider`，以及 `zod`→JSON Schema 的手工转换 `tool-schema.ts`。这些都是框架已原生提供的能力。

### 1.2 目标

把对话 Agent **重建在 LangGraph 预制 `createReactAgent` 之上**，做到：

1. ReAct 循环、工具执行、消息回填、跳数收敛全部交给框架，不再手写。
2. LLM 全量迁移到 LangChain `ChatAnthropic`，删除自研 Provider 与手搓 schema 适配。
3. 破坏性工具的确认门改用 LangGraph 原生 `interrupt()` / `Command({ resume })`（HITL），替换手写 y/n 回调。
4. CLI 对外契约（`agent chat` 子命令、环境变量）保持不变。

### 1.3 非目标（YAGNI）

- 不改动流程 Agent（`agent/graph.ts`）的编排结构；本次只把它用的 LLM 从自研 Provider 换成 `ChatAnthropic`。
- 不引入 LangGraph 的持久化存储后端（Postgres 等）；仅用内存 `MemorySaver`。
- 不新增对话 Agent 的业务能力；能力工具集与 ops 工具集保持不变。
- 不做流式（streaming）输出。

### 1.4 范围

「重做对话 Agent + 全量模型栈迁移」。影响面见 §3。

## 2. 术语与约束

- **能力工具（capability tool）**：对既有节点函数（`sitemap-explorer` / `page-miner` / `test-planner` / `route-coder` / `test-runner` / `debugger` / `scout-runner`）的薄封装，供对话 Agent 调用。
- **ops 工具**：`agent/tools/registry.ts` 注册的 `Tool`（`appCardExists`、`sendProxyRequest` …），复用既有业务操作。
- **破坏性工具**：会改写被测产品状态的 ops（fail-closed 白名单判定，见 §6.4）。
- **框架版本约束**：`@langchain/core@^0.3.80`、`@langchain/langgraph@^0.2.74`、`@langchain/langgraph-checkpoint@0.0.18`。本次迁移**不升级 langgraph / checkpoint 的大版本**；`@langchain/core` 由已装的 `0.2.36` **升到 `0.3.80`**——原因见下，`0.3.80` 落在 `langgraph@0.2.74` 自身的 peer 范围 `>=0.2.36 <0.3.0 || >=0.3.40 <0.4.0` 内，属允许组合。
  - **为何必须升 core**：`langgraph@0.2.74` 的消息归约器（`graph/message.cjs` / `pregel/messages.cjs`）依赖 `@langchain/core` 的 `BaseMessage.getType()` 与 `isToolMessage` 导出，而 `core@0.2.36` 两者皆无（只有 `_getType`）→ 运行即抛 `TypeError: m.getType is not a function` / ESM `does not provide an export named 'isToolMessage'`。实测 `core@0.3.80 + langgraph@0.2.74` 可正常 `import`、编译并运行 `createReactAgent`。

## 3. 影响面（blast radius）

### 3.1 删除

- `agent/llm/provider.ts`、`agent/llm/claude.provider.ts`、`agent/llm/kimi.provider.ts`、`agent/llm/message-mapper.ts`、`agent/llm/mock.provider.ts`
- 对应测试：`agent/llm/provider.spec.ts`、`agent/llm/kimi.provider.spec.ts`
- `agent/chat/session.ts`、`agent/chat/tool-schema.ts`（+ 各自 `.spec.ts`）
- devDependencies 中的 `@anthropic-ai/sdk`（仅上述两个 Provider 使用）

### 3.2 新增

- `agent/llm/chat-model.ts`：`createChatModel(provider?)` 工厂，返回 LangChain `BaseChatModel`。
- `agent/llm/mock-chat-model.ts`：脚本化的 `BaseChatModel` 测试替身，取代 `MockLLMProvider`。
- `agent/chat/graph.ts`：`buildChatGraph(...)`，封装 `createReactAgent`。
- `agent/chat/runner.ts`：会话持有者 `ChatRunner`，负责 invoke / 中断检测 / resume、领域状态维护。

### 3.3 改造

- `agent/index.ts`：`createDefaultLLM` → `createChatModel`（返回 `BaseChatModel`）。
- 流程节点：`agent/nodes/{sitemap-explorer,page-miner,test-planner,route-coder,debugger,scout-runner}.node.ts` 与 `agent/utils/test-data-generator.ts`：`llm.chat([...], { maxTokens })` → `model.invoke([new HumanMessage(prompt)], { maxTokens })` 后取 `.text`。
- `agent/chat/capability-tools.ts`：由返回 `{ patch, summary }` 的自研结构，改为产出 LangChain `StructuredTool`（仍薄封装同一批节点函数）。
- `agent/chat/repl.ts`：由「等待 `runTurn` 返回」改为「等待 `ChatRunner.turn()`，期间若发生中断则弹出确认」。
- `agent/chat/main.ts`：由「组装 `AgentSession`」改为「组装 `ChatRunner`（内含 `MemorySaver`）」。
- 测试：`agent/graph.spec.ts`、各 `*.node.spec.ts`、`agent/recorder/*.spec.ts`、`agent/chat/*.spec.ts` 改用 `MockChatModel`。
- `agent/cli.ts`：**对外不变**（`chat` 子命令仍 spawn `agent/chat/main.ts`；`--auto-approve` / `--max-hops` / `AGENT_CHAT_*` 语义保留）。

## 4. 依赖方案

- **新增 `@langchain/anthropic@^0.3.34`**（devDependencies）。
  - 其 peerDependencies 为 `@langchain/core >=0.2.21 <0.4.0`，与升级后的 `core@^0.3.80`、`langgraph@0.2.74` 兼容，**无需升级大版本**。
  - 它自带 `@anthropic-ai/sdk@^0.37.0` 作为依赖，故从顶层 devDependencies 移除 `@anthropic-ai/sdk` 后，SDK 仍间接可用。
- **不选 `@langchain/anthropic@1.x`**：其 peer 要求 `core@^1.0.0`，会连带升级 `core` / `langgraph` 大版本，波及稳定的流程 Agent，风险不可接受。

> 实施首步须用 `ChatAnthropic` 的类型定义核实自定义 base URL 的字段名（预期为 `anthropicApiUrl`；若否，则改用 `clientOptions.baseURL`）与 `maxTokens` 传参位置。

## 5. 架构与组件

### 5.1 模型层（`agent/llm/chat-model.ts`）

`createChatModel(provider?: 'claude' | 'kimi'): BaseChatModel`

- 先 `loadDotEnv('agent.env')`（不覆盖已有环境变量），再按 `provider ?? AGENT_LLM_PROVIDER ?? 'kimi'` 选择。
- Claude：`new ChatAnthropic({ apiKey: ANTHROPIC_API_KEY, model: AGENT_LLM_MODEL ?? 'claude-3-5-sonnet-20241022' })`。
- Kimi：`new ChatAnthropic({ apiKey: ANTHROPIC_AUTH_TOKEN_KIMI, anthropicApiUrl: ANTHROPIC_BASE_URL_KIMI, model: ANTHROPIC_MODEL_KIMI ?? 'kimi-k2.5' })`（Kimi 端点为 Anthropic 兼容）。
- 缺失凭据时抛中文错误，行为对齐原 `ClaudeProvider` / `KimiProvider`。

**输入**：可选 `provider`。**输出**：`BaseChatModel`。**错误**：缺凭据抛 `Error`。

### 5.2 状态归属（核心决策）

`createReactAgent` 的图 state 仅承载 `messages`（+ 可选 `structuredResponse`），而领域状态（`sitemap`、`generatedPages`、`testResults` …）字段众多。决策：

> **领域 `AgentState` 仍由进程内会话持有者 `ChatRunner` 持有**；工具的副作用只经闭包访问该状态，图的 state 只存 `messages` 与检查点。

理由：迁移面最小；与既有 `AgentSession` 的「state 持有在会话对象」一致；`interrupt` / `resume` 只需线程住 `messages`，无需把领域字段塞进图 state。被否决的备选：
- 用 `createReactAgent` 的 `stateSchema` 扩展注解、工具返回 `Command({ update })` 写回：更「原生」但复杂度高，YAGNI。
- 塞进 `structuredResponse`：语义不符，排除。

### 5.3 对话图（`agent/chat/graph.ts`）

```
buildChatGraph({ model, tools, checkpointer }) =>
    createReactAgent({ llm: model, tools, prompt: CHAT_SYSTEM_PROMPT, checkpointer })
```

- 工具数组 = 能力工具（`StructuredTool`）+ ops 工具（`tool(handler, { name, description, schema })`，直接喂 zod schema，删除 `tool-schema.ts`）。
- `prompt` = 现有 `agent/chat/system.prompt.ts` 的 `CHAT_SYSTEM_PROMPT`。
- 内部即 `agent` 节点 + `ToolNode` + `toolsCondition` 路由，跳数收敛由图的递归上限 + `maxHops` 语义承接（见 §6.3）。

### 5.4 HITL 确认门（§6.4 详解）

破坏性工具内部先 `interrupt(...)`，`resume` 值为 `accept` 才执行副作用。`checkpointer` 用 `MemorySaver`，每会话一个 `thread_id`。

> **实测结论（langgraph 0.2.74 + core 0.3.80）**：工具内 `interrupt()` **确实能暂停图**——`invoke` 首次返回时工具体停在 `interrupt()` 前，`sideEffects` 为空；`resume` 后工具体被**重入从头执行**，`interrupt()` 返回 resume 值，副作用发生。机制成立。
>
> 但有两个 0.2.74 的行为细节必须在实现里做对（见 §5.5 / §6.1）：
> 1. **中断不体现在 `invoke()` 返回值上**——返回对象只有 `messages`，没有 `__interrupt__`。必须用 `await graph.getState(config)` 检测。
> 2. **`resume` 值不能为假值**——`new Command({ resume: false })` 会抛 `EmptyInputError: Received empty Command input`。必须把答复包成对象（如 `{ accept: boolean }`）再传。

### 5.5 会话持有者（`agent/chat/runner.ts`）

`ChatRunner` 职责：

- 持有领域 `AgentState`、`logger`、`page`、能力/ops 工具的落地实现。
- `turn(input: string): Promise<void>`：把输入包成 `HumanMessage` 后 `graph.invoke({ messages: [new HumanMessage(input)] }, { configurable: { thread_id }, recursionLimit })`；
  - **中断检测**：`invoke` 返回后调用 `await graph.getState(config)`，若 `state.next.length > 0` 且 `state.tasks[].interrupts[]` 含载荷，则视为命中断断（`invoke` 返回值本身不含 `__interrupt__`，不可依赖）。
  - **确认与续跑**：取 `interrupts[0].value`（即工具 `interrupt(...)` 的入参）经注入的 `confirm` 回调取得用户答复，再 `graph.invoke(new Command({ resume: { accept: <boolean> } }), config)` 续跑；循环「invoke / getState 检测 / resume」至 `state.next` 为空，本轮结束。**resume 值必须是真值对象**（假值抛 `EmptyInputError`）。
- `reset()`：清空会话 messages（并重置 checkpointer 线程或换 `thread_id`）。
- `listTools()`：供 REPL `/tools`。
- 暴露 `state`、`messages`（沿用现有 REPL `/status` 字段）。

## 6. 关键机制

### 6.1 数据流

```
REPL 输入
  → ChatRunner.turn(text)
  → graph.invoke({ messages: [new HumanMessage(text)] }, { configurable: { thread_id }, recursionLimit })
  → [内部] agent 节点 → tools 节点 → agent …（框架驱动，跳数受递归/上限约束）
      ↳ 破坏性工具：interrupt(...) 暂停
  → graph.getState(config)：若 next 非空且 tasks[].interrupts 有载荷 → confirm 询问
      → graph.invoke(new Command({ resume: { accept } }), config) 续跑（工具重入，interrupt 返回该值）
  → 循环至 next 为空，本轮结束；工具副作用已闭合回写 ChatRunner 的领域 state
```

### 6.2 工具契约

- 能力工具：`StructuredTool`，`name` / `description` / `schema` 与原 `CapabilityTool` 一致；执行既有节点函数（经闭包拿到 `page` / `model` / `outputRoot` / `logger` 与领域 state），返回一行中文摘要文本作为工具结果。
- ops 工具：`tool(handler, { name, description, schema: inputSchema })`；`handler` 用 `inputSchema.parse` 后的参数调用原 ops。
- 保持原有 `summarize(...)` 中文摘要不变。

### 6.3 跳数收敛

- 保留 `--max-hops` / `AGENT_CHAT_MAX_HOPS`（默认 25）的对外语义：映射为单轮 `graph.invoke` 的 `recursionLimit`（LangGraph 递归上限，超限抛 `GraphRecursionError`），由 `ChatRunner` 捕获后转为回喂提示。
- 超限时不终止会话：回喂一条中文系统提示（与原实现一致），交还 REPL。

### 6.4 破坏性判定与凭据脱敏（沿用）

- **判定**：沿用 `capability-tools.ts` 的 fail-closed 白名单——能力工具永不需确认；ops 工具除非命中只读白名单（`appCardExists`、`discoverAppInterfaces`），一律视为破坏性。
- **脱敏**：沿用 `redactArgs` / `safeArgsText`（`SENSITIVE_KEY` 正则命中字段值替换为 `***`），保证 token / 密码不落日志与确认提示。
- **确认门**：仅破坏性且非 `autoApprove` 才 `interrupt`；`autoApprove` 通过**不调用** `interrupt` 直接执行副作用实现。

## 7. 错误处理

- **工具抛错**：交由 `ToolNode` 转成 `ToolMessage(status: 'error')` 回喂模型（不再手写 try/catch 回填）。
- **`GraphInterrupt` 保护**：`interrupt()` 靠抛异常传播，工具内**不得**用 try/catch 吞掉它；如需捕获，必须在 catch 中重新抛出。`interrupt` 之后的副作用代码路径不再包 try。
- **模型/网络错误**：向 REPL 抛出中文错误信息，会话不崩。
- **缺凭据**：`createChatModel` 启动即抛，`main()` 捕获后 `exit(1)`（对齐现行行为）。
- **RESUME 一致性错误**：不吞、不重试，直接向上抛。

## 8. 测试策略

全部用例精确指定 spec 文件运行（`npx playwright test <spec> --workers=1 --reporter=list`），**不整跑 `agent`**（含真实扫描/项目生成副作用）。

### 8.1 单元

- `MockChatModel`（脚本化 `AIMessage` 序列 + `tool_calls`）驱动 `ChatRunner`：
  1. 工具循环：执行工具 → 合并副作用 → 回填结果 → 末轮结束。
  2. 破坏性工具：`interrupt` 触发 → 用户拒绝 → **不执行**副作用。
  3. `autoApprove`：破坏性工具直接执行。
  4. 工具抛错：回喂 `error`，会话不抛。
  5. 每轮都请求工具：在跳数上限收敛并回喂中文提示。
  6. 凭据脱敏：命中的 token/密码不出现在日志明文，非敏感字段保留。
- `repl` 的 `feedLine` 纯函数用例保持不变。
- `capability-tools`：`isDestructiveTool` 白名单用例（含 4 个真实写 ops fail-closed）保持不变，改为断言 `StructuredTool` 形态。
- `agent/llm/chat-model.spec.ts`：`createChatModel` 的 provider 选择与缺凭据报错（不打真实网络，仅校验构造参数/抛错）。

### 8.2 图级集成

- 用 `createReactAgent` + `MemorySaver` 跑一次**真实 interrupt/resume 往返**：构造一个必然触发破坏性确认的场景，断言首次 `invoke` 后 `await graph.getState(config)` 的 `next` 非空且 `tasks[].interrupts` 含确认载荷（注意：`invoke` 返回值本身不含 `__interrupt__`）；`Command({ resume: { accept: true } })` 后副作用发生、`{ accept: false }` 后副作用不发生。

### 8.3 回归

- 迁移后，流程节点相关 spec（`*.node.spec.ts`、`graph.spec.ts`）改用 `MockChatModel` 后必须全绿，证明全量模型栈迁移未破坏流程 Agent。

## 9. 验收标准

1. 对话 Agent 由 `createReactAgent` 驱动；`agent/chat/session.ts` 的手写循环不再存在。
2. 破坏性工具确认由 `interrupt()` / `Command({ resume })` 完成，且拒绝路径确实不产生副作用。
3. 自研 `LLMProvider` / `ClaudeProvider` / `KimiProvider` / `message-mapper` / `tool-schema` 已删除，全仓无残留引用。
4. `agent chat` 子命令行为不变：`--auto-approve`、`--max-hops`、`AGENT_CHAT_*` 生效；`/help` `/status` `/tools` `/reset` `/exit` 可用。
5. `npx tsc --noEmit` 通过（TS strict，ES2022 / Node16）。
6. §8 全部用例在指定 spec 上通过。
7. `@langchain/langgraph` / `@langchain/langgraph-checkpoint` 大版本未变；`@langchain/core` 由 `0.2.36` 升至 `^0.3.80`（仍在 langgraph 0.2.74 的 peer 范围内）。

## 10. 回滚方案

- 全部改动集中在 `agent/` 目录，`maf/`、`routes/`、`demo-apps/` 不触碰。
- 在独立分支（现 `feature/langgraph-agent`）上进行；如需回退，`git revert` 相关提交或整体回退该分支即可恢复到手写实现。
- 依赖新增 `@langchain/anthropic` 与移除 `@anthropic-ai/sdk` 均记录在 `package.json` / `package-lock.json`，回滚时一并还原。
