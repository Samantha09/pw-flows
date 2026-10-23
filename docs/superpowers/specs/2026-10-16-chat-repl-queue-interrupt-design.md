# 对话 REPL 待发送队列与打断 — 设计说明（spec）

- 日期：2026-10-16
- 状态：待评审
- 相关：`agent/chat/repl.ts`、`agent/chat/runner.ts`、`agent/chat/main.ts`、`agent/chat/tool-guard.ts`、`docs/superpowers/specs/2026-10-14-langgraph-chat-agent-design.md`

---

## 1. 背景与目标

### 1.1 背景

`agent/chat/repl.ts` 目前的交互模型是「回合进行中彻底让位」：

- 回合开始即 `busy = true; rl.pause()`（`repl.ts:146-148`）；`rl.on('line')` 开头 `if (busy) return;`（`repl.ts:127`）。用户在这个窗口里敲入的行被**静默丢弃**——既不能「先输入下一条」，也看不到任何反馈。
- **没有打断路径**：回合一旦开始只能等它自己跑完。`SIGINT` 只处理「放弃续行缓冲区」或「退出」（`repl.ts:161-172`），从不作用于正在跑的回合。
- `defaultConfirm` 自开一条 readline 抢 `process.stdin`（`runner.ts:67-76`）。现在之所以没炸，是因为 REPL 在整个回合（含确认）期间都 `pause` 了；一旦让 REPL 常驻读 stdin，两条 readline 就会抢读同一份输入。

### 1.2 目标

1. 回合进行中用户**仍可自由输入**；提交的行进入**待发送队列**，回合一结束按 FIFO **自动**逐条执行（不必再敲一次）。
2. 用户可**打断**正在跑的回合（Ctrl-C 或 `/stop`）。
3. 打断**不破坏会话**：会话可继续用；已排队的输入默认保留（用 `/clear` 手动清）。
4. **stdin 单一属主**：破坏性工具的确认门并入 REPL 的 readline，不再新开一条。

### 1.3 非目标（YAGNI）

- ❌ 不做「回合中途把新输入注入当前上下文」——队列语义是「下一个回合再发」，不是同行插话。
- ❌ 不做「打断并回滚已完成副作用」——打断只停止后续工作，已发生的写操作不撤销。
- ❌ 不做多会话 / 后台作业 / 跨进程。
- ❌ 不改能力/ops 工具本身，不改被测产品，不碰 `maf/`（CLAUDE.md §7）。
- ❌ 不新增 npm 依赖。

### 1.4 范围

只动 `agent/chat/repl.ts`、`agent/chat/runner.ts` 及二者的 spec 文件。`main.ts` / `graph.ts` / `tool-guard.ts` / `capability-tools.ts` / `ops-tools.ts` / `browser-*.ts` **不改**。

---

## 2. 术语与约束

| 术语 | 含义 |
|---|---|
| 回合（turn） | 一次 `session.turn(input)`；内部可能多跳工具调用，直至模型收束、触限或无中断 |
| 待发送队列 | 回合进行中用户提交、等待后续执行的输入，FIFO |
| 打断 | 用户主动中止当前回合；语义为「放弃本轮剩余工作」 |
| 协作式中断 | 借助 `AbortSignal` 让**可感知信号**的步骤提前退出；不感知信号的同步步骤无法即刻中止 |
| 确认门 | 破坏性工具执行前的 `interrupt()` 人工确认 |

### 2.1 硬约束（实现时不得违反）

1. **框架优先**：打断用 LangGraph 原生 `config.signal`（`AbortSignal`），不自造取消机制。
2. **stdin 单一属主**：确认门必须复用 REPL 的 readline，禁止再 `readline.createInterface(process.stdin)`。
3. **`main.ts` 不改**：保持 `await runRepl(runner)` 的接线；confirm 通过 `turn` 入参注入，而非构造期依赖。
4. **中文**：提示词、代码注释、日志、`test.step` 名称一律中文（CLAUDE.md §1）。
5. **TypeScript 严格模式**（`target: ES2022`、`module: Node16`），改完跑 `npx tsc --noEmit`（CLAUDE.md §5）。
6. **不新增依赖**。
7. **同步阻塞工具不受中断影响**：`execFileSync` 类工具（`scout` / `run_tests`）阻塞事件循环，打断需等其返回——文档写明，不假装能即刻中止。

