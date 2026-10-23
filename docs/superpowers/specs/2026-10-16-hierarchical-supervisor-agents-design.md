# 层级 Supervisor 多 Agent 重构 — 设计说明（spec）

- 日期：2026-10-16
- 状态：待评审
- 相关：`docs/superpowers/specs/2026-10-14-langgraph-chat-agent-design.md`（上一版对话式 Agent spec）、`agent/chat/`、`agent/nodes/`、`agent/state.ts`

---

## 1. 背景与目标

### 1.1 背景

`agent/chat/` 当前是**扁平结构**：一个 `createReactAgent` 图形，挂着 7 个能力工具（`explore_sitemap` / `mine_page` / `plan_tests` / `generate_code` / `run_tests` / `repair_failures` / `scout`）与一批 ops 工具；一轮对话里由同一个模型顺序挑工具，工具内部再串行跑节点。

带来的问题：

- **职责不隔离**——「探索」「规划编码」「跑测修复」三个阶段共用一份系统提示词与全部工具 schema，模型在几十个 schema 里选，行为不可预测、上下文虚高。
- **一切阻塞**——`mine_page` 一次只挖一个页面（节点自己从 `state.sitemap` 里挑第一个未挖页，`page-miner.node.ts:83-85`）。站点有 N 个待挖页面时，只能一轮一轮串行来，整体耗时随页面数线性增长，而这部分工作彼此完全独立，本可并行。

### 1.2 目标

1. **引入层级**：一个 Supervisor（主管）+ 三个按阶段分工的专职子 Agent，主管只负责「派发给谁」，不亲自干活。
2. **用官方预制**：顶层编排用 `@langchain/langgraph-supervisor` 的 `createSupervisor`，不手写 supervisor 循环与 handoff 协议。
3. **真并发**：把并发下沉到 `exploreAgent` 内部，对「每个待挖页面」用 `Send` 做真正的扇出并行（这是本次重构的**主要收益来源**）。
4. **零回归**：既有的 HITL 确认门（`interrupt`）、`MemorySaver` 记忆、失败隔离、日志与工具摘要行为**保持不变**。

### 1.3 非目标（YAGNI）

- ❌ 不做跨轮次持久化的任务队列 / 后台调度 / 断点续跑的作业系统。
- ❌ 不引入 `RemoteGraph`、不做跨进程或跨主机的 Agent。
- ❌ 不做「按需动态生成子 Agent 图」——三个子 Agent 在编译期固定。
- ❌ 不改能力节点内部已有的 LLM 调用方式与提示词内容（`resolveNodeModel` / `CAPABILITY_MAX_TOKENS` 沿用）。
- ❌ 不改被测产品配置，不碰 `maf/` 下稳定代码（CLAUDE.md §7）。
- ❌ 不追求「phase 与 phase 之间也并发」——见 §3.3，这是所选方案的固有限制。

### 1.4 范围

只动 `agent/chat/` 与 `agent/state.ts`，并给三个既有节点加少量「可被指定目标」的入参（`agent/nodes/`）。被测产品、`maf/`、主路线测试（`*.route.ts` / `*.spec.ts`）不在范围内。

---

## 2. 术语与约束

| 术语 | 含义 |
|---|---|
| Supervisor | 顶层主管 Agent，由 `createSupervisor` 生成，只做 handoff 决策 |
| 子 Agent | 专职的、编译后的 `StateGraph`，挂在 Supervisor 下 |
| handoff | 主管把控制权交给某个子 Agent 的动作，由框架的 `createHandoffTool` 产出（本质是一个返回 `Command` 的工具） |
| 扇出（fan-out） | 一个节点并行派生出多个分支，各分支独立跑，最后按 reducer 合并 |
| `Send` | 框架提供的「动态派发」原语，`addConditionalEdges` 的路由函数返回 `Send[]` 即触发扇出 |
| HITL | Human-in-the-loop，即破坏性操作前的人工确认门 |

### 2.1 硬约束（实现时不得违反）

