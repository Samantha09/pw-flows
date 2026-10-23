# 对话式 Agent（终端 REPL，LLM 当大脑）设计规格

> 状态：待用户审核。审核通过后方可编写实施计划（plan）并进入编码。

## 1. 背景与目标

### 1.1 背景（现状实证）

- `agent/` 当前是一个**固定编排图**（`agent/graph.ts` 的 `StateGraph<AgentState>`，由 Supervisor 中央调度），入口 `runAgent()`（`agent/index.ts`）一次性接收 `goal` 跑完整条 explore→规划→生成→跑测→自修复链路，用户**无法中途介入，也无法连续追问**。
- 已有真实运行入口 `agent/run.spec.ts` + CLI `run` 子命令（分支 `feature/langgraph-agent` 最近 3 个提交），但那是**一次性批处理**，不是对话。
- `agent/llm/provider.ts` 的 `chatWithTools` 已定义，但**全仓无调用者**（各节点一律 `llm.chat()` 走纯文本 + JSON 解析）。且 `Message.content` 目前只支持 `string`，**无法承载 `tool_use` / `tool_result` 内容块**，故现有抽象**不支持多轮工具调用循环**。
- 现有高阶能力分别封装在 `agent/nodes/*.node.ts` 的导出函数里，签名统一为 `(state, config) => Promise<Partial<AgentState>>`（见 `supervisor.node.ts`、`test-planner.node.ts` 等）。
- 业务 ops 已通过 `registerOpsTools()` 注册为带 zod schema 的工具（`agent/tools/registry.ts` + `agent/tools/ops.tools.ts`），可经 `invokeTool(name, ctx, rawArgs)` 调用。
- 浏览器登录引导模式：`sitemapExplorerNode` 中先 `page.goto(state.env.baseUrl)` 再 `performLogin(page, state.env)`（`agent/utils/login.ts`）。

### 1.2 目标

新增一个**并列入口**：终端交互式对话 Agent。用户在终端用自然语言与一个「以 LLM 为大脑、以工具为手脚」的 Agent 多轮对话；Agent 自主决定调用哪些工具（探索站点 / 挖页 / 规划 / 生成代码 / 跑用例 / 修复 / 直接操作业务 ops），并把过程与结果讲给用户。会话内状态（sitemap、生成产物、计划、跑测结果）**跨轮累积**。

### 1.3 达成标准（验收口径）

- `npm run agent -- chat` 能进入终端对话，自动登录真实站点后常驻。
- 多轮往返：一句自然语言 → Agent 调用 0..N 个工具 → 文字回答 → 用户可继续追问。
- 至少暴露 6 个高阶能力工具（explore / mine / plan / generate / run / repair）+ 现有 ops 工具。
- `npx tsc --noEmit` 通过；新增代码有单测覆盖「工具循环」与「工具封装」。
- 不破坏现有 graph 闭环与 `run` 入口（回归既有 agent 单测）。

### 1.4 范围裁定

- **保留**现有 `graph.ts` 与 `runAgent()`（不改拓扑、不删代码）；chat 为**并列**新入口。
- **不做**流式输出、Web UI、多会话持久化（单进程内存态）。
- **准确性延后**（与既有裁定一致：Agent 生成的代码质量非本轮目标）。

## 2. 非目标

- 不重构 `agent/nodes/*.node.ts` 内部逻辑（能力工具仅**薄封装**其现有导出函数）。
- 不改 `runAgent` / `graph.ts` 的拓扑与状态机。
- 不做鉴权、多用户、对话历史落盘。
- 不自动 `git commit` 任何产物（沿用 CLAUDE.md §3）。

## 3. 范围与总体架构

### 3.1 拓扑

```
终端 stdin ──▶ REPL(readline) ──▶ AgentSession.runTurn(userInput)
                                       │ push user message
                                       ▼
                            ┌──── 工具循环（≤ maxHopsPerTurn）────┐
                            │ llm.chatWithTools(messages, tools)   │
                            │   ├─ 有 text        → 打印给用户      │
                            │   ├─ 无 toolCall    → 本轮结束        │
                            │   └─ 有 toolCall    → 逐个执行：      │
                            │        ├─ 能力工具（薄封装节点）      │
                            │        ├─ ops 工具（registry）        │
                            │        └─ 辅助工具（读文件/列产物）   │
                            │        结果 → tool_result 块回填      │
                            └──────────────────────────────────────┘
```