### 2.2 已实证的框架事实（探测结论，实现以此为准）

探测方式：grep 本仓 `node_modules/@langchain/langgraph@0.2.74`。

| 事实 | 结论 | 依据 |
|---|---|---|
| `invoke` 是否接受 `options.signal` 并透传给节点 | **接受**。`options.signal` 与内部 `abortController.signal` 合并后写入图 config，节点执行时经 `retry.js` 拿到 `config.signal` | `pregel/index.js:1183-1185,1197-1199,1487`；`pregel/retry.js:56-59` |
| 中断如何表现 | **两种**：(a) 节点内感知信号的异步操作（如 LLM 调用）抛 `AbortError`；(b) 超步边界处 runner 抛 `new Error("Abort")`——message 以 `"Abort"` 开头，但 **`name` 不是 `AbortError`** | `pregel/runner.js:173-175`；`pregel/retry.js:23-24` |
| 已 abort 的任务是否会被重试 | **不重试**：`signal?.aborted` 时直接 `break`，不进重试循环 | `pregel/retry.js:63` |
| abort 时本轮抛出的错误形态是否可靠可用于判定 | **不可靠**：可能是 `AbortError`，也可能是 `Error("Abort")`（名字不同、message 前缀不同） | 上述两条 |
| **判定打断的正解** | **以我们自己持有的 `controller.signal.aborted` 为准**——框架版本无关、错误形态无关 | 综合上述 |

> **落法**：`runGraph` 捕获异常后，先判 `signal?.aborted === true` 再决定「按打断收束」还是「原样上抛」，**不靠错误名匹配**。

---

## 3. 交互模型（设计 §1）

### 3.1 状态机

REPL 的 `busy: boolean`（`repl.ts:94`）替换为三态 `mode`。readline **全程保持活跃，不再 `pause`**。

| mode | 提示符 | 收到一行输入时 |
|---|---|---|
| `idle` | `pw-flows> ` | 走既有 `feedLine` 解析（续行/命令/提交） |
| `running` | `⏳ pw-flows> ` | 精确匹配 `/stop`、`/clear` → 控制动作；其余**原样入队** |
| `confirming` | 确认问题文本（无换行） | 作为 y/n 回答 |

- **`running` 下不做续行拼接**：每一行整行作为一条排队消息（多行粘贴整块入队）。续行 `\` 仅在 `idle` 下生效。
- **`running` 下只识别 `/stop` 与 `/clear` 两个控制命令**（精确匹配 trim 后的整行）。其余命令（`/help` `/status` `/tools` `/reset` `/exit`）在 `running` 下一律当普通文本入队，等回合结束后在 `idle` 态执行。理由：跑动中插播输出会打乱队列语义，且增加分支；保持「跑动中只有两个逃生口」简单可预测。
- **`confirming` 下输入**：`/^y(es)?$/i` → `accept=true`，其余 → `accept=false`。

### 3.2 队列与泵（`pump`）

```
idle 提交  ─┐
            ├─→ queue.push(input) ─→ void pump()
running 提交─┘

pump():
  if (pumping) return
  pumping = true
  while (!closed && queue.length > 0):
      await executeTurn(queue.shift())
  pumping = false
  if (!closed): mode = 'idle'; 重绘提示符