1. **框架优先**：能用官方预制就不手写编排（全局约束）。
2. **依赖版本封顶**：`@langchain/langgraph-supervisor` 只能装 **`0.0.20`**。其 peerDependencies 为 `@langchain/core ^0.3.58` + `@langchain/langgraph ^0.2.72 || ^0.3.0 || ^0.4.0`，与本仓已装的 `core 0.3.80` / `langgraph 0.2.74` 相容；最新的 `1.1.3` 要求 `core ^1.1.48` / `langgraph ^1.4.18-rc.0`，**不兼容，不得引入**。
3. **子 Agent 必须是编译后的图**：`createSupervisor` 的 `agents` 形参类型为 `CompiledStateGraph[]`（不要求是 ReAct Agent）。每个子 Agent 编译时必须带 `name`。
4. **`createSupervisor` 返回未编译的 `StateGraph`**（不是 `CompiledStateGraph`），checkpointer 由我们自己在 `.compile({ checkpointer })` 时传入。
5. **并发只发生在子图内部**：`createSupervisor` 的边是 `addEdge(agent.name, supervisor.name)`，**构造上串行**，见 §3.3。
6. **中文**：提示词、代码注释、日志、`test.step` 名称一律中文（CLAUDE.md §1）。

### 2.2 已实证的框架事实（探测结论，实现以此为准）

| 事实 | 结论 | 探测方式 |
|---|---|---|
| 子图内 `interrupt()` 是否冒泡到父图 | **会**。子图节点抛出的中断出现在父图 `getState().tasks[].interrupts[]`，父级 `Command({resume})` 能精确回灌到子图节点（节点实收 `{"accept":true}`） | 用显式 `Annotation<string[]>` 通道复验，排除消息读回写法的干扰 |
| 子 Agent 用「函数 node + `{subgraphs:[agent]}` + 内部 `await agent.invoke(state, config)`」接线时，确认门是否仍生效 | **生效**。中断冒泡到顶层图、resume 正常回灌——即 `createSupervisor` 的 `makeCallAgent` 接线方式**不阻断 interrupt** | 完整复刻 `makeCallAgent` 的接线跑通 |
| 嵌套子图步数是否吃父图 `recursionLimit` | **不吃**。父图 `recursionLimit=20`、6 个节点各调一次跑 8 步的子图（子图累计 48 步），父图安然跑完 | 见 §6.1 |
| `Send` 扇出的负载是否算作共享通道写入 | **不算**。`Send(node, payload)` 的 payload 只作该分支的**输入**，不计入共享通道写入，故不会因 payload 触发并发写冲突 | 3 页扇出，仅共享通道用 concat reducer，跑通无冲突 |
| `Send` 扇出的正确落法 | 必须走 **`addConditionalEdges(节点, 路由函数返回 Send[], [目标])`**。把 `Send[]` 直接当节点返回值并声明 `{ ends: [...] }` 会报 `INVALID_GRAPH_NODE_RETURN_VALUE` | 两种写法对比实测 |

---

## 3. 架构总览（设计 §1）

### 3.1 顶层结构

```
                 ┌─────────────────────────────────────┐
                 │  Supervisor（createSupervisor, LLM）  │
                 │  —— 只做「派发给谁」，不亲自干活        │
                 └───────┬──────────────┬──────────────┘
        handoff(串行)    │              │              │
                 ┌───────▼──────┐ ┌─────▼───────┐ ┌────▼────────┐
                 │ exploreAgent │ │ planAgent   │ │ runAgent    │
                 │ 探索三件套    │ │ 计划+编码    │ │ 跑测+自修复  │
                 └──────────────┘ └─────────────┘ └─────────────┘
```

