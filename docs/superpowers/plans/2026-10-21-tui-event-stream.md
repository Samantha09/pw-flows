# TUI 全面优化与 AgentEvent 事件流 — 实现 Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 引入统一 AgentEvent 事件流，并基于它把 TUI 升级为 Claude Code 式体验（状态栏 + 任务列表 + 输入历史/补全 + 静态历史落盘 + alternate screen 复制模式）。

**Architecture:** `ChatRunner` 内置 EventBus，回合内所有可观测活动（token/工具调用/Agent 移交/explore 分支任务/错误/回合起止）以 AgentEvent 形式发出；`TurnHandlers` 退化为事件流的薄适配层，保证 readline REPL 与既有 spec 不破。TUI 侧用纯函数 `reduceAgentEvent` 把事件流归约为视图状态（当前 Agent + 活动任务），驱动新增的状态栏/任务列表组件；滚出屏幕的消息经 `rollOut` 落盘到终端 scrollback 以根治长会话卡顿。

**Tech Stack:** TypeScript 严格模式 / ink 4 + React 18（不用 JSX）/ LangGraph / @playwright/test（既有 fixtures）。

**Spec:** [docs/superpowers/specs/2026-10-21-tui-event-stream-design.md](../specs/2026-10-21-tui-event-stream-design.md)

## Global Constraints

- 注释、日志、报错、test 名全部中文；变量/函数/类名英文（CLAUDE.md §1）。
- `agent/chat/tui/` 是 ESM（嵌套 package.json `type:module`）：tui 内相对导入必须带 `.js` 扩展名；`agent/chat/` 其余目录维持无扩展名导入（Node16 CJS）。
- 不引入任何新依赖。
- `ReplController` 三态状态机（idle/running/confirming、队列、打断、确认门）语义不变。
- 事件埋点只观测不决策：任何埋点代码不得 throw、不得改变业务路径；监听器异常与埋点异常隔离。
- 不自动 git commit（CLAUDE.md §3）：Commit 步骤仅在用户确认后执行，默认留工作区供 review。
- 测试命令统一 `npx playwright test <精确 spec 路径> --workers=1 --reporter=list`（不整跑 agent 目录）；每任务跑 `npx tsc --noEmit`。

## Review Focus

1. **事件监听器抛错**：TUI 回调炸了绝不能让回合失败——EventBus emit 必须逐监听器 try/catch 隔离（Task 1 测试钉死）。
2. **explore 分支并发乱序**：两个分支同时跑，进度计数与 started/finished 配对必须正确；`onEvent` 抛错不能拖垮分支（Task 4 测试钉死）。
3. **回合收束后任务残留**：turn_finished（含打断/异常路径）后活动任务必须清空，否则队列连发时下一回合状态栏挂着僵尸任务（Task 2 测试钉死）。
4. **rollOut 边界**：容量恰满一条不多滚、单条超长消息整体落盘——多滚会丢可视内容（Task 8 测试钉死）。
5. **旧消费者等价**：readline REPL（runRepl）只靠 TurnHandlers 适配层，行为与改造前完全一致——既有 repl.spec/runner.spec 全绿是本约束的回归网（Task 3、Task 11）。
6. **非 TTY 环境**：测试 fake 流、管道重定向下复制模式与落盘不得炸（Task 8/9 用 fake 流测试钉死）。

---

### Task 1: AgentEvent 类型与 EventBus

**Files:**
- Create: `agent/chat/events.ts`
- Test: `agent/chat/events.spec.ts`

**Interfaces:**
- Produces:
  - `type AgentName = 'supervisor' | 'explore' | 'plan' | 'run' | 'diagnose'`
  - `type AgentEvent`（联合类型，字段见 spec §4.1：`turn_started/token/tool_call{agent,name,argsSummary}/agent_active{agent}/task_started{taskId,label}/task_progress{taskId,label}/task_finished{taskId,ok}/turn_finished{failed}/error{message,where?}`）
  - `interface EventBus { emit(e: AgentEvent): void; subscribe(fn: (e: AgentEvent) => void): () => void; snapshot(): AgentEvent[] }`
  - `function createEventBus(maxBuffer?: number): EventBus`（默认 200，超出丢弃最旧）
  - `function formatRecentEvents(events: AgentEvent[], max?: number): string`（中文单行摘要，如 `[tool_call] explore · scout {"url":…}`，供 /doctor 用）

