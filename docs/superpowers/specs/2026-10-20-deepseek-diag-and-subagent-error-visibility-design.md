# DeepSeek 端点错误诊断 + 子 Agent 错误透出 设计spec

日期：2026-10-20
状态：待审核
关联排查：`feature/langgraph-agent` 分支 TUI 实测——主管移交 exploreAgent 后子 Agent 内部模型调用报
`400 The 'reasoning_content' in the thinking mode must be passed back to the API`，
TUI 只显示一行「执行出错」，无法定位错误来自哪个 Agent、请求长什么样。
6 组真实端点探针（dbg20-24）未能复现：简单/主管式 system prompt/工具往返/maxTokens 4096 与 8192 对照/
显式 thinking 参数，均无 thinking 产生，端点似乎忽略 `thinking` 参数。

## 1. 目标

1. **诊断埋点（A）**：deepseek_company 模型调用的请求/响应路径上加轻量诊断——响应一旦出现
   thinking/reasoning_content 立即记日志；请求被判 400（尤其 reasoning_content 类）时把请求消息结构
   落日志。下次复现时直接拿到根因证据。
2. **错误自愈 + 透出（C）**：模型调用失败时先把错误喂回图里让主管模型分析原因、自行决定
   （重试/换方法/说明），单回合自愈上限 2 次；放弃后 TUI/REPL 显示带**出错位置**（最近活动的图
   命名空间）的错误行，完整堆栈落 `agent-run.log`。

非目标：

- 不猜测修复 reasoning_content 400（根因未确认，禁止症状修复）。
- 不改变 token/工具行的现有透出规则（子 Agent 内部 token 仍不透传）。

## 2. 方案

### 2.1 诊断埋点（A）

新增 `agent/llm/deepseek-diag.model.ts`：

```ts
export interface DiagSink { (line: string): void }
export function summarizeAnthropicRequest(request: AnthropicMessageCreateParams): string
export class DeepseekDiagChatModel extends ChatAnthropic {
    constructor(fields: ChatAnthropicFields & { diag?: DiagSink })
}
```

- `ChatAnthropic` 的两个网络 seams（`@langchain/anthropic` 源码实证）：
  - 非流式：`completionWithRetry(request, options)`——`request` 是完整 Anthropic 请求体。
  - 流式：`createStreamWithRetry(request, options)`——返回 SDK 事件流。
- `DeepseekDiagChatModel` 覆写这两个方法：
  - **成功路径**：检查响应内容是否含 thinking 块（`content[].type === 'thinking'`，或
    `reasoning_content` 字段）；命中则 `diag('⚠️ deepseek 响应出现 thinking：…')`，仅记一次/调用。
    流式路径逐事件检查（chunk JSON 的结构化字段，**不得**对正文文本做子串匹配，避免误报）。
  - **失败路径**：catch 到错误时，若判定为 reasoning_content 类 400（HTTP 400 且 message 含
    `reasoning_content`），`diag` 输出 `summarizeAnthropicRequest(request)` 的结构摘要
    （见 2.3），其余错误不记（避免日志噪音）。流式路径同样 catch。
- `buildChatModel` 的 `deepseek_company` 分支把 `new ChatAnthropic(...)` 换成
  `new DeepseekDiagChatModel(...)`，默认 `diag` 写一个模块级 `AgentLogger`（落
  `agent-run.log`，与 runner 同文件名；cwd 不同则各写各的，见「已知限制」）。
- 构造参数注入 `diag` 仅供测试替换 sink。

### 2.2 错误自愈回环 + 透出（C）

核心思路：**模型调用失败时不直接把错误抛给用户**。先按错误类型分流——瞬时错误（429/5xx/
网络类）自动退避重试同一调用，不打扰模型；确定性错误把错误喂回图里让主管模型自己分析、决定下一步
（重试/换方法/向用户说明）；两类都有单回合次数上限，超限才透出。

**runner（`agent/chat/runner.ts`）**：

- `TurnHandlers` 增加：
  ```ts
  /** 自愈放弃（错误即将向上抛）时回调一次；where 为最近活动的图命名空间（supervisor/exploreAgent…），可能缺失 */
  onTurnError?: (info: { message: string; where?: string }) => void;
  ```