- 顶层用 `createSupervisor({ agents: [exploreAgent, planAgent, runAgent], llm, stateSchema, prompt, supervisorName })`。
- 子 Agent 间用框架自带的 handoff 工具（返回 `Command`）**串行**移交。
- 编译：`const graph = createSupervisor(...).compile({ checkpointer: memorySaver })`（事实 §2.2 第 4 条）。
- `ChatRunner`（`agent/chat/runner.ts`）与 REPL（`agent/chat/repl.ts`）**对外行为不变**：仍然是一轮一次 `invoke`，仍用 `extractInterrupt` + `Command({resume})` 循环接管中断。

### 3.2 三个子 Agent 的职责与工具划分

三个子 Agent **按阶段切分**，各自只挂本阶段的工具（上下文隔离、职责单一）：

| 子 Agent | 工具（复用现有 `capability-tools`） | 图形态 |
|---|---|---|
| `exploreAgent` | `explore_sitemap`、`scout`、`mine_page` + **只读 ops** | **自建 `StateGraph` + `Send` 扇出**（见 §4） |
| `planAgent` | `plan_tests`、`generate_code` | `createReactAgent` |
| `runAgent` | `run_tests`、`repair_failures` + **破坏性 ops** | `createReactAgent` |

- **命名**：文件用 kebab-case（CLAUDE.md §2），图名用 camelCase 以便 handoff 显示。
- `exploreAgent` 是**确定性流水线**（探索 → 扇出侦察 + 挖矿），不需要模型在里面挑工具，因此它是自建 `StateGraph` 而非 `createReactAgent`；其内部节点各自用 `resolveNodeModel` 拿模型。
- `planAgent` / `runAgent` 保留 ReAct 形态，工具选择仍由模型决定。

### 3.3 必须知悉的代价：phase 之间仍是串行

> **官方 `createSupervisor` 在构造上就是串行的。** 它给每个子 Agent 加的边是 `addEdge(agent.name, supervisor.name)`，同一时刻只有一个子 Agent 在跑。所以「顶层并发派发」（explore 与 plan 同时跑）它**做不到**——这不是配置问题。

也就是说：

- ✅ **「不阻塞」在 explore 阶段成立**——这是最耗时、页面最多的一阶段，收益最大。
- ⚠️ **phase 与 phase 之间仍是串行**。若未来需要顶层并发，只能弃用官方 supervisor、手写一张 `Send` 图；本次不做（§1.3）。

---

## 4. exploreAgent 的 `Send` 扇出（设计 §2）

### 4.1 扇出拓扑

`exploreAgent` 自身的 `StateGraph`：

```
START → [explore_sitemap]                    ← 串行入口：用共享 page 抽 sitemap
            │
     条件边：对每个 { url, title } 返回 Send
            │
      ┌─────┼─────┬─────┬─── ...            ← 每个页面一个分支，真并发
      ▼     ▼     ▼     ▼
   [scout]→[mine]  ...                      ← 分支内：先侦察再挖页面
      │
    合并（reducer 汇聚）→ [finalize] → END   ← 串行收尾：统一产出 pendingFix
```

落法（事实 §2.2 第 5 条）：
`addConditionalEdges('explore_sitemap', (state) => state.sitemap.map((p) => new Send('scout', { url: p.url, title: p.title })), ['scout'])`，再 `addEdge('scout','mine')`、`addEdge('mine', END)`。

### 4.2 为什么这里能真并发

**因为这两个节点本来就不碰共享 `page`：**

| 节点 | 隔离方式 | 依据 |
|---|---|---|
| `scout` | `execFileSync('npx', ['tsx', runnerPath])` —— **独立子进程 + 自己的浏览器**，不共享父进程的 `page` | `agent/nodes/scout-runner.node.ts:52-57` |
| `mine_page` | 优先读 `state.scoutData[url]` 指向的 `.dom.json`，**不碰 `page`** | `agent/nodes/page-miner.node.ts:94-97` |

唯一依赖共享 `page` 的是入口 `explore_sitemap`——它**串行跑一次**，无竞争。

### 4.3 三条硬约束（本次要落的改动）

