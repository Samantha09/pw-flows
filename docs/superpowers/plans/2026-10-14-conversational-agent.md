# 对话式 Agent（终端 REPL）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: 使用 superpowers:executing-plans 逐任务实现（本仓库无子代理工具，Native 就地执行）。

**Goal:** 为 `agent/` 新增并列入口 `npm run agent -- chat`——LLM 带工具大脑、终端多轮对话、会话内状态累积。

**Architecture:** 新增 `agent/chat/` 子系统。扩展 `agent/llm/provider.ts` 支持结构化内容块与多轮工具调用（`chatWithTools` 返回 `ToolTurn`）。`AgentSession` 跑工具循环，复用现有 `nodes/*.node.ts` 导出函数（薄封装为能力工具）与 `tools/registry.ts`（ops 工具）。浏览器常驻 + 登录引导复用 `utils/login.ts`。REPL 用 Node `readline`（多行/粘贴）。

**Tech Stack:** TypeScript strict/ES2022/Node16、Playwright、Anthropic SDK、`@langchain/langgraph`（仅节点复用，不改图）、zod + `zod-to-json-schema`、Node `readline`。

**Spec:** `docs/superpowers/specs/2026-10-14-conversational-agent-design.md`

## Global Constraints

- 提示词/注释/日志/提交信息全部中文；变量/函数/类名英文；文件名 kebab-case。
- TypeScript 严格模式，`target: ES2022`，`module: Node16`；改完跑 `npx tsc --noEmit`。
- 不自动 `git commit` 生成产物；每任务代码可提交（中文 commit）。
- 不触碰 `maf/`、`routes/` 下既有稳定代码与生成产物；不改 `graph.ts`/`runAgent` 拓扑。
- 不故意锁真实 Dify 账号；涉及登录失败/弱口令引导用假账号 + proxyRequest。
- `agent.env`/`~/.zshrc` 凭据视为机密，不进日志、不外传。
- 单测**精确指定 spec 文件**，禁止整跑 `npx playwright test agent`。
- 破坏性工具默认需人工确认（D1）；第一版暴露全部 6 能力工具（D2）；输入支持多行/粘贴（D3）。

## Review Focus

- **工具循环不收敛**：LLM 每轮都返回 `tool_use` → 必须由 `maxHopsPerTurn` 收敛并回喂告警，不能死循环。
- **确认门被绕过**：破坏性 ops 在 `autoApprove=false` 时必须走 `confirm`，用户拒绝时**不得执行**。
- **工具抛错终止会话**：工具异常必须转为 `tool_result(is_error)` 回喂，会话继续。
- **消息块映射错位**：`tool_result.tool_use_id` 必须对上上一轮 assistant 的 `tool_use.id`，否则 SDK 报错。
- **凭据泄漏**：日志/工具摘要不得打印 `agent.env`/`login.env` 内容。

## 文件结构

```
agent/llm/provider.ts           改：ContentBlock / Message(content 联合) / ToolTurn / chatWithTools 签名
agent/llm/claude.provider.ts    改：块映射 + system 透传 + ToolTurn 组装
agent/llm/kimi.provider.ts      改：同上
agent/llm/mock.provider.ts      改：脚本化 ToolTurn 队列（兼容旧字符串构造）
agent/chat/tool-schema.ts       新：zod Tool → LlmTool(JSON Schema)
agent/chat/capability-tools.ts  新：6 能力工具薄封装 + isDestructiveTool
agent/chat/system.prompt.ts     新：系统提示词
agent/chat/session.ts           新：AgentSession + runTurn 循环
agent/chat/repl.ts              新：输入解析纯函数 + readline 循环
agent/chat/main.ts              新：入口组装（env→browser→login→session→repl）
agent/cli.ts                    改：chat 子命令 + RunOptions/buildEnv
+ 各 *.spec.ts 单测
```

---

### Task 1: Provider 扩展（内容块 + ToolTurn）

**Files:**
- Modify: `agent/llm/provider.ts`
- Modify: `agent/llm/claude.provider.ts`、`agent/llm/kimi.provider.ts`、`agent/llm/mock.provider.ts`
- Test: `agent/llm/provider.spec.ts`（扩展）

**Interfaces:**
- Produces: `ContentBlock`、`ToolTurn`、`Message.content: string | ContentBlock[]`、`chatWithTools(messages, tools, options?) => Promise<ToolTurn>`；`toSdkContent(content)` 私有映射。