- `handleStreamEvent` 已在解析每条事件的检查点命名空间 `ns0`；runGraph 开始处重置、每条
  事件更新 `lastActiveNs`（仅非空时）。
- runGraph catch 重抛分支改为**错误分流 + 自愈回环**：
  1. `logger.error(...)`（含堆栈）；
  2. **瞬时错误分流**（`isTransientError`：HTTP 429/5xx，或网络类错误消息
     fetch failed/ECONNRESET/ETIMEDOUT/socket hang up）：若本回合瞬时重试次数 <
     `MAX_TRANSIENT_RETRY`（=2）→ 计数 + 指数退避（`500ms × 2^n` + 随机抖动）→
     `sealDanglingToolCalls()` → `next = null` 恢复重试同一调用；**不注入反馈消息、
     不耗自愈额度**——模型无需知道瞬时故障。瞬时重试耗尽后落入下面的自愈路径。
  3. **自愈回环**：若本回合自愈次数 < `MAX_SELF_REPAIR`（=2）：
     - `sealDanglingToolCalls()` 补封悬空 tool_calls（失败可能停在 AI tool_call 与 ToolMessage
       之间，不封尾恢复后模型调用会因缺 tool_result 再 400——该方法注释已述此类风险）；
     - 经 `graph.updateState` 注入一条 HumanMessage（与 recursionLimit 警告同一模式，写入
       检查点而非仅内存）：
       `（系统提示：内部调用失败（{where}）：{message}。请分析失败原因，决定重试、改用其他方法，或向用户说明情况。）`
     - `syncDomain` + `flushToolArgsSupplement` 后 `next = null` 从检查点恢复——supervisor
       重新被调用，带着错误反馈自行决策；
     - 自愈次数按**回合**计，`turn()` 入口重置；
  4. 超限放弃：`onTurnError?.({ message, where })` 透出后照旧 `throw err`。
- recursionLimit/打断两个分支不受影响（它们本来就不抛、不回环）。

**repl（`agent/chat/repl.ts`）**：

- `executeTurn` 传给 session.turn 的 handlers 合并策略：controller 提供默认
  `onTurnError`（格式 `⛔ {where} 调用失败：{message}`，where 缺失时省略位置段），
  用户传入的 `turnHandlers.onTurnError` 覆盖默认。
- catch 分支：**仅当**最终 handlers 中没有 onTurnError 时才打印旧的「执行出错：…」兜底
  （防止 handler 已报又重复打印）。默认情况下 plain REPL 与 TUI 都走新格式。
- 自愈回环进行中无专门 UI 提示——主管模型的后续回复本身即「分析结果」；只有自愈放弃时
  才出现 ⛔ 行。

**TUI（`agent/chat/tui/run-tui.ts`）**：无需改动——`out` 回调已渲染 system 消息行，默认
onTurnError 经 controller.out 自然上屏。

### 2.3 请求结构摘要格式

`human:1 assistant[text,tool_use]:1 tool:1 | model=deepseek-flash-official max_tokens=4096 totalChars≈12345 thinking块=0`

- 每条消息：`role` + 块类型列表（数组 content）或 `(str)`（字符串 content）+ 计数。
- 末尾汇总：模型、max_tokens、消息总字符数、请求中 thinking 块数量（根因判据的关键字段，置前加 `⚠️` 若 >0）。

## 3. 错误处理

- diag 自身抛错不得影响主调用：diag sink 调用包 try/catch 吞掉。
- 流式包装返回异步生成器，错误透传不吞。
- runner 的 onTurnError 回调自身抛错不得替代原始错误（try/catch 包一层）。
- 自愈注入消息写检查点失败（updateState 抛错）→ 放弃自愈直接透出并抛原始错误。

## 4. 测试策略

- `agent/llm/deepseek-diag.model.spec.ts`：经 `clientOptions.fetch` 注入假 fetch——
  - 400 reasoning_content 错误 → diag sink 收到含 `reasoning_content` 与消息结构摘要的行；
  - 200 且 content 含 thinking 块 → diag sink 收到 thinking 警告行；
  - 200 普通文本 → diag 无输出；
  - 400 非 reasoning_content 类 → diag 无输出；
  - `summarizeAnthropicRequest` 纯函数单测（数组/字符串 content、块类型归并）。