- `AgentSession` 持有：常驻 `page`、`llm`、`env`、跨轮累积的 `state: AgentState`、对话历史 `messages: Message[]`。
- 能力工具执行后，把返回的 `Partial<AgentState>` **合并回** `session.state`（跨轮可见，`/status` 可展示）。

### 3.2 浏览器与登录生命周期

- `agent/chat/main.ts` 用 `playwright` 的 `chromium.launch()` 起浏览器；`browser.newContext({ ignoreHTTPSErrors: true })`（对齐既有 `--ignore-https-errors` 教训）；`context.newPage()`。
- 启动即 `page.goto(env.baseUrl)` + `performLogin(page, env)`（复用 `agent/utils/login.ts`），登录一次，会话内常驻。
- 退出（`/exit` 或 Ctrl-C）时关闭 `context` + `browser`，释放资源。
- 复用 `loadDotEnv` 读取 `login.env`（登录）与 `agent.env`（LLM 凭据/模型），与 `agent/index.ts` 的加载方式一致。

## 4. LLM Provider 扩展（关键）

### 4.1 消息模型（`agent/llm/provider.ts`）

```ts
export type ContentBlock =
    | { type: 'text'; text: string }
    | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
    | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };

export interface Message {
    role: 'user' | 'assistant';
    /** 纯文本（旧用法，向后兼容）或结构化内容块 */
    content: string | ContentBlock[];
}
```

- **向后兼容**：各节点现有 `{ role: 'user', content: prompt }` 用法不变，`chat()` 只读 `string` 分支。

### 4.2 工具调用接口（改造 `chatWithTools`）

`chatWithTools` 现无调用者，可安全扩展其签名与返回类型：

```ts
export interface ToolTurn {
    /** 助手本轮文本（可能为空串） */
    text: string;
    /** 助手本轮请求的工具调用 */
    toolCalls: ToolCall[];
    /** 助手原始内容块，原样回填对话历史（含 tool_use） */
    assistantContent: ContentBlock[];
    /** 停止原因，便于诊断（end_turn / tool_use / max_tokens） */
    stopReason?: string;
}

export interface LLMProvider {
    /** 不变 */
    chat(messages: Message[], options?: ChatOptions): Promise<string>;
    chatWithTools(
        messages: Message[],
        tools: LlmTool[],
        options?: { temperature?: number; maxTokens?: number; system?: string }
    ): Promise<ToolTurn>;
}
```

- `system` 作为**独立参数**（Anthropic 的 system 是顶层字段，不能作为 message 角色）。
- `ClaudeProvider` 与 `KimiProvider` 底层都是 Anthropic SDK，映射一致：`tool_use` / `tool_result` 块直接透传 SDK 块；`stop_reason` 映射到 `stopReason`。
- `LlmTool` 即 §6.4 的 `{ name, description, inputSchema }`（JSON Schema）。

### 4.3 MockLLMProvider（供单测）

- 扩展 `MockLLMProvider` 为**可脚本化**：构造时传入一串 `ToolTurn` 队列，逐次调用弹出；队列耗尽时返回空 `toolCalls` 的终止轮。循环单测据此驱动「先 tool_use → 后 final text」的多轮序列。

## 5. 会话与工具循环（`agent/chat/`）

### 5.1 `AgentSession`

```ts
interface AgentSessionOptions {
    env: LoginEnv;
    page: Page;
    llm: LLMProvider;
    outputRoot?: string;
    /** 单轮工具循环上限，默认 25 */
    maxHopsPerTurn?: number;
    /** 破坏性工具是否免确认，默认 false */
    autoApprove?: boolean;
    /** 确认回调，可注入以便测试；默认走 readline 询问 y/n */
    confirm?: (prompt: string) => Promise<boolean>;
    logger?: AgentLogger;
}

class AgentSession {
    /** 跨轮累积状态，暴露给 /status */
    readonly state: AgentState;
    /** 处理一句用户输入，跑完整个工具循环 */
    runTurn(input: string): Promise<void>;
    /** 清空对话历史，保留 page / state */
    reset(): void;
}
```

### 5.2 `runTurn` 流程