```

- `executeTurn(input)`：`mode='running'` → 建 `AbortController` → `session.turn(input, { signal, confirm })` → `finally` 清 `currentAbort`。
- **去递归**：`pump` 是 `while` 循环而非在 `finally` 里递归调用，避免深层队列累积 promise 链。
- 队列为空且无回合在跑 ⇒ `mode='idle'`。

### 3.3 队列规则

- `queue: string[]`；入队回显 `已排队（第 N 条）：<预览>`（预览截断到 40 字符）。
- 出队执行前回显 `接下来执行队列中的第 1 条：<预览>`。
- `/clear`：清空队列并回显 `已清空待发送队列（丢弃 N 条）`。
- 上限 `MAX_QUEUE = 50`；满则拒绝入队并回显 `待发送队列已满（50 条），本条未入队`。

### 3.4 打断

- 每回合创建 `const controller = new AbortController()`，存 `currentAbort`。
- 触发入口（二者等价）：
  - **Ctrl-C**（`rl.on('SIGINT')`，`repl.ts:161`）：
    - `mode === 'running'` → `currentAbort.abort()`，回显 `（正在打断本轮…）`。
    - `mode === 'confirming'` → resolve 确认回调为 `false`（视为拒绝该确认），回显 `（已拒绝，本轮继续收尾）`。
    - `mode === 'idle'` → **保持现有行为**：缓冲区非空则放弃续行，否则关闭 REPL。
  - **`/stop`**（别名 `/interrupt`，`running`/`confirming` 下）：同上。
- **打断语义**：
  - 当前回合以「已打断」收束，**不抛错**（`runner` 侧吞掉 abort 并以正常返回收尾，见 §4.2）。REPL 回显 `（已打断本轮）`。
  - **队列保留**，`pump` 继续跑下一条。
  - 幂等：回合已结束时的 Ctrl-C/`/stop` 无副作用。
- **`confirming` 下 Ctrl-C / `/stop` = 拒绝该确认**（`accept=false`），**不**同时强杀回合——避免「拒绝并强杀」的复合态，语义单一。拒绝后模型通常会收尾；若仍想停，可在回到 `running` 后再按一次 Ctrl-C。

### 3.5 输出交错（已知局限）

`running` 时 Agent 的日志经 `logger` 直接写 `process.stdout`，会与用户正在编辑的输入行在视觉上打架。

- **v1 缓解**：REPL 自身写输出的 `out()` 之后调用 `rl.prompt(true)`（`preserveCursor`）重绘当前输入行。状态切换、入队回显均重绘。
- **已知局限**：Agent 日志不重绘，仍会有错位。记入 §7「已知问题」，后续可选把 `logger` 的输出经 REPL 通道转发——本次不做。

### 3.6 确认门并入 readline（消除 stdin 争用）

REPL 提供 confirm 闭包，随 `turn` 传入（`TurnOptions.confirm`，见 §4.3）：

```ts
const makeConfirm = (): ConfirmHandler => (request) =>
    new Promise<boolean>((resolve) => {
        mode = 'confirming';
        pendingResolve = resolve;          // 供 confirming 态的 line 处理与打断使用
        rl.setPrompt(request.question);    // 问题本身无换行，直接作为提示符
        rl.prompt();
    });
```

- 收到行 ⇒ `resolve(accept)` ⇒ 清 `pendingResolve` ⇒ `mode` 回到 `running` ⇒ 重绘。
- `request.question` 形如 `工具 xxx 可能产生写操作副作用，参数 {...}，是否继续？[y/N] `（`tool-guard.ts:56`），本身以空格结尾、不含换行，适配 `setPrompt`。
- `runner` 侧仍保留 `defaultConfirm`（`runner.ts:67-76`）作为**未传 confirm 时**的兜底（单测 / 非 REPL 场景），但 `main.ts` 路径**始终**由 REPL 传 confirm，故实际不会走到它 → 单一属主成立。

---

## 4. 接口变更（设计 §2）

### 4.1 `repl.ts`

```ts
export type ReplMode = 'idle' | 'running' | 'confirming';

export interface TurnOptions {
    signal?: AbortSignal;
    confirm?: (request: ConfirmRequest) => Promise<boolean>;
}

