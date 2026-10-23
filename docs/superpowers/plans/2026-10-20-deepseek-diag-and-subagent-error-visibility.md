# DeepSeek 诊断埋点 + 子 Agent 错误透出 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** deepseek_company 模型调用加 400/thinking 诊断埋点；模型调用失败时先把错误喂回主管模型尝试自愈（单回合上限 2 次），放弃后 TUI/REPL 显示带出错位置的错误行。

**Architecture:** A 用 ChatAnthropic 的两个 protected 网络 seams（completionWithRetry / createStreamWithRetry）做子类埋点，buildChatModel 换实现类；C 在 runner 的 stream 事件里跟踪最近活动图命名空间，错误时封尾悬空 tool_calls、把错误经 updateState 注入检查点并从检查点恢复，让主管模型带着错误反馈自行决策（自愈上限 2 次/回合），超限才透出 onTurnError 并上抛。

**Tech Stack:** TypeScript 严格模式、@langchain/anthropic、既有 runner/repl/ink TUI 测试链（Playwright）。

**Spec:** docs/superpowers/specs/2026-10-20-deepseek-diag-and-subagent-error-visibility-design.md

## Global Constraints

- 注释/日志/报错全部中文；变量函数名英文（CLAUDE.md §1）。
- 不猜测修复 reasoning_content 400——只埋点透出，根因确认前禁止症状修复。
- 子 Agent 内部 token 仍不透传（spec 非目标）。
- TUI 目录 ESM：相对导入带 `.js` 后缀；不用 JSX（Playwright 链路透传限制）。
- 每个 Task 完成时 `npx tsc --noEmit` 干净；Agent 测试用
  `npx playwright test agent --workers=1 --reporter=list`（TUI e2e 精确到 spec 文件，memory：agent-test-narrow-scope）。
- diag sink / onTurnError 回调自身抛错不得影响主流程（spec §3）。

## Review Focus

1. thinking 检测对正文文本子串匹配造成误报——必须用结构化块类型/字段判定（Task 1 测试钉死）。
2. 错误同时被 onTurnError 和 repl catch 打印两次——Task 3 测试钉死只出现一次。
3. where 取到上一回合的命名空间（错误发生在非流式阶段）——runGraph 开始必须重置（Task 2 测试钉死）。
4. 400 非 reasoning_content 类（如普通参数错）不应刷诊断日志（Task 1 测试钉死只记目标类）。
5. 流式包装生成器必须透传原始错误对象（引用相等），runner 依赖错误类型分支（Task 1 测试钉死）。
6. 自愈恢复时检查点尾部悬空 tool_calls 必须先封尾，否则恢复后的模型调用因缺 tool_result 再 400（Task 2 测试钉死）。
7. 自愈计数必须按回合重置，否则第二回合直接丧失自愈额度（Task 2 测试钉死）。

---

### Task 1: DeepseekDiagChatModel 诊断子类

**Files:**
- Create: `agent/llm/deepseek-diag.model.ts`
- Create: `agent/llm/deepseek-diag.model.spec.ts`
- Modify: `agent/llm/chat-model.ts`（deepseek_company 分支换实现类）

**Interfaces:**
- Consumes: `ChatAnthropic`/`ChatAnthropicFields` from `@langchain/anthropic`；`AgentLogger` from `agent/utils/logger`。
- Produces:
  - `export interface DiagSink { (line: string): void }`
  - `export function summarizeAnthropicRequest(request: { model: string; max_tokens?: number; messages: unknown[] }): string`
    —— 格式见 spec §2.3（`human:1 assistant[text,tool_use]:1 | model=… max_tokens=… totalChars≈… thinking块=N`）。
  - `export class DeepseekDiagChatModel extends ChatAnthropic`，
    `constructor(fields: ChatAnthropicFields & { diag?: DiagSink })`；默认 diag 写模块级 `AgentLogger`。
  - 内部判定：`isReasoningContentError(err)`（HTTP 400 且 message 含 `reasoning_content`）。

- [x] **Step 1: 写失败测试**

`agent/llm/deepseek-diag.model.spec.ts`：
- `summarizeAnthropicRequest` 纯函数：字符串 content → `(str)`；数组 content → 块类型并集列表；
  统计行含 `model=`、`max_tokens=`、`totalChars`、`thinking块=`。
- fake fetch（`clientOptions: { fetch }` 注入）返回 400 + `{"error":{"message":"The 'reasoning_content' in the thinking mode must be passed back to the API"}}`：
  `new DeepseekDiagChatModel({ apiKey: 'x', anthropicApiUrl: 'http://x', model: 'm', diag })` invoke 一个
  HumanMessage → reject，diag 数组收到 1 行，含 `reasoning_content` 与 `human:1`。