- [ ] **Step 1: 写失败测试**

`events.spec.ts`：
- `emit 按订阅顺序分发给所有监听器，unsubscribe 后不再收到`
- `单个监听器抛错被隔离，其他监听器与后续 emit 不受影响`（Review Focus #1）
- `snapshot 只保留最近 maxBuffer 条`（createEventBus(3) 发 5 条 → snapshot 长度 3 且为最新 3 条）
- `formatRecentEvents 输出逐条中文摘要且截断到 max 条`

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/events.spec.ts --workers=1 --reporter=list`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `events.ts`**

emit 内对每个监听器独立 try/catch，异常写 console.error（不持有 logger，保持模块零依赖）。snapshot 返回缓冲副本。

- [ ] **Step 4: 跑测试确认通过 + tsc**

Run: `npx playwright test agent/chat/events.spec.ts --workers=1 --reporter=list && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit（待用户确认）**

```bash
git add agent/chat/events.ts agent/chat/events.spec.ts
git commit -m "feat(chat): AgentEvent 统一事件流类型与 EventBus"
```

---

### Task 2: 视图归约 reduceAgentEvent

**Files:**
- Create: `agent/chat/view-state.ts`
- Test: `agent/chat/view-state.spec.ts`

**Interfaces:**
- Consumes: Task 1 的 `AgentEvent`、`AgentName`
- Produces:
  - `interface TaskItem { taskId: string; label: string }`
  - `interface AgentViewState { activeAgent: AgentName; tasks: TaskItem[] }`
  - `function createInitialViewState(): AgentViewState`（`{ activeAgent: 'supervisor', tasks: [] }`）
  - `function reduceAgentEvent(state: AgentViewState, e: AgentEvent): AgentViewState`（无变化时返回原引用，配合 memo）

- [ ] **Step 1: 写失败测试**

- `agent_active 改变 activeAgent；重复相同值返回原引用`
- `task_started 追加任务；同 taskId 重复 started 只更新 label 不重复追加`
- `task_progress 更新对应任务 label，未知 taskId 忽略`
- `task_finished 移除对应任务；turn_finished 清空全部任务并把 activeAgent 归位 supervisor`（Review Focus #3）
- `token/tool_call/turn_started/error 不改变状态（返回原引用）`

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/view-state.spec.ts --workers=1 --reporter=list`
Expected: FAIL

- [ ] **Step 3: 实现 `view-state.ts`**

纯函数 switch on `e.kind`；数组操作返回新数组，单字段不变时复用原引用。

- [ ] **Step 4: 跑测试确认通过 + tsc**

Run: `npx playwright test agent/chat/view-state.spec.ts --workers=1 --reporter=list && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit（待用户确认）**

```bash
git add agent/chat/view-state.ts agent/chat/view-state.spec.ts
git commit -m "feat(chat): reduceAgentEvent 事件流→视图状态归约"
```

---

### Task 3: ChatRunner 事件埋点 + TurnHandlers 适配层

**Files:**
- Modify: `agent/chat/runner.ts`
- Test: `agent/chat/runner.spec.ts`（新增测试追加，不改既有用例）

**Interfaces:**
- Consumes: Task 1 `EventBus/createEventBus/formatRecentEvents`
- Produces:
  - `ChatRunner` 新增 public `readonly events: EventBus`
  - `export function nsToAgentName(ns: string): AgentName | undefined`（映射表：`supervisor→supervisor`、`exploreAgent→explore`、`planAgent→plan`、`runAgent→run`、`diagnoseAgent→diagnose`，取 `:` 前前缀，未知返回 undefined）
  - 既有 `TurnOptions/TurnHandlers/turn()` 签名与行为不变

- [ ] **Step 1: 写失败测试**（追加到 runner.spec.ts，复用文件内 MockChatModel 基建）

- `turn 发出的事件序列：turn_started →（mock 模型产出时）tool_call 带正确 agent 命名空间 → turn_finished{failed:false}`
  - mock 模型让 supervisor 直接产出正文 → 断言 `events.snapshot()` 含 `token` 事件
  - mock 产出 `transfer_to_planAgent` 工具调用 → 断言出现 `agent_active{agent:'plan'}`；随后 planAgent 内部 LLM 事件（ns0 为 `planAgent:…`）驱动 `agent_active` 回落 `supervisor`（利用既有 subgraphs 流基建，参考 runner.spec 现有流式用例的 mock 写法）