1. **分支必须钉住自己的目标页。**
   现在 `mine_page` 是自己从 `state.sitemap` 里挑第一个未知页（`page-miner.node.ts:83-85`）——扇出时每个分支都挑到同一个首元素就全废了。
   → 给 `mine_page` 加可选入参 `{ url, title }`（**schema 里已有**，`capability-tools.ts:167-170`，但节点当前不真正消费它；本次让节点消费它），分支把 `Send` 载荷里的 url 传进去。`scout` 同理，加可选 `{ url }`，只对该页出图。

2. **分支内禁止回退到实时浏览器。**
   `mine_page` 的 else 分支会 `clickMenuItemByText(page, ...)`（`page-miner.node.ts:99-124`）——并发下抢同一个 `page` 必然串台。
   → 分支内**先 `scout` 产出 JSON**，`mine_page` 必定走 JSON 路径；「实时回退」这条路径只保留在串行的非扇出场景。因 `scout → mine` 在同一分支内顺序执行，分支状态已含自己那份 `scoutData`，JSON 路径必然命中。

3. **状态写入改走 reducer 合并。**
   现在节点都写 `[...state.generatedPages, f]`——多个分支基于同一快照读、各自 append，会互相覆盖。
   → 被并发写的 channel 加 reducer：`sitemap`、`generatedPages`、`availablePages`、`scoutData`（`Record` 需 merge reducer）。

### 4.4 `newPage` 续跑保障的收敛

`page-miner.node.ts:159-171` 那段「newPage 续跑保障」是为 Supervisor 串行闭环设计的（补完页面必须有 `pendingFix`，否则断链）。

扇出场景下每个分支都会触发它——**需收敛成「扇出完成后由 `exploreAgent` 统一产出 `pendingFix`」**：扇出分支内只负责生成 page 文件、不写 `pendingFixes`；由收尾节点 `finalize` 检查本轮是否新增页面，新增则写**一条** `pendingFix`。

### 4.5 明确划出范围外

`interrupt()` 确认门只挂在**破坏性 ops 工具**上（§5），探索三件套不破坏被测产品、无 interrupt；因此**「`Send` 分支里的 interrupt 是否冒泡」这一层本次不需要解决**，不去碰。

---

## 5. ops 工具与确认门归属（设计 §3）

### 5.1 确认门：零改动

确认门机制**零改动**。`confirmDestructive` 挂在**工具执行体**里（`agent/chat/ops-tools.ts:32`，在 `op.handler` 之前），不是挂节点。所以「谁拦」的答案是：

> 拦截发生在**调用该工具的那个子 Agent 内部**，冒泡到 supervisor 顶层图，由 `runner.ts` 现有的 `extractInterrupt` + `resume` 循环统一接管。

runner 根本不关心工具挂在顶层还是子 Agent——HITL 栈原样复用，**不改一行**（依据：§2.2 第 2 条已实证）。

### 5.2 ops 归属：方案 A（按用途分摊）

先厘清这批工具的属性——它们和 6 个能力节点不是一个轴：

| 类别 | 例子 | 性质 |
|---|---|---|
| 只读 ops | `appCardExists`、`discoverAppInterfaces` | 发现/查询，无副作用 |
| 破坏性 ops | `addApp`、`sendProxyRequest`、开风险策略… | **作用于被测产品**，走确认门 |

**方案 A（采纳）——按用途分摊：**

- **readonly ops → 挂 `exploreAgent`**（探索期发现用）
- **破坏性 ops → 挂 `runAgent`**（「执行/作用于产品」阶段）

理由：破坏性 ops 本质是「动被测产品」，天然属于执行阶段；只读 ops 属于探索。每个子 Agent 只加载自己相关的 schema，上下文不虚高。

代价：只读 ops 的定义会在 explore 出现一次（薄包装、无状态，重复挂载零副作用）。

**否决的方案 B——ops 全挂 supervisor 自身**（`createSupervisor({ tools })`）：一次 ops 调用不必绕道子 Agent、确认门就在顶层节点，看似更简单；但违背 §3.1「supervisor 只派发不干活」的定位，几十个 ops schema 会撑爆 supervisor 上下文，且它要在「派发」与「自己动手」间反复决策，行为更不可预测。

