# TUI 全面优化与 AgentEvent 事件流改造 — 设计文档

日期：2026-10-21
状态：待审核
参考对象：Claude Code CLI（状态栏/任务列表/静态落盘）、OpenHands（事件流架构）、OpenCode（输入历史与补全）、Stagehand（混合执行，方向性参考）

## 1. 背景与动机

当前 chat TUI（`agent/chat/tui/` + `agent/chat/repl.ts`）存在两类问题：

**体验缺口**（对照 Claude Code 等成熟 agent CLI）：
- 状态栏只有「模式 + 队列条数」，看不到**当前哪个子 Agent 在干活**（supervisor/explore/plan/run/diagnose）、**在干什么任务**（explore 流水线正在挖第几页、plan/run 在调哪个工具）。
- 输入框无历史翻阅（↑↓）、无 `/` 命令补全（Tab）、无 Ctrl+L 清屏。
- 复制模式靠 `ink.clear()` + 空 Box 破判重 + 100ms 吞键窗口等补丁实现，脆弱。

**性能缺口**：
- 所有消息保存在单个数组里，每帧全量 `rerender`；streaming 气泡每 120ms tick 都是新对象，`Markdown` 整条重新 parse，成本 O（会话长度）——长会话越用越卡。
- 滚出屏幕的历史消息本可以落盘到终端 scrollback、不再参与 reconciler 比对（Claude Code 的做法），当前没有。

**架构缺口**：
- TUI/日志/诊断各自消费 ad-hoc 回调（`TurnHandlers.onToken/onToolCall/onTurnError`），没有一个统一的「本回合发生了什么」事件记录。`/doctor` 诊断只能靠读日志文件推理。

## 2. 目标 / 非目标 / 反目标

### 目标
1. **统一事件流 `AgentEvent`**：单回合内所有可观测活动（回合起止、token、工具调用、Agent 移交、子任务进度、错误）建模为事件流；TUI、日志、诊断消费同一来源。
2. **Claude Code 式状态栏**：常驻底部状态栏显示模式、当前 Agent、目标站点等；有活动任务时显示**任务列表**。首版任务列表只覆盖 **explore 分支挖掘任务**（事件流纯归约）；排队输入仍以状态栏「队列 N 条」呈现（轮询可见），「在飞工具调用」不进任务列表——`streamMode: 'messages'` 不流 ToolNode 输出，无法配对起止，硬做会破坏纯归约（builder check 修正）。
3. **输入增强**：↑↓ 历史翻阅、Tab 命令补全、Ctrl+L 清屏。
4. **静态历史落盘**：滚出可视区的消息以纯文本写入终端滚动缓冲，移出 ink 帧，根治长会话卡顿。
5. **复制模式改为 alternate screen** 实现，移除 `ink.clear()` 判重补丁。
6. **诊断增益**：`/doctor` 可拿到本回合结构化事件摘要，提升根因分析质量。

### 非目标（本轮不做，登记为后续）
- 会话持久化与 `--continue` 恢复（P1）。
- token 用量/成本统计（P1）。
- 工具接口审计、上下文压缩（P2）。
- 多行输入框（光标跨行编辑）、vim 模式等更重的编辑能力。

### 反目标
- 不改变 `ReplController` 的三态状态机语义（idle/running/confirming、队列、打断、确认门）——它是经过多轮评审的稳定逻辑，TUI 只换「呈现与数据源」。
- 不引入 ink 之外的新 TUI 依赖（保持自研组件 + ink 4）。
- 不改变 supervisor/子 Agent 的编排拓扑与 system prompt 语义；事件埋点是纯新增观测，不影响决策。
- 不要求子 Agent 内部 token 全量透传（维持现状：只透传 supervisor 正文）。

## 3. 现状关键事实（改造前提）