- `确定性失败透出前 emit error 事件，且既有 onTurnError 回调仍被调用（参数等价）`
- `flushToolArgsSupplement 补发只触发旧 onToolCall、不产生第二条 tool_call 事件`（builder check 修正：参数补发不去重会让同一调用两次事件）
- `turn 全程未传 handlers 时不订阅适配器、不抛错`
- `formatRecentEvents 接入 describeSessionSummary`：回合后摘要文本含「最近事件」段

- [ ] **Step 2: 跑新测试确认失败**

Run: `npx playwright test agent/chat/runner.spec.ts --workers=1 --reporter=list`
Expected: 新增用例 FAIL

- [ ] **Step 3: 实现埋点与适配层**

- 构造时 `this.events = createEventBus()`；`buildChatGraph` 调用传 `onEvent: (e) => this.events.emit(e)`（BuildAgentGraphDeps 新增该可选字段，见 Task 4）。
- `turn()`：`try { emit turn_started } finally { emit turn_finished{failed} }`（failed 依据是否抛出；打断 signal abort 不算失败）。
- `handleStreamEvent`：`onToolCall` 旁同步 `emit tool_call{agent: nsToAgentName(ns0) ?? 'supervisor', …}`；**每条 stream 事件的 `ns0` 映射结果与最近发出值不同即 emit `agent_active`**（子 Agent 经框架 Command(goto) 交还、无 transfer 调用可解析，命名空间是唯一下落信号；`transfer_to_*` 前缀解析仅作同值冗余，去重逻辑天然吸收）；`flushToolArgsSupplement` 的参数补发**维持只调旧 onToolCall、不 emit 事件**。闭包 `lastEmittedAgent` 跟踪，回合入口重置。
- 透出错误的两个既有分支（`catch` 透出与 `pendingSelfHealErr` 静默收束上报）各加 `emit error{message, where}`，放在 `onTurnError` 回调旁。
- 适配层：`turn()` 内若 `opts` 含任何 TurnHandlers 键，则 `this.events.subscribe` 一个翻译监听器（token→onToken、tool_call→onToolCall、error→onTurnError），`finally` 退订；翻译监听器自身 try/catch（回调异常沿用既有语义）。
- `describeSessionSummary` 末尾追加 `formatRecentEvents(this.events.snapshot(), 20)` 输出。

- [ ] **Step 4: 跑 runner.spec 全部 + tsc（既有用例必须全绿——Review Focus #5）**

Run: `npx playwright test agent/chat/runner.spec.ts agent/chat/repl.spec.ts --workers=1 --reporter=list && npx tsc --noEmit`
Expected: PASS（含全部既有用例）

- [ ] **Step 5: Commit（待用户确认）**

```bash
git add agent/chat/runner.ts agent/chat/runner.spec.ts agent/chat/agents/supervisor.ts
git commit -m "feat(chat): ChatRunner 事件埋点与 TurnHandlers 事件流适配层"
```

---

### Task 4: exploreAgent 分支任务事件

**Files:**
- Modify: `agent/chat/agents/explore.agent.ts`
- Modify: `agent/chat/agents/supervisor.ts`（`BuildAgentGraphDeps` 透传 `onEvent`）
- Test: `agent/chat/agents/explore.agent.spec.ts`（新建）

**Interfaces:**
- Consumes: Task 1 `AgentEvent/AgentName`
- Produces:
  - `ExploreAgentDeps.onEvent?: (e: AgentEvent) => void`
  - `BuildAgentGraphDeps.onEvent?: (e: AgentAgentEvent) => void`—— 笔误，应为 `(e: AgentEvent) => void`，装配时透传给 exploreAgent

- [ ] **Step 1: 写失败测试**

`explore.agent.spec.ts`：用 `nodeOverrides` 注入返回空 patch 的 stub `NodeFn`（参考 chat/graph.spec.ts 既有 explore 用例的构造法），`sharedState.sitemap` 预置两个 `hasPageEntity: false` 页面，编译后 invoke：
- 捕获 `onEvent` 调用：两个分支各收到 `task_started{taskId: url}` 与配对的 `task_finished{taskId: url, ok: true}`
- `task_progress` 的 label 匹配 `/（\d\/2）$/` 进度格式
- `onEvent` 实现为「第一次调用即 throw」→ 图执行不失败、两分支 patch 正常返回（Review Focus #2）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/agents/explore.agent.spec.ts --workers=1 --reporter=list`
Expected: FAIL