**归属的复用方式**：`buildCapabilityTools`（`capability-tools.ts:135`）目前一次性构造全部 7 个工具。本次**加一个「按名字子集构造」的入参**（names 过滤），三个子 Agent 各取自己那几个；ops 工具同理按类别拆两组。

---

## 6. 递归上限与失败隔离（设计 §4）

### 6.1 递归上限：无需改动（实测推翻早期担忧）

早期担心「子 Agent 内部 ReAct 步数会吃光顶层 25/50 的预算」。**实测证伪**：

```
结果：父图跑完，未触限 → 嵌套子图步数【不计入】父图 recursionLimit
```

（父图 `recursionLimit=20`，6 个节点各调一次跑 8 步的子图 → 子图累计 48 步，父图安然跑完。）

机理：langgraph 每个嵌套图**独立开一个 `PregelLoop`**，`step` 从自己的 checkpoint 命名空间从 0 起算，`stop = step + recursionLimit`。子图**继承**父图的 `recursionLimit` 值，但**各算各的**。所以：

- 顶层 supervisor 的 loop 只需覆盖「几次交接」，`maxHops * 2 = 50` 绰绰有余；
- 每个子 Agent 各自拿到一份 50 的预算，互不挤占；
- `recursionLimitFor()`（`runner.ts:33-35`）**一行不改**。

**残留待验证项**（写进 plan，不在此定）：`runner.ts:27-32` 那条「偶数 limit ⇒ 触限尾是 `ToolMessage`、无悬空 `tool_calls`」的不变量，是在**单个** ReAct 循环上推的。嵌套后每个 loop 各自满足同样代码路径，理论上仍成立；实现时用一条测试钉死它（§7 A 组末行）。

### 6.2 失败隔离：独立 `errors` channel

现状：节点抛错 → 整个 `invoke` reject → `runGraph` rethrow → REPL 打印「执行出错」后**继续下一轮**（`agent/chat/repl.ts:149-151`）。单层时这没问题。

扇出后会变糟：**explore 分支里任何一个页面 scout/mine 抛错，会拖垮整批**——其余已在飞的页面白跑。而 CLAUDE.md §6 的既定方针是「子步骤失败…然后继续执行后续步骤」。

**方案（采纳）：分支级 try/catch + 独立 `errors` channel。**

- 每个页面的「scout → mine」在**分支内**包一层 try/catch：失败就把 `{ url, error }` 收进状态、继续跑其余分支；批次照常完成，失败清单回喂给模型（可重试或如实报告）。
- **只给扇出分支加**；`planAgent` / `runAgent` 是串行阶段，硬失败就是真失败，保持上抛（REPL 已有兜底）。
- **落法**：`AgentState` 加一个 `errors` channel（**reducer = concat**，写入累加而非替换），元素形如 `{ url, message }`。**不复用 `pendingFixes`**。

**为什么不用 `pendingFixes`**（四层理由，已在对话中确认）：

1. `pendingFixes` 是**项目局部**的路由控制信号（仅定义于 `agent/state.ts:81`，在 `node_modules` 中零命中），它的语义是「请模型改代码」，不是「基础设施出错」。
2. 复用会让 `agent/chat/` 的 `generate_code` 误以为需要进入修复模式（`route-coder.node.ts:97,143` 依 `length > 0` 切换提示词）。
3. 复用会污染 `route-coder` 的修复提示词（它把每条 fix 映射进 prompt）。
4. `debugger.node.ts:43,52` 以 **REPLACE** 语义独占生产 `pendingFixes`，并发写入会与之语义冲突。

**另一条不用选、但要点明的**：`scout` 节点自己已经吞了脚本执行失败（`scout-runner.node.ts:59-62` catch 后继续），这条天然的容错**保留**。

### 6.3 确认门 / 中断：已闭环，零改动