1. `messages.push({ role: 'user', content: input })`。
2. 循环（计 hop，`hop < maxHopsPerTurn`）：
   1. `turn = await llm.chatWithTools(messages, toolDefs, { system })`。
   2. `messages.push({ role: 'assistant', content: turn.assistantContent })`。
   3. 若 `turn.text` 非空 → 打印。
   4. 若 `turn.toolCalls` 为空 → 本轮结束，返回。
   5. 否则逐个工具：打印「⚠ 调用工具：`<name>` 参数 `<json>`」→（破坏性且未 `autoApprove` → `await confirm(...)`）→ 执行 → 收集 `tool_result` 块（成功 `content` 为结果摘要；异常 `is_error: true`）。
   6. `messages.push({ role: 'user', content: toolResultBlocks })`，继续下一 hop。
3. hop 超限：打印告警，并把「已达单轮工具调用上限」作为一条消息回喂，结束本轮（不终止会话）。

### 5.3 系统提示词（`agent/chat/system.prompt.ts`）

- 中文编写（CLAUDE.md §1）。内容包含：
  - 身份：`pw-flows` 测试自动化助手，通过工具操作真实站点并生成测试代码。
  - 可用工具清单（由 §6 提供）。
  - 行为准则：真实副作用需谨慎；失败要如实报告；产物不自动提交；**页面切换走菜单/Tab 点击而非 `page.goto` 直接跳转**（纳入既有记忆 [[no-direct-goto-navigation]]）；不故意锁真实账号。
  - 引导：先探索再动手；一次工具调用只做一件事；用工具结果推进而非臆测。

## 6. 工具集

### 6.1 能力工具（薄封装节点）

| 工具名 | 包装节点 | 参数 | 返回摘要 |
|---|---|---|---|
| `explore_sitemap` | `sitemapExplorerNode` | – | 发现 N 个页面 |
| `mine_page` | `pageMinerNode` | `url?` / `title?` | 生成 page 文件路径 |
| `plan_tests` | `testPlannerNode` | `goal?` | 计划步数 |
| `generate_code` | `routeCoderNode` | – | 生成 route/spec 路径 |
| `run_tests` | `testRunnerNode` | `specPath?` | 通过/失败 + 失败摘要 |
| `repair_failures` | `debuggerNode` | – | 修复项数 |
| `scout` | `scoutRunnerNode` | – | 侦察页数 |

- 执行方式：构造 `config = { configurable: { page, llm, outputRoot, logger, runner } }`，调用节点函数 `node(session.state, config)`，把返回的 `Partial<AgentState>` 合并进 `session.state`，向 LLM 返回一段文本摘要。

### 6.2 ops 工具

- 沿用 `registerOpsTools()` 注册表，经 `invokeTool(name, { page, state: session.state }, args)` 调用；其 zod schema 直接转 JSON Schema 暴露给 LLM。
- **破坏性判定**：名称/参数命中写操作集合（`delete*` / `send*` / `bind*` / `set*Enabled` / `add*` 等）即视为破坏性，需确认（见 §10）。

### 6.3 辅助工具

| 工具名 | 作用 |
|---|---|
| `read_file` | 读工作区文本文件（限定仓库根内） |
| `list_generated` | 列 `maf/modules/agent-generated`、`routes/agent-generated` 下的产物 |

### 6.4 工具定义与 schema 适配（`agent/chat/tool-schema.ts`）

- registry 的 `Tool`（zod schema）→ LLM 的 `LlmTool`（JSON Schema）。
- 使用 `zod-to-json-schema`（已在依赖树中，`require.resolve` 通过）；能力/辅助工具手写 JSON Schema。

## 7. REPL 与 CLI

### 7.1 `agent/chat/main.ts`