- [ ] **Step 3: 实现埋点**

- `buildExploreAgent` 闭包新增 `let branchTotal = 0; let branchDone = 0;`；`exploreNode` 入口 `branchDone = 0`。
- 条件边函数计算 Send 列表处 `branchTotal = sends.length`。**该赋值是幂等的**（映射函数即使被框架重放也得到同一列表），且条件边先于分支执行完成，时序安全——这是 builder check 质询「路由函数副作用」后的取舍：不扩展 Send 载荷结构，观测留在图外闭包。
- 新增 `safeEmit(e: AgentEvent)`：包 try/catch，异常 `deps.logger?.warn`，绝不 throw。
- `scoutMineNode`：进 try 前 `safeEmit task_started{taskId: url, label: '挖掘 ' + url}`；scout/mine 两个 catch 与成功路径统一在 finally 语义里：`branchDone += 1` 并 `safeEmit task_progress{taskId: url, label: '挖掘 ' + url + (出错 ? ' ✗' : ' ✓') + ' ' + branchDone + '/' + branchTotal}`，随后 `safeEmit task_finished{taskId: url, ok}`（ok = 本分支无错误返回）。
- supervisor.ts：`BuildAgentGraphDeps` 加 `onEvent?:`，`buildExploreAgent({…deps.onEvent 透传})`。

- [ ] **Step 4: 跑测试 + 既有 graph 相关 spec + tsc**

Run: `npx playwright test agent/chat/agents/explore.agent.spec.ts agent/chat/graph.spec.ts agent/chat/runner.spec.ts --workers=1 --reporter=list && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit（待用户确认）**

```bash
git add agent/chat/agents/explore.agent.ts agent/chat/agents/supervisor.ts agent/chat/agents/explore.agent.spec.ts
git commit -m "feat(chat): exploreAgent 分支挖掘进度事件埋点"
```

---

### Task 5: TaskList 组件 + StatusBar 增强

**Files:**
- Create: `agent/chat/tui/task-list.ts`
- Modify: `agent/chat/tui/status-bar.ts`
- Modify: `agent/chat/tui/app.ts`、`agent/chat/tui/app.spec.ts`（既有用例随 props 变更同步更新）
- Test: `agent/chat/tui/task-list.spec.ts`（新建）

**Interfaces:**
- Consumes: Task 2 `TaskItem/AgentName`
- Produces:
  - `TaskList({ tasks }: { tasks: TaskItem[] }): JSX`——最多渲染 3 条 `⣿ {label}`，超出追加一行 `…还有 N 条`，空数组渲染 null
  - `StatusBar` props 扩展为 `{ mode: ReplMode; queueLength: number; activeAgent: AgentName; targetUrl?: string }`：段序 `● 模式 │ Agent: x │ 站点: xxx(truncate 30) │ 队列 N 条 │ 提示`
  - `TuiAppProps` 相应增加 `activeAgent: AgentName; tasks: TaskItem[]; targetUrl?: string`，App 在 StatusBar 上方插入 `TaskList`

- [ ] **Step 1: 写失败测试**

- `task-list.spec.ts`：0 条渲染无内容；2 条渲染两行；5 条渲染 3 行 + `…还有 2 条`
- `app.spec.ts` 新增：`activeAgent='explore'` 时状态栏含 `Agent: explore`；`tasks` 非空时任务列表出现
- 同步修正 app.spec 既有用例的 props（补 activeAgent/tasks 字段）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/tui/task-list.spec.ts agent/chat/tui/app.spec.ts --workers=1 --reporter=list`
Expected: FAIL

- [ ] **Step 3: 实现组件**

遵循 tui 目录约定：createElement 风格、`.js` 扩展名导入、中文注释。站点段截断：`url.length > 30 ? url.slice(0, 29) + '…' : url`。

- [ ] **Step 4: 跑测试 + tsc**

Run: `npx playwright test agent/chat/tui --workers=1 --reporter=list && npx tsc --noEmit`
Expected: PASS（含既有 tui spec）