中断在子 Agent 内的工具里抛出 → 冒泡到顶层（§2.2 第 1、2 条实证）→ `runner.extractInterrupt` 读到**父图**快照的 `tasks[].interrupts[]` → `resume` 经框架路由回子图命名空间。

本地子图与父图**共用 `thread_id`**、各自带 `checkpoint_ns`，`MemorySaver` 按二者联合寻址，**不会串**。

---

## 7. 测试策略（设计 §5）

**测试栈沿用现状**（已核实）：`MockChatModel`（脚本化回复/工具调用）+ 注入 stub 节点 + `MemorySaver` + 真 `graph.invoke`；`fixtures.ts` 包裹，`page: {} as never` **不进真浏览器**。

> **新增测试全部不上真浏览器、不跑 scout 子进程**——扇出逻辑用 stub 节点就能钉死。

### A. 纯图测试（主战场，无副作用）

| 要钉死的行为 | 怎么测 | 对应设计 |
|---|---|---|
| **扇出拓扑**：sitemap 有 N 页 → 出 N 条并行分支 | stub `explore_sitemap` 返回 3 页；stub scout/mine 记录各自收到的 url；断言 3 个 url 都被处理且互不串 | §4.1 |
| **分支钉住目标页**（回归） | stub mine 断言拿到的是 `Send` 载荷里的 url，而非「自选首个未知页」 | §4.3 约束① |
| **reducer 合并不丢** | 3 分支各产 1 个 `generatedPages`/`sitemap` 条目 → 断言合并后长度 = 3（若用头覆盖型 reducer 会 = 1，测试即失败） | §4.3 约束③ |
| **失败隔离** | 1 个分支的 mine 抛错 → 断言：其余 2 分支跑完、`errors` 里恰 1 条、`pendingFixes` **未被污染** | §6.2 |
| **`errors` channel reducer = concat** | 两处写入 → 断言累加而非替换 | §6.2 |
| **递归不变量**（回归） | 触限时断言快照尾是 `ToolMessage`、无悬空 `tool_calls`（每个 loop 各自持此不变量） | §6.1 |
| **supervisor 接线** | 编译产物含 handoff 工具、子 Agent 名齐备；MockChatModel 驱动一次 handoff 序列 | §3.1 |

### B. 集成测试（真图 + 真 ops stub，仍不跑真模型）

- **嵌套 interrupt 往返**（对照现有 `agent/chat/interrupt.spec.ts`）：把一个**破坏性 ops 工具挂进子 Agent**，跑四条断言——「首轮 invoke → 顶层 `getState` 检出中断 → `resume accept=true` → 副作用执行」/「`accept=false` → 不执行」。
  这正是 §2.2 第 1、2 条探测的**固化成测试**。

### C. 回归

- 现有 `agent/chat/*.spec.ts` 全绿（`runner` / `repl` / `main` / `graph` / `interrupt` 等）。
- `npx tsc --noEmit` 类型检查通过（CLAUDE.md §5）。
- **精确跑**指定 spec 文件——不整跑 `npx playwright test agent`（含真实扫描/项目生成的副作用，是既有教训）。

### D. 明确不测

真浏览器下的扇出端到端、真 scout 子进程的并发。不是不需要，而是这类验证属于**「真端到端验收」**，成本高、脆、且与本次结构改动正交——如需，单开 task，不塞进本 spec 的测试面。

---

## 8. 影响面（文件清单）

新增（`agent/chat/agents/`）：

| 文件 | 职责 |
|---|---|
| `explore.agent.ts` | 构造 `exploreAgent`：`StateGraph`，`explore_sitemap` → `Send` 扇出(`scout`→`mine`) → `finalize` |
| `plan.agent.ts` | 构造 `planAgent`：`createReactAgent` + `plan_tests` / `generate_code` |
| `run.agent.ts` | 构造 `runAgent`：`createReactAgent` + `run_tests` / `repair_failures` + 破坏性 ops |
| `supervisor.ts` | `createSupervisor` 组装、工具分配、stateSchema、prompt；导出编译好的图 |