- fake fetch 返回 200 + content 含 `{"type":"thinking","thinking":"..."}` 块 → diag 收到含 `thinking` 警告行。
- fake fetch 返回 200 普通 text → diag 为空数组。
- 400 但 message 不含 reasoning_content → diag 为空数组。
- 流式路径：`model.stream([...])` 消费完/出错分支各一测——错误对象引用透传
  （`await expect(p).rejects.toBe(originalError)` 语义，fake fetch 的 400 经 SDK 包装后至少类型/消息一致）。

- [x] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/llm/deepseek-diag.model.spec.ts --workers=1 --reporter=list`
Expected: FAIL（模块不存在 / 类未导出）。

- [x] **Step 3: 实现 `deepseek-diag.model.ts`**

- `summarizeAnthropicRequest` 按 spec §2.3 格式实现。
- 子类覆写 `completionWithRetry(request, options)`：super 调用包 try/catch；成功检查
  `response.content` thinking 块/`reasoning_content`；失败经 `isReasoningContentError` 判定后 diag。
- 覆写 `createStreamWithRetry(request, options)`：super 返回原始流后包 async generator 逐事件透传，
  事件含结构化 thinking 标记（`type==='content_block_start'` 且 block type 为 thinking，或
  `delta.type==='thinking_delta'`）时记一次；迭代抛错按同判定 diag 后原样 rethrow。
- diag 调用处统一 `try { sink(line) } catch { /* 诊断不得影响主流程 */ }`。

- [x] **Step 4: 跑测试确认通过**

Run: 同 Step 2
Expected: PASS 全部。

- [x] **Step 5: 接线 buildChatModel**

`chat-model.ts` deepseek_company 分支：`new ChatAnthropic(...)` → `new DeepseekDiagChatModel(...)`（其余参数不动）。

- [x] **Step 6: 类型检查 + 提交**

Run: `npx tsc --noEmit` → 干净；`git add agent/llm/deepseek-diag.model.ts agent/llm/deepseek-diag.model.spec.ts agent/llm/chat-model.ts && git commit -m "feat(llm): deepseek 调用诊断埋点——400 请求结构摘要与 thinking 检测"`

### Task 2: runner 错误分流（瞬时重试 + 自愈回环）+ 出错透出

**Files:**
- Modify: `agent/chat/runner.ts`
- Modify: `agent/chat/runner.spec.ts`

**Interfaces:**
- Consumes: 无（stream 事件 ns 解析已在 handleStreamEvent 内；`sealDanglingToolCalls` 已存在）。
- Produces:
  - `TurnHandlers` 增加 `onTurnError?: (info: { message: string; where?: string }) => void`。
  - `export const MAX_SELF_REPAIR = 2`（单回合自愈次数上限，runner.ts 导出供测试）。
  - `export const MAX_TRANSIENT_RETRY = 2`（单回合瞬时错误自动重试上限）。
  - `export function isTransientError(err: unknown): boolean`——HTTP status 429/5xx（读
    `err.status`），或错误消息匹配 `fetch failed|ECONNRESET|ETIMEDOUT|socket hang up`。
  - 行为契约：瞬时错误 → 退避自动重试（`500ms×2^n`+抖动，可注入 sleep 便于测试），不注入
    反馈、不耗自愈额度；确定性错误 → 封尾 → 注入反馈 HumanMessage → `next = null` 恢复重调；
    两类各自达上限 → `onTurnError`（where = 本回合最近活动图名，无则 undefined）+ 上抛原始错误。

- [x] **Step 1: 写失败测试**

`runner.spec.ts` 新增（MockChatModel 子类可控逐次行为）：
- **自愈成功**：首次调用抛错、第二次返回正常文本 → `turn()` 正常收束；断言模型第二次收到的
  消息含「内部调用失败」；`onTurnError` 未被调用。
- **自愈超限**：每次调用都抛错 → `turn()` reject，模型恰被调用 3 次（1+2），`onTurnError`
  恰被调一次且 `where === 'supervisor'`。
- **瞬时自动重试**：前两次抛 429 类（`Object.assign(new Error('...'), { status: 429 })`）、
  第三次成功 → `turn()` 收束，第二次调用的消息**不含**「内部调用失败」，`onTurnError` 未调用。
- **瞬时耗尽落自愈**：前 3 次调用抛 429 类、之后抛确定性错误 → 自动重试 2 次后注入反馈
  （某次后续调用的消息含「内部调用失败」）。
- **计数按回合重置**：同一 runner 连续两个回合，每回合各失败一次后成功 → 两回合都自愈成功。
- **封尾**：失败模型先产出带 tool_calls 的 AI 消息再抛错 → 自愈恢复成功后检查点尾部无未应答
  tool_call（经 `graph.getState` 读回断言）。
- **回调保护**：`onTurnError` 自身抛错 → `turn()` reject 的仍是原始模型错误。

- [x] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/runner.spec.ts --workers=1 --reporter=list`
Expected: FAIL（自愈/瞬时重试未实现：首次抛错即 reject）。