- [ ] **Step 5: Commit（待用户确认）**

```bash
git add agent/chat/tui/task-list.ts agent/chat/tui/task-list.spec.ts agent/chat/tui/status-bar.ts agent/chat/tui/app.ts agent/chat/tui/app.spec.ts
git commit -m "feat(tui): Claude Code 式状态栏（Agent 段/站点段）与任务列表组件"
```

---

### Task 6: 输入历史 + / 命令补全 + Ctrl+L 清屏

**Files:**
- Create: `agent/chat/tui/input-history.ts`
- Create: `agent/chat/tui/command-complete.ts`
- Modify: `agent/chat/tui/input-box.ts`
- Test: `agent/chat/tui/input-history.spec.ts`、`agent/chat/tui/command-complete.spec.ts`、`agent/chat/tui/input-box.spec.ts`（追加）

**Interfaces:**
- Produces:
  - `interface InputHistory { push(text: string): void; navigate(delta: -1 | 1, currentDraft: string): string }`
  - `function createInputHistory(cap?: number): InputHistory`（cap 默认 200；连续重复不入栈、空trim 不入栈）
  - `navigate` 语义：内部指针指向「当前草稿区(0)=最新」；↑ 向旧、↓ 向新；离开草稿区时暂存草稿，回到草稿区还原
  - `function commandCandidates(draft: string, commands?: string[]): string[]`——draft 以 `/` 开头且不含空格时返回前缀匹配命令（不含斜杠、字典序）；否则 `[]`
  - `const COMMANDS: string[]`——`['clear','doctor','exit','help','interrupt','login','quit','reset','status','stop','target','tools']`
  - `InputBox` props 增加 `onClearScreen?: () => void`；Tab 循环补全（首次 Tab 取候选首项，连续 Tab 在候选间循环，编辑草稿后重新从首项开始）；↑↓ 接入 history

- [ ] **Step 1: 写失败测试**

- `input-history.spec.ts`：push a,b,c 后 ↑↑→b、↑↓→c、↓到底回到草稿；新草稿编辑后 ↑ 再 ↓ 还原草稿；连续 push 相同文本去重；超 cap 丢最旧
- `command-complete.spec.ts`：`'/h'`→`['help']`；`'/s'`→`['status','stop']`；`'/help'`→`['help']`；`'h'`/`'/t x'`（含空格）→`[]`
- `input-box.spec.ts` 追加：↑ 键填入上一条历史；Tab 对 `/s` 循环出 `/status`→`/stop`→`/status`；Ctrl+L 触发 onClearScreen（用 ink-testing-library 的 stdin 写按键序列，参考既有用例）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/tui/input-history.spec.ts agent/chat/tui/command-complete.spec.ts agent/chat/tui/input-box.spec.ts --workers=1 --reporter=list`
Expected: 新用例 FAIL

- [ ] **Step 3: 实现**

- InputBox 内补全循环态放 `useRef`（候选数组 + 下标 + 记录补全前的 draft 前缀）；每次普通编辑清空循环态。历史实例由 InputBox 内部 `useRef(createInputHistory())` 持有（会话级即可，无需提升）。
- Ctrl+L：`key.ctrl && input === 'l'` → `onClearScreen?.()`，不清 draft。

- [ ] **Step 4: 跑测试 + tsc**

Run: `npx playwright test agent/chat/tui/input-box.spec.ts agent/chat/tui/input-history.spec.ts agent/chat/tui/command-complete.spec.ts --workers=1 --reporter=list && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit（待用户确认）**

```bash
git add agent/chat/tui/input-history.ts agent/chat/tui/input-history.spec.ts agent/chat/tui/command-complete.ts agent/chat/tui/command-complete.spec.ts agent/chat/tui/input-box.ts agent/chat/tui/input-box.spec.ts
git commit -m "feat(tui): 输入历史翻阅、/ 命令 Tab 循环补全、Ctrl+L 清屏"
```

---

### Task 7: rollOut 静态历史落盘（纯函数 + 接线）

**Files:**
- Modify: `agent/chat/tui/messages.ts`（追加纯函数）
- Modify: `agent/chat/tui/run-tui.ts`（paint 路径接线）
- Test: `agent/chat/tui/messages.spec.ts`（追加）