- [ ] **Step 1:** 扩展 `provider.ts` 类型：新增 `ContentBlock`（text/tool_use/tool_result 三态）、`ToolTurn { text; toolCalls; assistantContent; stopReason? }`；`Message.content` 改联合；`chatWithTools` 返回 `ToolTurn`（`tools: Tool[]`，`options` 增 `system?: string`）。
- [ ] **Step 2:** 写失败测试 `agent/llm/provider.spec.ts`：脚本化 `MockLLMProvider` 按序返回 ToolTurn；断言 `chatWithTools` 依次弹出、队列耗尽返回终止轮（`toolCalls` 空）；旧 `chat('hello')` 仍返回 `'hello'`。
- [ ] **Step 3:** 跑测试 → FAIL（`chatWithTools` 未实现脚本化）。
- [ ] **Step 4:** 实现 `MockLLMProvider` 脚本化（构造接受 `string | fn` + 可选 `ToolTurn[]` 队列）。
- [ ] **Step 5:** 实现 `ClaudeProvider`/`KimiProvider`：`toSdkContent` 映射 `ContentBlock↔SDK`；`messages.create({ tools, system, messages })`；返回 `ToolTurn`（text=拼接 text 块；toolCalls=filter tool_use；assistantContent=映射回的块；stopReason=stop_reason）。
- [ ] **Step 6:** `npx tsc --noEmit` + `npx playwright test agent/llm/provider.spec.ts --workers=1 --reporter=list` 通过。
- [ ] **Step 7:** 提交 `feat(agent): LLM Provider 支持结构化内容块与多轮工具调用`。

### Task 2: 工具 schema 适配

**Files:**
- Create: `agent/chat/tool-schema.ts`
- Test: `agent/chat/tool-schema.spec.ts`

**Interfaces:**
- Consumes: `registry.Tool`（zod `inputSchema`）。
- Produces: `toLlmTool(tool: Tool): LlmTool`、`toLlmTools(tools: Tool[]): LlmTool[]`；`LlmTool = { name; description; inputSchema: object }`。

- [ ] **Step 1:** 写失败测试：给定 zod `z.object({ name: z.string() })`，`toLlmTool` 产出的 `inputSchema` 含 `type:'object'`、`properties.name.type==='string'`、`required` 含 `name`。
- [ ] **Step 2:** 跑 → FAIL。
- [ ] **Step 3:** 用 `zodToJsonSchema` 实现；`$schema` 字段剥掉（Anthropic 不接受顶层 `$schema`）。
- [ ] **Step 4:** 跑 → PASS；`npx tsc --noEmit`。
- [ ] **Step 5:** 提交 `feat(agent): 新增 zod→工具 JSON Schema 适配`。

### Task 3: 能力工具薄封装

**Files:**
- Create: `agent/chat/capability-tools.ts`
- Test: `agent/chat/capability-tools.spec.ts`

**Interfaces:**
- Consumes: `nodes/*.node.ts` 导出函数；`RunnableConfig`。
- Produces: `CAPABILITY_TOOLS: CapabilityTool[]`；`isDestructiveTool(name: string): boolean`；`CapabilityTool { name; description; inputSchema; run(ctx, args): Promise<{ patch; summary }> }`。

- [ ] **Step 1:** 写失败测试：
  - `isDestructiveTool('deleteAllDrawerRulesExceptBuiltin')===true`、`('explore_sitemap')===false`、`('addApp')===true`、`('sendProxyRequest')===true`、`('generate_code')===false`。
  - 用一个 stub `run` 注入方式验证 `CAPABILITY_TOOLS` 名称集合=6+`scout`，且每项 `inputSchema` 为 object。
- [ ] **Step 2:** 跑 → FAIL。
- [ ] **Step 3:** 实现：`runNode(node, args)` 包一层——`const patch = await node(state, config); return { patch, summary: summarize(node.name, patch) }`；6 工具调对应节点；`isDestructiveTool` 用显式前缀集合 `/^(delete|send|bind|add|set.*enabled|update|remove|create)/i`（能力工具名不命中）。
- [ ] **Step 4:** 跑 → PASS；`npx tsc --noEmit`。
- [ ] **Step 5:** 提交 `feat(agent): 新增 chat 能力工具（节点薄封装）`。

### Task 4: AgentSession 工具循环

**Files:**
- Create: `agent/chat/session.ts`
- Test: `agent/chat/session.spec.ts`

**Interfaces:**
- Consumes: `LLMProvider.chatWithTools`、`CAPABILITY_TOOLS`+`isDestructiveTool`、`registry.listTools/invokeTool`、`tool-schema.toLlmTools`。
- Produces: `AgentSession { state; runTurn(input); reset() }`；`AgentSessionOptions`。

- [ ] **Step 1:** 写失败测试（注入脚本 LLM + stub 工具 + 注入 confirm）：
  - ① 先 `tool_use(explore_sitemap)` 后 final text → 断言 `state.sitemap` 被合并、消息序列含 assistant(tool_use) 与 user(tool_result) 且 `tool_use_id` 对齐、末轮无 toolCall 结束。
  - ② 破坏性工具 + `confirm→false` → 工具**未执行**（handler 未被调用），`tool_result.is_error===true`。
  - ③ `autoApprove:true` → 破坏性工具直接执行。
  - ④ 每轮都返回 toolCall → 循环在 `maxHopsPerTurn` 收敛并回喂告警（断言 hop 停止）。
  - ⑤ 工具抛错 → `tool_result.is_error===true`，会话不抛。