- `ReplController`（repl.ts）是与 I/O 解耦的纯状态机；`runRepl`（Node readline）与 `runTui`（ink）两个前端共享它。TUI 侧通过 120ms 轮询同步 `mode/queueLength`。
- 顶层图：`createSupervisor`（supervisor + explore/plan/run/diagnose 四个子 Agent），handoff 走框架 `transfer_to_*` 工具，已经过 `onToolCall` 回调可见。
- exploreAgent 是确定性 StateGraph：`explore_sitemap` → Send 扇出（每页一支：scout → mine_page）→ finalize；分支有 try/catch 收 errors。**这是「任务列表」 richest 的数据源**。
- 子 Agent（plan/run/diagnose）内部 token 不透传；工具调用经 ToolNode 统一执行。
- TUI 渲染：每帧 `ink.rerender` 整个 App；`MessageLine` 已 memo，但 streaming 气泡每 tick 新对象导致 Markdown 重解析。
- 复制模式（run-tui.ts `enterCopyMode`）：`suspended` 标志 + `ink.clear()` 清帧 + 写纯文本 + 任意键恢复；为绕过 ink 按输出判重跳过写入，恢复时先渲染一帧空 Box。
- 测试基建：ink-testing-library 渲染断言、repl/runner/run-tui 均有 spec。

## 4. 方案

### 4.1 AgentEvent 事件流（前置，一切的地基）

**事件模型**（`agent/chat/events.ts`，纯类型 + 纯函数，无 ink/LLM 依赖）：

```ts
type AgentEvent =
  | { kind: 'turn_started'; input: string }
  | { kind: 'token'; text: string }                                    // supervisor 正文
  | { kind: 'tool_call'; agent: AgentName; name: string; argsSummary: string }
  | { kind: 'agent_active'; agent: AgentName }                          // 当前活跃子 Agent 变化
  | { kind: 'task_started'; taskId: string; label: string }             // 例：「挖掘 /xxx（3/10）」
  | { kind: 'task_progress'; taskId: string; label: string }
  | { kind: 'task_finished'; taskId: string; ok: boolean; label?: string }  // 可选最终 label（含 ✓/✗）
  | { kind: 'turn_finished'; failed: boolean }
  | { kind: 'error'; message: string; where?: string };

type AgentName = 'supervisor' | 'explore' | 'plan' | 'run' | 'diagnose';
```

**埋点位置**：
- `ChatRunner.turn`：turn_started/turn_finished/error，token（现有 onToken 同源）。
- 工具调用：现有 `onToolCall` 同源，补 `agent` 命名空间（按最近 handoff 归属；supervisor 自己调用时为 'supervisor'）。`transfer_to_*` 调用即 `agent_active` 的来源（解析 name 前缀）。
- exploreAgent 分支：在 Send 扇出执行前后埋 `task_started/task_progress/task_finished`（每页一支，progress 带 `已完成 n/总数`）。分支 try/catch 已存在，失败分支发 `task_finished ok:false`。**只加观测，不动节点逻辑。**
- plan/run/diagnose 的工具调用：经同一 tool_call 通道，agent 字段按当前活跃 Agent 填。

**分发**：`ChatRunner` 持有 `EventBus`（最简单的单监听器数组 + emit），`TurnHandlers` 保留为**薄适配层**（内部订阅事件流转译成旧回调），保证 readline REPL 与既有 spec 不破；TUI 直接订阅事件流。`flushToolArgsSupplement` 回合末的参数补发**只走旧 onToolCall、不发 tool_call 事件**，避免同一调用两次事件。
- **`agent_active` 推导规则**（builder check 修正）：子 Agent 交还 supervisor 走框架 `Command(goto)`、无工具调用可解析，因此活跃 Agent 以**流事件检查点命名空间**为准——每条 stream 事件的 `ns0` 经 `nsToAgentName` 映射，与最近发出的 agent 不同即 emit `agent_active`；`transfer_to_*` 解析仅作同值冗余信号（去重后无害）；`turn_finished` 归位 supervisor。

**顺带收益**：事件环形缓冲（最近 200 条）挂到会话上，`/doctor` 的 `get_session_state` 把它一并交给 diagnoseAgent，作为根因分析的结构化输入。

### 4.2 状态栏与任务列表（Claude Code 式）

底部区域两行结构：

- **状态栏（常驻一行）**：`● 运行中… │ Agent: explore │ 站点: xxx │ 队列 2 条`；confirming 态显示问题摘要；idle 灰、running 黄、confirming 品红（沿用现有配色语义）。
- **任务列表（有活动任务时出现，最多 3 行 + 折叠计数）**：来自事件流归约的任务集。`task_finished` **不移除行**——progress 与 finished 背靠背发出，ink throttle 会把中间态合并掉，完成瞬间的行就是用户唯一能看到的进度；行保留并落最终 label（带 ✓/✗，如 `⣿ 挖掘 /console/users ✓（3/10）`），由 `turn_started` 清上一轮完成行、`turn_finished` 清空全部。无任务时整个区域不渲染。（终审 I2 修订：原设计「finished 即移除」会让完成进度永远不可见。）
- **Agent 指示**：状态栏 `Agent:` 段显示当前活跃 Agent（`agent_active` 事件驱动）；supervisor 阶段显示 `supervisor`。