**Interfaces:**
- Produces:
  - `function estimateLines(text: string, width: number): number`——`Math.max(1, Math.ceil(text.length / width))`（含换行逐段累计）
  - `function rollOut(messages: DisplayMessage[], capacityLines: number, width: number): { keep: DisplayMessage[]; dropped: DisplayMessage[] }`——从最老开始累计行数，超出 capacity 的消息整体进 dropped（Review Focus #4）
  - run-tui 常量 `RESERVED_LINES = 6`

- [ ] **Step 1: 写失败测试**（追加到 messages.spec.ts）

- 容量内全 keep；恰满边界（累计 == capacity 全 keep，+1 条最老落盘）
- 单条超长（自身行数 > capacity）整体 dropped、keep 为空
- 含换行文本按行累计

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/tui/messages.spec.ts --workers=1 --reporter=list`
Expected: 新用例 FAIL

- [ ] **Step 3: 实现纯函数**

- [ ] **Step 4: run-tui 接线**

- 新函数 `rollOutToScrollback()`：`width = ttyOut.columns || 80`；`capacity = Math.max(10, (ttyOut.rows || 24) - RESERVED_LINES)`；`rollOut` 有 dropped 时 `ttyOut.write(dropped.map(m => m.role === 'user' ? '❯ ' + m.text : m.text).join('\n') + '\n')` 并 `view.messages = keep`。非 TTY（无 rows/columns）跳过。
- 调用点：timer tick 内 `flushPending()` 之后、`paint()` 之前。复制模式转录头提示追加「更早历史见上方终端滚动缓冲」。

- [ ] **Step 5: 跑测试 + run-tui 既有 spec + tsc**

Run: `npx playwright test agent/chat/tui/messages.spec.ts agent/chat/tui/run-tui.spec.ts --workers=1 --reporter=list && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 6: Commit（待用户确认）**

```bash
git add agent/chat/tui/messages.ts agent/chat/tui/messages.spec.ts agent/chat/tui/run-tui.ts
git commit -m "perf(tui): 滚出屏幕历史落盘终端滚动缓冲，根治长会话全量重绘卡顿"
```

---

### Task 8: 复制模式改 alternate screen

**Files:**
- Modify: `agent/chat/tui/run-tui.ts`
- Test: `agent/chat/tui/run-tui.spec.ts`（复制模式相关用例更新）

**Interfaces:**
- Consumes: 既有 `formatTranscript`
- Produces:
  - 常量 `ALT_SCREEN_ON = '\x1b[?1049h'`、`ALT_SCREEN_OFF = '\x1b[?1049l'`
  - `enterCopyMode` 重写：TTY 走 alt-screen 路径；非 TTY 保留旧 `ink.clear()` 路径

- [ ] **Step 1: 更新既有复制模式测试**

- 断言进入时输出流收到 `ALT_SCREEN_ON` + 转录文本；按键后收到 `ALT_SCREEN_OFF`；界面恢复完整（不再需要空 Box 帧）
- 非 TTY fake 流仍走旧路径不炸（Review Focus #6）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/tui/run-tui.spec.ts --workers=1 --reporter=list`
Expected: 复制模式用例 FAIL

- [ ] **Step 3: 实现**

- TTY 路径：进入 `suspended = true` → `ttyOut.write(ALT_SCREEN_ON + '\n' + formatTranscript(view.messages) + '\n按任意键返回 TUI…\n')`；`waitCopyModeKey()`；finally `ttyOut.write(ALT_SCREEN_OFF)` → `suspended = false` → `resumeGuardUntil = Date.now() + 100` → `flushPending()` → `ink.rerender(paintApp())` 全量重绘。
- **移除空 Box 的论证**（builder check 质询后的明确结论）：旧 `ink.clear()` 方案把主屏帧擦成空白、ink 判重跳过写入才卡死；alt-screen 回切由终端原样保留主屏帧，判重跳过反而正确（屏幕就是要恢复的旧帧），故破判重补丁在原理上不需要。实测若发现 ink 光标记账与终端恢复态不一致，回退为恢复时先渲染一帧空 Box。
- 保留 `suspended` 与吞键窗口（stdin 异步派发竞态真实存在）。
- 转录头提示经 Task 7 已注明滚动缓冲更早历史。

- [ ] **Step 4: 跑测试 + tsc**