- `agent/chat/runner.spec.ts`：
  - MockChatModel **首次调用抛错、第二次成功** → turn 正常收束，且模型第二次收到的消息里含
    「内部调用失败」反馈（自愈回环生效，未上抛）；
  - MockChatModel **每次调用都抛错** → 自愈 2 次后 turn reject，onTurnError 恰被调一次，
    where==='supervisor'；模型共被调用 3 次（1 原始 + 2 自愈）；
  - **瞬时错误自动重试**：前两次调用抛 429 类错误、第三次成功 → 模型共被调 3 次，但**无反馈
    消息注入**（后续调用的消息里不含「内部调用失败」），`onTurnError` 未被调用；
  - 瞬时重试耗尽后落入自愈：先连续 3 次瞬时错误再抛确定性错误 → 自动重试 2 次后注入反馈；
  - 连续两个回合各失败一次 → 两回合都触发自愈（计数按回合重置，第二回合模型收到反馈后成功）；
  - 自愈恢复前悬空 tool_calls 已被封尾（失败模型先产出带 tool_calls 的 AI 消息再抛错的场景，
    恢复后检查点尾部无未应答 tool_call）；
  - onTurnError 回调自身抛错 → 原始错误仍原样抛出。
- `agent/chat/repl.spec.ts`：模型**持续**抛错（自愈放弃后）→ 输出含 `⛔` 行（含 where 段）；既有
  「执行出错」断言更新为新格式；用户自定义 onTurnError 覆盖默认（默认 ⛔ 行不出现）。
- `agent/chat/tui/run-tui.spec.ts` e2e：session.turn 抛错 → 帧含 `⛔` 行。
- 回归：`npx tsc --noEmit`；`npx playwright test agent --workers=1 --reporter=list`。

## 5. 已知限制

- 自愈是「把错误喂给模型让它自己决策」，不保证修得好：若失败由请求历史本身决定（如确定性
  参数错误），同一错误会重复到上限后透出。埋点（A）负责留下根因证据。
- 自愈注入的是 HumanMessage（与 recursionLimit 警告同模式），会留在对话历史里。
- diag 落盘位置是 cwd 下 `agent-run.log`；若调用方以 outputRoot 运行 runner，两处日志不同文件
  （仅影响复盘路径，不影响功能）。
- where 是「最近活动的图」的近似：错误若发生在非模型节点（如工具节点），位置可能偏后一个事件。
- 埋点只覆盖 deepseek_company 分支；其他 provider 出现同类问题时不记录（按需再扩）。
- 终审 I2：自愈反馈对非模型节点失败（工具执行错等）基本无用但照样消耗额度——透出位置
  提示已带「内部调用失败」字样，模型大概率只会道歉。可接受：额度有上限，透出兜底。
- 终审 M3：瞬时重试与自愈额度按回合共享（先用完 2 次瞬时重试，确定性错误仍剩 2 次自愈）。
  可接受：recursionLimit 仍是最终护栏。
- 终审 fix pass 实证并修复：子图（runAgent）内模型失败时，自愈路径的 `updateState(反馈)
  +next=null` 未重驱失败节点、图零事件静默收束（差异锁定在 updateState 一步，确切检查点
  机制未查明）。修复：自愈 resume 段零流事件即收束时判定自愈未生效，透出原始错误（上报而非
  静默），runner.spec「子图内失败：自愈 resume 静默收束时透出原始错误」钉死。注意：此为兜底
  上报，自愈对子图失败目前不会重试成功——重驱机制待后续查明（M1 的 Command-reset 同理：
  探针实证 resume 段重放中断前 AI 消息事件、归因自然修正，reset 作为重放缺失时的防御保留）。

## 6. 回滚

两处改动相互独立：revert 诊断子类接线（buildChatModel 一行）即回滚 A；revert
runner 自愈回环 + TurnHandlers.onTurnError + repl 合并逻辑即回滚 C。均无数据/状态迁移。