视图状态用纯函数 `reduceEvents(view, event)` 维护（events.ts 或独立 `view-state.ts`），可单测：给定事件序列断言状态栏/任务列表快照。

### 4.3 输入增强（InputBox）

- **↑↓ 历史翻阅**：会话级历史栈（提交时入栈，↑ 向旧、↓ 向新，编辑中草稿暂存）；最多 200 条；纯逻辑放 `input-history.ts` 单测。
- **Tab 补全**：输入以 `/` 开头且无空格时，Tab 在命令名前缀匹配中循环补全（/help /status /target /tools /doctor /reset /login /stop /clear /exit）；非 `/` 输入 Tab 无动作。纯逻辑 `command-complete.ts` 单测。
- **Ctrl+L**：`ink.clear()` + 重绘，不清消息模型（终端 scrollback 里的历史不受影响）。

### 4.4 静态历史落盘（性能核心）

- 维护「帧内消息上限」= 终端行数 − 状态栏/输入区保留行（`stdout.rows - RESERVED`，RESERVED 初值 6，取消息行数估算的保守值；长消息占多行导致的偏差可接受，宁可少滚不可多滚）。
- 每次 paint 前检查：帧内消息占行（按宽度估算，**CJK 宽字符按 2 列计**——终审 I3）超限后，把最老的消息移入 `archived`，经 **ink `<Static>` 组件**增量写入终端滚动缓冲（真终端可向上滚动查看），并从帧内 `view.messages` 移除。
- **绝不直接 `ttyOut.write()` 纯文本**（终审 C1 实证 ink 源码）：log-update 每次帧写入 = `eraseLines(上一帧行数) + 输出`，从当前光标向上擦；直写文本把光标推低后，下一帧擦除会把文本连同旧帧底部一起抹掉。`<Static>` 的归档内容由 ink 自己增量写入滚动缓冲，不被帧擦除。
- 行数估算实现见 `messages.ts estimateLines/rollOut` 纯函数。
- 已落盘消息**不再参与**复制模式转录与 reconciler 比对——`formatTranscript` 只转录帧内消息，复制模式头提示行注明「更早历史见上方滚动缓冲」。
- 落盘逻辑是纯函数 `rollOut(messages, capacityLines) → { keep, dropped }`，单测覆盖边界（恰满、空消息、超长单条）。

### 4.5 复制模式改造（alternate screen）

- 进入：写 `ESC[?1049h` 进入备用屏 → 全量转录（帧内消息 + 注明上方滚动缓冲还有更早历史）→ 底部「按任意键返回」；期间 `suspended` 停 ink 重绘（现有标志复用）。
- 退出：任意键 → `ESC[?1049l` 回主屏 → 恢复后全量重绘一帧。**与旧 `ink.clear()` 方案的本质区别**：alt-screen 回切时主屏帧被终端原样保留，ink 判重跳过写入反而正确（屏幕内容就是要恢复的旧帧）；而 clear() 把帧擦成空白、判重跳过才会卡死。因此移除空 Box 破判重补丁在原理上成立，但仍列入手工验收实测项；实测若发现 ink 光标记账与终端恢复态不一致，回退为保留一帧空 Box 破判重。
- 移除 `ink.clear()` 与空 Box 补丁；100ms 吞键窗口保留（stdin 异步派发竞态真实存在）。
- readline REPL 路径（`runRepl`）不支持复制模式，维持现状（保持 Ctrl+O 仅 TUI）。

### 4.6 TurnHandlers 兼容与迁移

- `TurnHandlers` 接口与行为不变；runner 内部改为「事件流 → 适配器 → 旧回调」。
- 既有 spec（repl/runner/run-tui/interrupt 等）除新增断言外不改预期；事件流自身的断言走新 spec 文件。

## 5. 文件结构