Run: `npx playwright test agent/chat/tui/run-tui.spec.ts --workers=1 --reporter=list && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit（待用户确认）**

```bash
git add agent/chat/tui/run-tui.ts agent/chat/tui/run-tui.spec.ts
git commit -m "refactor(tui): 复制模式改 alternate screen，移除 ink 判重补丁"
```

---

### Task 9: run-tui 事件接线——状态栏/任务列表驱动

**Files:**
- Modify: `agent/chat/repl.ts`（`ReplSession` 增加可选 `events`）
- Modify: `agent/chat/tui/run-tui.ts`
- Test: `agent/chat/tui/run-tui.spec.ts`（追加）

**Interfaces:**
- Consumes: Task 1 `EventBus`、Task 2 `reduceAgentEvent/createInitialViewState/AgentViewState`、Task 5 `App` 新 props
- Produces:
  - `ReplSession.events?: { subscribe(fn: (e: AgentEvent) => void): () => void }`（repl.ts 类型导入 `./events`）
  - `paintApp` 把 `viewState.activeAgent/tasks` 与 `session.state.targetUrl` 传入 App

- [ ] **Step 1: 写失败测试**（追加到 run-tui.spec.ts）

- `session.events` 发出 `agent_active{agent:'explore'}` → 状态栏出现 `Agent: explore`（fake 会话注入假 EventBus）
- 发出 `task_started`/`task_finished` 配对 → 任务列表行出现/消失
- 无 `events` 的会话（旧 ReplSession 实现）TUI 正常渲染、状态栏显示默认 supervisor

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/tui/run-tui.spec.ts --workers=1 --reporter=list`
Expected: 新用例 FAIL

- [ ] **Step 3: 实现接线**

- run-tui：`const viewState = createInitialViewState()`；render 前若 `session.events` 存在则 `session.events.subscribe((e) => { viewState = reduceAgentEvent(viewState, e); paint(); })`（退出时退订，并入 `cleanup`）。
- 回合收束把 `viewState` 归位交给 `turn_finished` 事件（Task 2 已处理），不额外加轮询。

- [ ] **Step 4: 跑测试 + tsc**

Run: `npx playwright test agent/chat/tui/run-tui.spec.ts agent/chat/repl.spec.ts --workers=1 --reporter=list && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit（待用户确认）**

```bash
git add agent/chat/repl.ts agent/chat/tui/run-tui.ts agent/chat/tui/run-tui.spec.ts
git commit -m "feat(tui): 事件流驱动状态栏与任务列表"
```

---

### Task 10: 全量回归与验收

**Files:**
- 无新增（修缺补漏）

- [ ] **Step 1: 类型检查 + chat 全量 spec**

Run: `npx tsc --noEmit && npx playwright test agent/chat --workers=1 --reporter=list`
Expected: 全绿（含 repl/runner/graph/run-tui/tui 全部既有用例——Review Focus #5 的最终回归网）

- [ ] **Step 2: 手工验收**（按 spec §8）
1. 真实 TUI 跑一轮对话：观察 supervisor→explore 移交时状态栏 Agent 段切换、任务列表分支进度与 ✓/✗ 标记
2. 50+ 条消息后输入延迟对比改造前
3. ↑↓/Tab/Ctrl+L、复制模式进出
4. `/doctor` 输出含最近事件段

- [ ] **Step 3: 整理变更清单提交（待用户确认后统一 commit）**

---

## Self-Review 记录

- **Spec 覆盖**：§4.1 事件流→T1/T3/T4；§4.2 状态栏任务列表→T2/T5/T9；§4.3 输入增强→T6；§4.4 落盘→T7；§4.5 复制模式→T8；§4.6 适配层→T3；§6 错误处理（监听器隔离→T1、埋点不 throw→T4、rollOut 偏差→T7 容量保守、非 TTY→T8）；§8 验收→T10。无缺口。
- **类型一致性**：`AgentEvent/EventBus/TaskItem/AgentViewState/reduceAgentEvent/nsToAgentName/rollOut` 跨任务引用已核对；T3 产生的 `BuildAgentGraphDeps.onEvent` 在 T4 消费。
- **已知实现取舍**：TUI 气泡继续走 TurnHandlers 适配层（等价性由 runner.spec 回归网保证），事件流直供状态栏视图——避免重写已稳定的气泡路径，风险最小。