/** REPL 依赖的会话接口（结构化匹配 ChatRunner）。turn 增加 opts。 */
export interface ReplSession {
    readonly state: AgentState;
    readonly messages: { length: number };
    reset(): void;
    listTools(): { name: string; description: string }[];
    turn(input: string, opts?: TurnOptions): Promise<void>;   // ← 变更
}
```

新增可测纯函数（照 `feedLine` 先例）：

```ts
export type LineAction =
    | { kind: 'control'; command: 'stop' | 'clear' }
    | { kind: 'confirm'; accept: boolean }
    | { kind: 'enqueue'; text: string }
    | { kind: 'feed' };   // idle：交给 feedLine 处理

/** 依据 mode 决定一行输入的动作（纯函数，便于单测）。 */
export function decideLine(mode: ReplMode, line: string): LineAction;
```

- `RUNNING_PROMPT = '⏳ pw-flows> '` 常量。
- `HELP_TEXT`（`repl.ts:64-70`）新增 `/stop`、`/clear` 说明。

### 4.2 `runner.ts`

```ts
export interface TurnOptions {
    signal?: AbortSignal;
    confirm?: (request: ConfirmRequest) => Promise<boolean>;
}

async turn(input: string, opts?: TurnOptions): Promise<void>;   // ← 变更

private buildConfig(signal?: AbortSignal) {
    return {
        configurable: { thread_id: this.threadId },
        recursionLimit: recursionLimitFor(this.maxHopsPerTurn),
        ...(signal ? { signal } : {}),   // ← 新增
    };
}

private async runGraph(
    payload: unknown,
    config: ReturnType<ChatRunner['buildConfig']>,
    signal?: AbortSignal
): Promise<void>;