- [ ] **Step 2:** 跑 → FAIL。
- [ ] **Step 3:** 实现 `AgentSession`：`runTurn` 循环（见 spec §5.2）；`buildToolDefs()` = capability + ops；dispatcher；`confirm` 默认 readline y/n（可注入）。
- [ ] **Step 4:** 跑 → PASS；`npx tsc --noEmit`。
- [ ] **Step 5:** 提交 `feat(agent): 新增 AgentSession 对话工具循环`。

### Task 5: 系统提示词 + REPL 输入解析

**Files:**
- Create: `agent/chat/system.prompt.ts`、`agent/chat/repl.ts`
- Test: `agent/chat/repl.spec.ts`

**Interfaces:**
- Produces: `CHAT_SYSTEM_PROMPT: string`；纯函数 `feedLine(buffer: string, line: string): { nextBuffer: string; submit?: string; command?: string }`；`runRepl(session, io)`。

- [ ] **Step 1:** 写失败测试（`feedLine`）：
  - 普通整行 → `submit` 为该行、`nextBuffer:''`。
  - 以 `\` 结尾 → `nextBuffer` 累积、无 `submit`；下一行不以 `\` 结尾 → `submit` 为拼接结果。
  - 缓冲区空且整行 `/status` → `command:'status'`；缓冲区非空时 `/status` 当作普通文本。
  - 整行含换行（粘贴块）→ 原样 `submit`。
- [ ] **Step 2:** 跑 → FAIL。
- [ ] **Step 3:** 实现 `feedLine` 纯函数 + `runRepl`（readline，续行提示符，命令分发 `/help /exit /quit /status /tools /reset`）。系统提示词写入 `CHAT_SYSTEM_PROMPT`（中文，含工具清单、行为准则、菜单导航约定）。
- [ ] **Step 4:** 跑 → PASS；`npx tsc --noEmit`。
- [ ] **Step 5:** 提交 `feat(agent): 新增 chat 系统提示词与 REPL 输入解析`。

### Task 6: 入口组装 + CLI 接线 + 集成测试

**Files:**
- Create: `agent/chat/main.ts`
- Modify: `agent/cli.ts`
- Test: `agent/chat/main.spec.ts`（集成，脚本化）

**Interfaces:**
- Consumes: `runRepl`、`AgentSession`、`createDefaultLLM`（从 `agent/index.ts` 导出或复制逻辑）、`chromium`、`performLogin`、`loadLoginEnv`。
- Produces: `main()`；CLI `npm run agent -- chat`。

- [ ] **Step 1:** 写失败测试（不起真实浏览器）：从 `agent/chat/main.ts` 导出 `buildSessionOptions(env, page, llm, opts)` 纯组装函数；断言 `maxHopsPerTurn`/`autoApprove` 从 env 正确解析（`AGENT_CHAT_MAX_HOPS` 默认 25、`AGENT_CHAT_AUTO_APPROVE` 布尔）。把 env 解析提纯为 `parseChatEnv(env)`。
- [ ] **Step 2:** 跑 → FAIL。
- [ ] **Step 3:** 实现 `parseChatEnv` + `main()`（`chromium.launch`→context(`ignoreHTTPSErrors:true`)→page→`goto`+`performLogin`→`AgentSession`→`runRepl`；退出关闭 context/browser）。
- [ ] **Step 4:** `agent/cli.ts` 增 `chat` 子命令（`--auto-approve`、`--max-hops`），`RunOptions` 增字段，`buildEnv` 映射 `AGENT_CHAT_AUTO_APPROVE`/`AGENT_CHAT_MAX_HOPS`；新增 `runChat()`（spawn `npx tsx agent/chat/main.ts`，`stdio:'inherit'`）。
- [ ] **Step 5:** 集成测试：MockLLM 多轮 + stub page + stub runner，跑一次 `runTurn` 断言 `state` 演进（不跑真实 Playwright）。`npx tsc --noEmit`；`npx playwright test agent/chat --workers=1 --reporter=list` 通过。
- [ ] **Step 6:** 冒烟：`npx tsx agent/cli.ts chat --help` 显示选项。
- [ ] **Step 7:** 提交 `feat(agent): 新增对话式 Agent 入口与 chat 子命令`。

---

## 验收标准

1. `npm run agent -- chat` 进入对话并完成「自然语言→工具→回答」往返（需用户授权真实环境；代码路径由 Task 1–6 单测覆盖）。
2. `/status` 显示 `state` 累积（sitemap/产物）。
3. 新增单测全绿；`npx tsc --noEmit` 退出码 0。
4. 既有 agent 单测回归通过；`graph`/`run` 入口不受影响。

## 回滚方案

- 除 provider 的**向后兼容**扩展外均为新增文件。回滚即 `git revert` 对应提交；`chat` 入口独立，删除 `agent/chat/` 与 `cli.ts` 的 `chat` 命令即完全移除。

## 风险与缓解

- R1 Kimi tool_use 不稳 → Task 1 先小步验证；不稳则回退文本协议（列为后续）。
- R2 破坏性误调 → 确认门（Task 4 测试覆盖拒绝路径）。
- R3 单轮费用/时长 → `maxHopsPerTurn` 收敛（Task 4 覆盖）。