- 组装：`loadDotEnv` → `createDefaultLLM`（复用 `agent/index.ts` 的 provider 选择逻辑，读 `agent.env`）→ `chromium.launch()` → context/page → `performLogin` → `new AgentSession(...)` → 进入 REPL。
- `agent/chat/repl.ts`：Node `readline` 循环，**多行/粘贴输入**（决策 D3）：
  - 主提示符 `pw-flows> `；续行提示符 `...> `。
  - **续行规则**：若当前行以续行符 `\` 结尾，则剥掉 `\` 进入续行，累积到缓冲区，直到某行不以 `\` 结尾才提交整块给 `session.runTurn(...)`。
  - **粘贴**：终端 bracketed paste 会把整块 paste 作为一次 `line` 事件送达；REPL 直接作为单条输入处理（无需特殊分支）。
  - 内建命令（**仅在缓冲区为空时**识别整行）：`/help`、`/exit`（别名 `/quit`）、`/status`（打印 state 摘要 + 已生成产物数）、`/tools`（列可用工具）、`/reset`（清空对话历史）。
  - 其他输入 → `await session.runTurn(text)`。
  - Ctrl-C / `/exit` → 关闭浏览器并退出。Ctrl-C 在续行中退化为「放弃当前缓冲区」而非退出进程。

### 7.2 CLI 接线（`agent/cli.ts`）

新增 `chat` 子命令（在现有 `run` 之后、`pipeline` 之前注册）：

```ts
addCommonOptions(
    program
        .command('chat')
        .description('进入终端对话式 Agent（LLM 带工具，多轮交互）')
        .option('--auto-approve', '破坏性工具免确认，直接执行')
        .option('--max-hops <n>', '单轮工具循环上限，默认 25')
).action(async (options: RunOptions) => {
    loadEnvFiles(options);
    const code = await runChat(options); // spawn `npx tsx agent/chat/main.ts`，stdio inherit
    process.exit(code);
});
```

- `RunOptions` 增加 `autoApprove?: boolean; maxHops?: string;`。
- `buildEnv` 增加映射：`autoApprove → AGENT_CHAT_AUTO_APPROVE`、`maxHops → AGENT_CHAT_MAX_HOPS`。
- **注意**：chat 是常驻交互进程，`runChat` 需 `stdio: 'inherit'` 且**不**走 `--reporter=list`（沿用「跑主路线测试不加 reporter=list」的约定不适用于此，但 chat 本身不跑 Playwright reporter）。
- 与 `runSpec` 的区别：chat 直接 `npx tsx agent/chat/main.ts`（不经过 Playwright test runner），捕获退出码。

## 8. 接口与数据结构汇总

- `ContentBlock`、`ToolTurn`、`Message`（§4）。
- `LlmTool = { name: string; description: string; inputSchema: unknown }`（复用 `provider.ts` 既有 `Tool` 形状）。
- `AgentSessionOptions`、`AgentSession`（§5.1）。
- `toLlmTool(tool: Tool): LlmTool`、`toLlmTools(tools: Tool[]): LlmTool[]`（§6.4）。

## 9. 错误处理

- **工具执行抛错**：捕获 → 作为 `tool_result(is_error: true)` 回喂 LLM，让其自行解释/换招；**不终止会话**。
- **LLM 调用失败**：打印错误，保留会话与 state，允许用户重试或 `/reset`。
- **浏览器崩溃/断连**：提示用户；第一版仅提示「请重启 chat」，不做自动重连（`/reconnect` 列为后续可选）。
- **登录失败**：启动阶段 `performLogin` 抛错 → 打印并退出（复用既有报错）。
- **页面切换规范**：能力工具与 ops 内部若需导航，遵循「菜单/Tab 点击」约定，不直接 `page.goto`（系统提示词亦明示）。

## 10. 安全

- **每次工具调用先打印再执行**（工具名 + 参数 JSON）。
- **破坏性工具默认需确认**：命中写操作集合时，走 `confirm()` 询问 `y/n`；`--auto-approve` 或 `AGENT_CHAT_AUTO_APPROVE=true` 关闭确认。
- **产物不自动提交**（CLAUDE.md §3）。
- **不故意锁真实账号**（沿用既有教训 [[easy-to-trigger-test-cases]]）；对话中涉及登录失败/弱口令场景，引导使用 `proxyRequest` + 假账号。
- `agent.env` / `~/.zshrc` 含真实凭据，作为机密对待，不写入日志、不外传。

## 11. 测试策略

### 11.1 单元测试

- **provider 扩展映射**：`ContentBlock` ↔ SDK 块映射、`system` 透传、`ToolTurn` 组装（用 fake client / 纯映射函数，不真调网络）。
- **MockLLMProvider 脚本化**：按序返回多个 `ToolTurn`；队列耗尽返回终止轮。
- **工具循环 `runTurn`**：
  - 注入脚本化 LLM（先 `tool_use` 后 `final text`），断言消息序列、工具被调用、`tool_result` 回填、`state` 合并。
  - 注入 `confirm` 断言破坏性工具的**确认路径**（拒绝时工具不执行）与 `autoApprove` 直通路径。
  - hop 超限路径：断言循环收敛并回喂告警。
- **能力工具封装**：stub 节点返回固定 `Partial<AgentState>`，断言合并进 `state` 且返回摘要文本。
- **schema 适配**：`toLlmTool` 对给定 zod schema 产出预期 JSON Schema 关键字段。
- **REPL 输入解析**：把「续行符累积 / 内建命令识别 / 缓冲区空时才算命令」提纯为纯函数（`feedLine(buffer, line) → { submit?: string; nextBuffer: string; command?: string }`）后单测，覆盖多行续行、粘贴整块、命令前缀歧义。

### 11.2 集成测试

- **脚本化对话**：MockLLM 多轮 + stub page + stub runner，仿真一句输入触发工具链并断言 `state` 演进与终态（不起真实浏览器、不跑真实 Playwright）。

### 11.3 类型检查

- `npx tsc --noEmit`（每次改动后）。

### 11.4 运行方式

- 单测：**精确指定 spec 文件**，例如 `npx playwright test agent/chat/session.spec.ts --workers=1 --reporter=list`；**不整跑** `npx playwright test agent`（含真实扫描/项目生成副作用，见 [[agent-test-narrow-scope]]）。
- 真实：`npm run agent -- chat`（需用户授权；对齐 `run` 入口的「真实副作用需确认」口径）。

## 12. 文件清单（预计）

```
agent/llm/provider.ts              改：ContentBlock / ToolTurn / Message / chatWithTools 签名
agent/llm/claude.provider.ts       改：块映射 + system 透传 + ToolTurn 组装
agent/llm/kimi.provider.ts         改：同上
agent/llm/mock.provider.ts         改：脚本化 ToolTurn 队列
agent/chat/main.ts                 新：入口（env → browser → login → session → repl）
agent/chat/session.ts              新：AgentSession + runTurn 工具循环
agent/chat/repl.ts                 新：readline 循环 + 内建命令
agent/chat/tools.ts                新：能力工具 + 辅助工具注册与执行
agent/chat/tool-schema.ts          新：zod → LlmTool(JSON Schema) 适配
agent/chat/system.prompt.ts        新：系统提示词
agent/cli.ts                       改：chat 子命令 + RunOptions/buildEnv 扩展
+ 各 *.spec.ts 单测（provider 映射、session、tools、tool-schema、repl 命令）
```

## 13. 验收标准

1. `npm run agent -- chat` 可进入对话并完成至少一次「自然语言 → 调工具 → 回答」往返（真实或仿真环境）。
2. 多轮 `state` 累积可见（`/status` 显示 sitemap / 产物增长）。
3. 所有新增单测通过；`npx tsc --noEmit` 退出码 0。
4. 不破坏现有 graph / `run` 入口（既有 agent 单测回归通过）。

## 14. 回滚方案

- 全部为**新增**文件 + provider 的**向后兼容**扩展。若有问题，回滚涉及 provider 的改动即可（`chat()` 与旧节点零影响）。
- chat 入口**独立于** graph：删除 `agent/chat/` 与 `cli.ts` 的 `chat` 子命令即可完全移除，不留残留。

## 15. 风险

- **R1 LLM 工具调用不稳**（尤其 Kimi 的 `tool_use` 兼容性）：先小步验证 `KimiProvider.chatWithTools` 能返回 `tool_use`；若不稳定，回退到「文本内 JSON 指令」式伪工具协议（不依赖原生 tool_use）。
- **R2 破坏性 ops 被误调**：确认门 + 逐调用打印缓解；`--auto-approve` 需用户显式开启。
- **R3 单轮 hop 过多**导致费用/时长暴涨：`maxHopsPerTurn` 上限（默认 25）+ 每步打印，用户可中断。
- **R4 常驻进程资源泄漏**：退出路径统一关闭 context/browser；Ctrl-C 亦绑定清理。

## 16. 已确认决策（原开放决策点）

- **D1 破坏性工具确认**：**默认开启确认**（安全优先），每次执行前打印工具名 + 参数并询问 `y/n`；`--auto-approve` / `AGENT_CHAT_AUTO_APPROVE=true` 关闭确认。
- **D2 第一版工具面**：**暴露全部 6 个能力工具**（`explore_sitemap` / `mine_page` / `plan_tests` / `generate_code` / `run_tests` / `repair_failures`，外加 `scout`）+ ops 工具 + 辅助工具。
- **D3 输入形式**：**多行/粘贴**（续行符 `\` 累积多行，bracketed paste 整块作为单条输入），实现见 §7.1。