修改：

| 文件 | 改动 |
|---|---|
| `agent/chat/graph.ts` | `buildChatGraph` 改为组装 supervisor（保留函数名以免动 REPL 接线），或改名 `buildAgentGraph` |
| `agent/chat/capability-tools.ts` | 支持按名字**子集**构造；`mine_page` / `scout` 的入参真正被节点消费 |
| `agent/chat/runner.ts` | 装配 supervisor 图；`recursionLimitFor` 与 interrupt 循环**不变** |
| `agent/chat/system.prompt.ts` | supervisor 提示词；新增三个子 Agent 的提示词 |
| `agent/state.ts` | 新增 `errors` channel（`{ url, message }[]`，concat）；并发写的 channel 加 reducer |
| `agent/nodes/page-miner.node.ts` | 消费 `{ url, title }` 入参；分支内禁用浏览器回退；`newPage` 逻辑移交 `finalize` |
| `agent/nodes/scout-runner.node.ts` | 支持只对指定页面侦察 |
| `package.json` | 新增 `@langchain/langgraph-supervisor@0.0.20` |

**state schema 说明**：`AgentState`（`agent/state.ts:88`）当前**不含 `messages`**。supervisor 与三个子 Agent 需要一份**同时含 `messages` 与领域字段**的 stateSchema——实现时以 `MessagesAnnotation.spec` 合入 `AgentState` 的通道作为共用 schema，并作为 `createSupervisor({ stateSchema })` 的实参；三个子 Agent 编译时使用同一 schema。这是全图能跑通的前提，必须在 Task 1 落定。

**page 参数说明（前置事实）**：设计 `2026-10-16-chat-browser-session-design.md` 会先把 `page` 从裸 `Page` 改为可变持有者 `PageHolder`（`{ current: Page }`），使工具在**执行时**读 `.current`。**本 spec 以该改动已落地为前提**——兄弟 spec 明确**先落地**（见其 §8.2），故本重构的 `runner.ts` / `capability-tools.ts` / `ops-tools.ts` 一落笔即按持有者写法处理，不必二次返工。

---

## 9. 风险与回滚

| 风险 | 影响 | 缓解 |
|---|---|---|
| `@langchain/langgraph-supervisor@0.0.20` 的 peer 约束在安装时被 npm 拒绝或提升出不兼容的 `core` | 装不上 / 运行期报错 | 装后立即跑 §7 A 组「supervisor 接线」测试；必要时 `--legacy-peer-deps` 并核对 `npm ls @langchain/core` 仍为单实例 0.3.80 |
| supervisor 与子 Agent 的 stateSchema 不兼容（缺 `messages` / 通道类型不符） | 编译或运行期报错 | §8 已列为 Task 1 前置；先用最小骨架图跑通再填节点 |
| 扇出时 reducer 配置漏了某个并发写通道 | 产物静默丢条目 | §7 A 组「reducer 合并不丢」测试以「长度 = 分支数」硬断言 |
| 分支内 `mine_page` 意外走到浏览器回退 | 并发抢 `page` 串台 | §4.3 约束②；分支内强制 `scout → mine` 顺序，JSON 必命中 |
| handoff 行为不可预测（模型在三个子 Agent 间反复横跳） | 额外 API 调用 / 迟迟不收敛 | 顶层 `recursionLimit = maxHops * 2` 兜底触限即停；supervisor 提示词明确阶段顺序 |

**回滚方案**：本次改动集中在 `agent/chat/` 与 `agent/state.ts` 的新增文件；`git revert` 对应提交即可回到「单 `createReactAgent` 扁平结构」。`agent/nodes/` 的三处改动均为**新增可选入参 / 抽出逻辑**，不改变原调用路径的既有行为，可独立回滚。上一个已知可用的状态是当前分支 `feature/langgraph-agent` 的 `HEAD`（提交 `5a1090f`）。