/** abort 后可能停在悬空 tool_calls 的边界，补写 ToolMessage 封尾（与 recursionLimit 路径同源）。 */
private async sealDanglingToolCalls(config: ReturnType<ChatRunner['buildConfig']>): Promise<void>;
```

`runGraph` 循环内 `catch` 分支（`runner.ts:225-235`）扩展为：

```ts
catch (err) {
    if (err instanceof GraphRecursionError) { /* 现有路径不变 */ }
    else if (signal?.aborted) {
        this.logger.warn('（本轮已被用户打断）');
        await this.sealDanglingToolCalls(config as never);
        return;                        // 不抛：打断是正常收束
    }
    else { throw err; }
}
```

`turn` 内 confirm 覆盖：

```ts
const confirm = opts?.confirm ?? this.confirm;
await this.runGraph({ messages: [new HumanMessage(input)] }, config, opts?.signal);
// runGraph 内用上面这个 confirm（作为形参传入 runGraph，或设为局部变量）
```

`turn` 末尾「打印最后一条 AI 消息」的逻辑（`runner.ts:214-217`）在被打断且无新 AI 文本时自然跳过，无需改动。

### 4.3 `main.ts`

**不改**。`runRepl(runner)` 照旧；REPL 内部把 `signal`/`confirm` 通过 `turn` 的第二参注入。

---

## 5. 关键算法：检查点封尾（设计 §3）

abort 可能恰好停在「agent 节点产出带 `tool_calls` 的 `AIMessage`、`tools` 节点尚未应答」的超步边界。此时检查点尾部是**悬空 tool_calls**，下一轮真实模型 API 会因 `tool_use` 缺 `tool_result` 直接 400——与 `recursionLimitFor` 注释（`runner.ts:29-34`）所述同一类问题。

`sealDanglingToolCalls`：

1. `const snapshot = await this.graph.getState(config)`。
2. 取 `values.messages`。
3. 求已应答集合 `answered = Set(toolMessages.map(m => m.tool_call_id))`。
4. 对尾部 `AIMessage.tool_calls` 中 `id ∉ answered` 的每一项，收集一条 `new ToolMessage({ tool_call_id: id, content: '（用户已打断本轮）' })`。
5. 非空则 `await this.graph.updateState(config, { messages: sealed })`。

- 只在被打断的路径调用；正常收束与触限路径不受影响。
- 内容用中文（CLAUDE.md §1）。

---

## 6. 测试策略（设计 §4）

沿用现状：`fixtures.ts` 的 `test`/`expect`；`MockChatModel` + 注入 stub 工具 + `MemorySaver` + 真 `graph.invoke`；`page: {} as never` **不进真浏览器**。

> **新增测试全部不上真浏览器、不跑 scout 子进程。** 精确跑指定 spec 文件，**不整跑** `npx playwright test agent`（含真实扫描/项目生成副作用，既有教训）。

### A. `repl.spec.ts`（新增；纯逻辑 + 假 io/session）

| 要钉死的行为 | 怎么测 |
|---|---|
| **路由纯函数 `decideLine`** | `running`+普通行 → `enqueue`；`running`+`/stop` → `control:stop`；`running`+`/clear` → `control:clear`；`confirming`+`y` → `confirm:accept=true`；`confirming`+`n`/空 → `accept=false`；`idle`+任意 → `feed` |
| **队列 FIFO（核心）** | 假 session：`turn` 返回一个**可手动 resolve 的 promise**并记录每次 input。喂 `A` → 断言只启动了 `A`；喂 `B`、`C`（running 中）→ 断言**未**启动 B/C 且队列长度 2；resolve `A` → 断言自动启动了 `B`；resolve `B` → 启动 `C` |
| **打断触发** | 假 session 记录收到的 `opts.signal`。喂 `A` 起回合 → 发 `SIGINT` → 断言 `signal.aborted === true`；断言队列里已排的 `B` 在 A 结束后仍被启动 |
| **`/stop` 等价 Ctrl-C** | 同上，改用 `/stop` 命令触发 |
| **`/clear` 清空** | 排队 B、C 后 `/clear` → 断言队列空、B/C 永不启动 |
| **队列上限** | 排满 50 条后再喂一条 → 断言被拒、队列仍 50 |
| **confirming 路由** | 让假 session 的 `turn` 调用 `opts.confirm(...)` 并 await；喂 `y` → 断言 resolve 为 `true`；喂空行 → `false` |
| **confirming 下 Ctrl-C = 拒绝** | confirm 挂起时发 `SIGINT` → 断言 confirm resolve 为 `false`，且回合未被强杀 |

> 假 io：用一个 `PassThrough`/`EventEmitter` 伪 `input` + 收集字符串的伪 `output`，或直接调用导出的纯函数 + 一个可控的 `runRepl` 依赖注入点。若 `runRepl` 难以注入事件，则把「状态机推进」也抽成纯函数（`decideLine` 已覆盖大部分），队列/打断用一个小型可控 driver 测。

### B. `runner.spec.ts`（新增用例）

| 要钉死的行为 | 怎么测 |
|---|---|
| **signal 透传** | 注入一个「await 一个由 signal 驱动的 promise，abort 时 reject `Error('Abort')`」的 stub 工具或 stub 节点；`turn('…', { signal })` 期间 `abort()` → 断言 `turn` **resolve**（不抛） |
| **封尾生效** | 构造 `AIMessage` 带一条 `tool_calls`、且该轮在 tools 之前 abort → 断言 `runner.messages` 中该 `tool_call_id` **已被 ToolMessage 应答**（无 dangling） |
| **打断后可续跑** | abort 后再 `turn('下一句')` → 断言不抛、`messages` 尾部无 dangling（模拟下一轮不会 400） |
| **confirm 覆盖** | `turn('…', { confirm: spy })` → 触发破坏性工具 → 断言调用的是**传入的** spy 而非构造时的 `confirm` |

> 若「stub 节点在 abort 时 reject」在真图里不易构造，则退一步用 `MockChatModel` 让某一跳返回一个永不 resolve 的工具（或 `vitest`/`test` 计时内挂起），再在外部 `abort()`，断言超步边界处抛出的 `Error('Abort')` 被 `signal.aborted` 判定捕获并正常收束。**具体构造方式在 plan 中以探测钉死**（🔬）。

### C. 回归

- 现有 `agent/chat/*.spec.ts` 全绿（`runner` / `repl` / `main` / `graph` / `interrupt` 等）。
- `npx tsc --noEmit` 通过（CLAUDE.md §5）。

### D. 明确不测

真浏览器下的打断端到端、`execFileSync` 阻塞期间的中断延迟。属于真端到端验收，成本高且与本次结构改动正交——如需单开 task。

---

## 7. 影响面与已知问题（设计 §5）

修改：

| 文件 | 改动 |
|---|---|
| `agent/chat/repl.ts` | 三态状态机 + `pump` 队列 + 打断入口 + confirm 注入 + `decideLine` 纯函数 + `/stop` `/clear` 命令 + 提示符重绘 |
| `agent/chat/runner.ts` | `TurnOptions`；`turn`/`buildConfig`/`runGraph` 透传 `signal`；abort 分支收束；`sealDanglingToolCalls`；confirm 覆盖 |
| `agent/chat/repl.spec.ts` | §6 A 组用例 |
| `agent/chat/runner.spec.ts` | §6 B 组用例 |

不改：`main.ts`、`graph.ts`、`tool-guard.ts`、`capability-tools.ts`、`ops-tools.ts`、`browser-*.ts`。

**已知问题（本次不解决，明确记录）**：

1. **协作式中断**：`execFileSync` 类同步工具（`scout` / `run_tests`）不听信号，Ctrl-C 需等其返回才生效。这是 Node 同步子进程的固有限制，不做改造。
2. **输出交错**：`running` 时 Agent 日志与用户输入行的视觉错位（§3.5），v1 仅重绘 REPL 自身输出。
3. **打断不撤销副作用**：打断前已执行的破坏性工具不回滚。

---

## 8. 风险与回滚（设计 §6）

| 风险 | 影响 | 缓解 |
|---|---|---|
| 以错误名判定打断（框架可能抛 `Error('Abort')` 而非 `AbortError`） | 打断被当成真错误上抛，或反之吞掉真错误 | §2.2 事实 + §4.2：以 `controller.signal.aborted` 判定，不匹配错误名 |
| abort 后检查点尾部悬空 `tool_calls` | 下一轮真实模型 API 400 | §5 封尾 + §6 B 组 dangling 断言 |
| 两处 readline 争用 stdin | 抢读、丢输入 | §3.6 单一属主；`main.ts` 路径始终由 REPL 传 confirm |
| 队列失控（大量粘贴） | 内存涨 / 连跑 | `MAX_QUEUE = 50` 上限 + 拒绝回显 |
| 打破既有 `repl` 交互（续行/粘贴/命令） | 回归 | `feedLine` 纯函数与 `idle` 路径**不动**；`running` 仅新增分支；§6 C 组回归 |
| 打断延迟被误报为「卡死」 | 用户体验 | §7 已知问题①写明；不同步工具不做改造 |

**回滚方案**：改动集中在 `repl.ts` / `runner.ts` 及两个 spec 文件，`git revert` 对应提交即可回到当前分支 `feature/langgraph-agent` 的 `HEAD`（提交 `4b0d013`）。`runner.ts` 的 `signal`/`confirm` 均为**可选入参**，缺省行为与现状一致，非 REPL 调用方零影响。

---

## 9. 与既有 spec 的关系

- 本 spec **不依赖** `2026-10-16-hierarchical-supervisor-agents-design.md`（层级 Supervisor 重构，状态待评审）。二者改动面正交：本 spec 只碰 REPL 交互与 runner 的取消/确认入参；Supervisor 重构碰 `graph.ts` / `agent/state.ts` / `agent/nodes/`。
- **实现顺序可独立**。若 Supervisor 重构先落地，本 spec 的 `runner.ts` 改动点（`buildConfig` / `runGraph` / `turn`）在其后的结构上同样成立——因为本 spec 不假设图内部是扁平还是层级，只走「一轮一次 `invoke` + `signal` + `extractInterrupt`」这条既有不变量。