```
agent/chat/events.ts              # 新增：AgentEvent 类型、EventBus、reduceEvents（视图归约）
agent/chat/events.spec.ts         # 新增
agent/chat/view-state.ts          # 新增：状态栏/任务列表视图模型（可由 reduceEvents 归并，视实现合并）
agent/chat/tui/task-list.ts       # 新增：任务列表 ink 组件
agent/chat/tui/status-bar.ts      # 改：加 Agent 段、站点段、任务区接入
agent/chat/tui/input-history.ts   # 新增：历史栈纯逻辑
agent/chat/tui/command-complete.ts# 新增：/ 命令补全纯逻辑
agent/chat/tui/input-box.ts       # 改：接入历史/补全/清屏
agent/chat/tui/messages.ts        # 改：加 rollOut 纯函数
agent/chat/tui/run-tui.ts         # 改：订阅事件流、落盘、alt-screen 复制模式
agent/chat/tui/app.ts             # 改：任务列表区域
agent/chat/runner.ts              # 改：事件埋点 + EventBus（TurnHandlers 适配）
agent/chat/agents/explore.agent.ts# 改：分支任务事件埋点（仅观测）
agent/chat/diagnose-tools.ts      # 改：get_session_state 附带事件环形缓冲摘要
docs/superpowers/plans/2026-10-21-tui-event-stream.md   # 实现 plan（spec 审核后另写）
```

## 6. 错误处理

- 事件监听器抛错：EventBus emit 用 try/catch 隔离单个监听器，避免 TUI 回调异常传导进 runner 主流程；监听器异常写 `AgentLogger`，不上屏刷屏。
- 事件埋点自身失败（如 explore 分支事件发不出）：绝不 throw——埋点是观测，不能影响业务路径（与现有「还原段失败只记日志」语义一致）。
- rollOut 估算偏差导致帧内容多于屏幕：最坏情况是终端首行被挤出，可接受；不写复杂测量逻辑。
- alternate screen 在不支持 AltScreen 的终端（极少数）退化为现有清屏方案：检测 `ttyOut` 是否为 TTY，非 TTY 用旧路径。

## 7. 测试策略

- 纯函数单测：`reduceEvents`（事件→状态栏/任务列表）、`rollOut`、`input-history`、`command-complete`、EventBus 隔离。
- 组件测试：ink-testing-library 渲染 StatusBar（各模式/Agent/任务组合）、TaskList（空/少于 3/多于 3 折叠）、InputBox（历史翻阅/补全按键序列）。
- 集成：run-tui.spec 增补「事件流 → 气泡 + 任务列表」断言；runner.spec 增补事件序列断言（tool_call 带 agent 命名空间、explore 任务事件配对）。
- 回归：`npx tsc --noEmit` + 现有 chat 相关 spec 全绿。

## 8. 验收标准

1. TUI 跑一轮真实对话：状态栏实时显示当前 Agent（supervisor→explore 移交可见）；explore 期间任务列表显示各页挖掘进度，分支失败有 ✗ 标记。
2. 连续对话 50+ 条消息后滚动流畅，无肉眼可察的输入延迟（对比改造前同场景）。
3. ↑↓ 翻阅历史、Tab 补全 `/` 命令、Ctrl+L 清屏在 TUI 可用。
4. 复制模式：进入后整屏纯文本可拖选，任意键返回后界面完整重绘；帧外历史在滚动缓冲中可复制。
5. `/doctor` 输出包含最近事件摘要。
6. readline REPL（`runRepl`）行为不变，其 spec 全绿。

## 9. 回滚方案

- 事件流为纯新增模块，回滚 = 恢复 `runner.ts` 旧回调直发 + TUI 旧渲染（git revert 单个提交集）。
- `TurnHandlers` 兼容层保证 readline 路径全程可独立工作，TUI 改造失败不影响无头使用。
- 埋点代码与业务逻辑同文件但物理隔离（独立小函数），回滚埋点不动业务。

## 10. 我做的判断（非用户确认项）

- 「任务列表」首版只覆盖 explore 分支任务；排队输入留在状态栏计数；plan 的步骤级任务（currentPlan.steps）不进任务列表，只在 `/status` 里看。
- 帧内容量按行数估算而非精确测量，宁可保守少滚。
- token 用量显示归 P1，本轮状态栏不做。
- 命令补全只补内建命令，不补工具名/文件路径。