- [x] **Step 3: 实现 runner 改动**

- `turn()` 入口重置 `selfRepairCount = 0`、`transientRetryCount = 0`；私有字段
  `lastActiveNs?: string` 在 runGraph 入口重置为 undefined。
- `handleStreamEvent` 里 `ns0` 非空时更新 `lastActiveNs`（放在 ai 过滤之前，保持语义「最近活动」）。
- catch 重抛分支改造：
  1. `this.logger.error(...)`（含堆栈）；
  2. 瞬时分流：`isTransientError(err) && transientRetryCount < MAX_TRANSIENT_RETRY` →
     计数++ → 退避 sleep → `await this.sealDanglingToolCalls()` → `next = null`，`continue`；
  3. 自愈：`selfRepairCount < MAX_SELF_REPAIR` → `selfRepairCount++` →
     `await this.sealDanglingToolCalls()` →
     `graph.updateState(config, { messages: [new HumanMessage(`（系统提示：内部调用失败${where 段}：${errMsg}。请分析失败原因，决定重试、改用其他方法，或向用户说明情况。）`)] })` →
     `await this.syncDomain(config)` → `this.flushToolArgsSupplement(opts.handlers)` →
     `next = null`；`continue`；
  4. 放弃：`try { opts.handlers.onTurnError?.({...}) } catch { /* 透出回调不得替代原始错误 */ }`，
     照旧 `throw err`。
  （updateState / sealDangling 自身抛错时同样走第 4 步透出并抛原始错误。）
- 退避 sleep 为模块内函数 `backoffMs(attempt) = 500 * 2 ** attempt + Math.random() * 250`，
  ChatRunnerOptions 增加可选 `sleep?: (ms: number) => Promise<void>`（测试注入立即返回），
  默认 `(ms) => new Promise((r) => setTimeout(r, ms))`。

- [x] **Step 4: 跑测试确认通过 + 回归**

Run: `npx playwright test agent/chat/runner.spec.ts agent/chat/repl.spec.ts --workers=1 --reporter=list`
Expected: PASS（repl 测试此刻应仍全绿——catch 打印逻辑 Task 3 才动）。

- [x] **Step 5: 提交**

`git commit -m "feat(chat): runner 错误分流自愈——瞬时错误退避重试，确定性错误反馈主管决策，超限透出"`

### Task 3: repl 默认错误行 + TUI e2e

**Files:**
- Modify: `agent/chat/repl.ts`
- Modify: `agent/chat/repl.spec.ts`
- Modify: `agent/chat/tui/run-tui.spec.ts`

**Interfaces:**
- Consumes: Task 2 的 `TurnHandlers.onTurnError`。
- Produces: ReplController 默认 onTurnError 行为——`⛔ {where} 调用失败：{message}`（where 缺省略位置段）；用户 `turnHandlers.onTurnError` 覆盖默认；无 handler 时 catch 兜底打印旧「执行出错：…」。

- [x] **Step 1: 写失败测试**

- `repl.spec.ts`：既有「执行出错」断言（约 272 行）更新为 `⛔ supervisor 调用失败：` 格式（模型
  持续抛错、自愈放弃后的透出路径）；新增用户自定义 onTurnError → 自定义被调、默认 ⛔ 行不出现、
  错误行只出现一次。
- `run-tui.spec.ts`：makeSession 注入 `turn` 抛错的 session → 等待 idle 后帧含 `⛔` 行。

- [x] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/repl.spec.ts agent/chat/tui/run-tui.spec.ts --workers=1 --reporter=list`
Expected: FAIL（新格式未实现）。

- [x] **Step 3: 实现 repl 改动**

- `executeTurn` 构造最终 handlers：`{ onTurnError: 默认实现, ...this.turnHandlers }`。
- 默认实现：`this.out(`⛔ ${info.where ? `${info.where} ` : ''}调用失败：${info.message}`)`。
- catch 分支：仅当最终 handlers 无 onTurnError 时打印旧兜底。

- [x] **Step 4: 全量验证**

Run: `npx tsc --noEmit`；`npx playwright test agent --workers=1 --reporter=list`
Expected: 全绿（139+新增）。

- [x] **Step 5: 提交**

`git commit -m "feat(chat): 自愈放弃时的错误透出——TUI/REPL 显示带出错位置的错误行"`

---

## 回滚

- A：revert `chat-model.ts` 一行接线。
- C：revert Task 2/3 提交（自愈回环 + 透出）。
- 无状态/数据迁移。自愈注入的反馈消息留在检查点历史中，回滚后新会话不再产生。
