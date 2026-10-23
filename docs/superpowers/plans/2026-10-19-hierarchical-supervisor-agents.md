# 层级 Supervisor 多 Agent 重构 — 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `agent/chat/` 从「单 `createReactAgent` 扁平图」重构为「一个 Supervisor + exploreAgent / planAgent / runAgent 三个按阶段分工的子 Agent」，并把页面挖掘从串行改为 exploreAgent 内部的 `Send` 真扇出并行。

**Architecture:** 顶层用 `@langchain/langgraph-supervisor@0.0.20`（版本锁死）的 `createSupervisor` 做派发，子 Agent 为编译后的图；exploreAgent 是自建 `StateGraph`（确定性流水线：`explore_sitemap` → 按未挖页面 `Send` 扇出 `scout`→`mine` → `finalize` 收尾），plan/run 两个子 Agent 保留 `createReactAgent`。领域状态双轨同步：图通道 reducer 合并（扇出需要）+ 节点包装器 `Object.assign(sharedState, patch)` 回写 ChatRunner 持有的 `AgentState`（同 turn 内后续阶段的工具经闭包读到最新值）。确认门、MemorySaver、REPL 全部不动。

**Tech Stack:** TypeScript（strict / ES2022 / Node16）、LangGraph（`createReactAgent` / `StateGraph` / `Send` / `Annotation` / `MemorySaver` / `Command`）、`@langchain/langgraph-supervisor@0.0.20`、Playwright Test 运行器（`fixtures.ts` 的 `test` / `expect`）、`MockChatModel`（`agent/llm/mock-chat-model.ts`）。

**Spec:** `docs/superpowers/specs/2026-10-16-hierarchical-supervisor-agents-design.md`

## Global Constraints

- **`@langchain/langgraph-supervisor` 只能装 `0.0.20`**（spec §2.1 硬约束 2）；`1.1.3` 与本仓 `core 0.3.80` / `langgraph 0.2.74` 不兼容，不得引入。装后必须 `npm ls @langchain/core` 核验单实例 0.3.80。
- **框架优先**：supervisor 循环与 handoff 协议用官方预制，不手写（spec §2.1-1）。
- **子 Agent 必须编译后的图且带 name**（spec §2.1-3）；**checkpointer 只在顶层 `.compile({ checkpointer })` 传**（spec §2.1-4），子图不带。
- **并发只发生在 exploreAgent 子图内部**；`Send` 必须走 `addConditionalEdges` 路由函数返回（spec §2.2 事实 5）。
- **确认门 / HITL 零改动**：`confirmDestructive` 仍挂工具执行体，中断冒泡到顶层由 `runner.ts` 现有 `extractInterrupt` + `Command({resume})` 循环接管（spec §5.1）。
- **中文**：提示词、注释、日志、test.step 名称一律中文（CLAUDE.md §1）；变量/函数/类名英文。
- **不自动 `git commit` 生成的产物文件**（CLAUDE.md §3）：本计划各 Task 末尾的提交步骤仅入库本计划的代码/测试改动；Agent 运行时生成的 page/route/spec 产物不在此列。
- **测试精确点名 spec 文件**，不整跑 `npx playwright test agent`（含真实扫描/项目生成副作用，既有教训）。
- **回滚基线**：`feature/langgraph-agent` 当前 `HEAD`（提交 `73cc482`）。
- 明确不改：`agent/chat/repl.ts`、`agent/chat/main.ts`、`agent/chat/browser-session.ts`、`agent/chat/browser-tools.ts`、`agent/chat/tool-guard.ts`、`maf/` 下任何代码、被测产品配置。

## Review Focus

以下五类输入/失效模式是 spec 隐含、但任务自带测试未覆盖或最易咬使用者的，逐条钉死在归属 Task：

1. **模型在子 Agent 里调用未挂载的工具**（如 planAgent 收到 `run_tests`）——期望：ToolNode 报错回喂为 ToolMessage，回合继续、不崩。→ Task 6。
2. **嵌套 loop 后递归触限尾出现悬空 `tool_calls`**（「偶数 limit ⇒ 尾为 ToolMessage」不变量是在单层 ReAct 上推的，spec §6.1 残留项）——期望：触限后下一轮真实模型 API 不 400。→ Task 7 钉死；若破，在递归错误分支复用 `sealDanglingToolCalls()`。
3. **同 turn 内 explore 产出的领域状态对 plan/run 阶段不可见**（扇出只写图通道，plan 阶段工具读的是闭包 state）——期望：explore 完成后 plan 阶段能读到新 sitemap/generatedPages。→ Task 5（节点包装器回写 sharedState 的测试）。
4. **扇出分支里 `mine_page` 拿不到 scout JSON 时回退浏览器**——并发抢共享 page 必串台（spec §4.3 约束②）——期望：fanOut 模式下宁可记 `errors` 也不碰 page。→ Task 3。
5. **partitionTools 遇到未分类工具名**——期望：fail-fast 抛错，而不是静默落入某个免确认组绕过确认门。→ Task 6。

**与 spec 的两处偏差（实现时以此为准，不回头改 spec）：**

1. spec §5.2「只读 ops 挂 exploreAgent」**调整为挂 planAgent**：exploreAgent 是无模型的确定性 `StateGraph`，挂不了工具；只读 ops（`appCardExists` / `discoverAppInterfaces`）是规划期的发现手段，归 planAgent。spec §8 的「`buildCapabilityTools` 加 names 子集入参」**不做**：改为装配层 `partitionTools` 按名拆分一次性构造好的全部工具（工具是薄包装、模型惰性解析，构造全部代价可忽略），少一个入参少一处分支。
2. spec §4.1 的扇出拓扑 `Send('scout') + addEdge('scout','mine')` 中，mine 节点经普通边到达、拿不到 `Send` 载荷。落法改为：**scout 节点返回 `Command({ update, goto: new Send('mine', { url, title }) })`**，把目标页继续作为 mine 的输入；若 langgraph 0.2.74 的节点返回 `Command.goto` 不支持 `Send`，退化为单个复合分支节点 `scout_mine`（节点内顺序执行 scout → mine，对外行为等价，测试不变）。

---

## 文件结构

**新增：**

| 文件 | 职责 |
|---|---|
| `agent/chat/state.ts` | `ChatStateAnnotation`（MessagesAnnotation.spec + 领域通道 + reducer）、reducer 纯函数、`DOMAIN_STATE_KEYS` |
| `agent/chat/agents/explore.agent.ts` | `buildExploreAgent`：`StateGraph` + `Send` 扇出 + 分支 try/catch + finalize |
| `agent/chat/agents/plan.agent.ts` | `buildPlanAgent`：`createReactAgent`（plan_tests / generate_code / 只读 ops） |
| `agent/chat/agents/run.agent.ts` | `buildRunAgent`：`createReactAgent`（run_tests / repair_failures / 破坏性 ops / restart_browser） |
| `agent/chat/agents/supervisor.ts` | `partitionTools` 按名分组、`buildAgentGraph` 组装 supervisor 并编译 |

**修改：**

| 文件 | 改动 |
|---|---|
| `package.json` / `package-lock.json` | 新增 `@langchain/langgraph-supervisor@0.0.20` |
| `agent/state.ts` | 新增 `AgentError` 类型；`AgentState` 新增 `errors?: AgentError[]` |
| `agent/nodes/page-miner.node.ts` | 消费 `config.configurable.target`；`fanOut` 模式禁浏览器回退、不写 `pendingFixes` |
| `agent/nodes/scout-runner.node.ts` | 抽出并导出 `pickScoutTargets(state, target?)`；消费 `config.configurable.target` 单页侦察 |
| `agent/chat/capability-tools.ts` | `mine_page` / `scout` 把工具入参透传进节点 config；`scout` 加 `{url}` schema；导出 `READONLY_OPS` / `SCAFFOLD_TOOLS` |
| `agent/chat/graph.ts` | `buildChatGraph` 改为 re-export `buildAgentGraph`（保留函数名，REPL/runner 接线不动） |
| `agent/chat/system.prompt.ts` | 新增 `SUPERVISOR_SYSTEM_PROMPT` / `PLAN_SYSTEM_PROMPT` / `RUN_SYSTEM_PROMPT`；原 `CHAT_SYSTEM_PROMPT` 移除 |
| `agent/chat/runner.ts` | turn 入参播种领域通道；回合结束把领域通道同步回 `this.state` |
| `agent/chat/graph.spec.ts` | 重写为 supervisor 组装冒烟 |
| `agent/chat/runner.spec.ts` | MockChatModel 脚本前插 `transfer_to_*` 条目 |
| `agent/chat/interrupt.spec.ts` | MockChatModel 脚本前插 `transfer_to_runAgent` |

---

### Task 1: 安装 supervisor 包并跑通最小 handoff 冒烟

先把依赖装对（spec §9 风险表第 1 行：装不上 / peer 冲突要在最开始暴露），并用一个与仓库代码无关的最小用例验证「官方 supervisor + handoff + MockChatModel」这条骨架在本仓依赖版本下真能跑。

**Files:**
- Modify: `package.json`、`package-lock.json`
- Test: `agent/chat/agents/supervisor.spec.ts`（新增；本 Task 只放冒烟用例，后续 Task 继续追加）

**Interfaces:**
- Consumes: `createSupervisor`（`@langchain/langgraph-supervisor`）、`createReactAgent`（`@langchain/langgraph/prebuilt`）、`MockChatModel`。
- Produces: 依赖就位、冒烟通过——后续 Task 直接 import 使用。

- [ ] **Step 1: 锁定版本安装**

```bash
npm install --save-exact @langchain/langgraph-supervisor@0.0.20
npm ls @langchain/core
```

Expected: 安装成功；`npm ls` 输出中 `@langchain/core` 只有一条 `0.3.80`，无 `invalid` / 多实例。若 npm 报 peer 冲突，加 `--legacy-peer-deps` 重试并再次核验 `npm ls`。

- [ ] **Step 2: 写冒烟测试**

创建 `agent/chat/agents/supervisor.spec.ts`：

```ts
import { test, expect } from '../../../fixtures';
import { z } from 'zod';
import { tool } from '@langchain/core/tools';
import { HumanMessage } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { createSupervisor } from '@langchain/langgraph-supervisor';
import { MockChatModel } from '../../llm/mock-chat-model';

test('最小骨架：supervisor 经 handoff 把回合交给子 Agent 并收回', async () => {
    const ping = tool(async () => 'pong', {
        name: 'ping',
        description: '回声',
        schema: z.object({}),
    });
    const worker = createReactAgent({
        llm: new MockChatModel([{ toolCalls: [{ id: 't1', name: 'ping', args: {} }] }, { text: '工人干完了' }]),
        tools: [ping],
        name: 'worker',
    });
    const supervisor = createSupervisor({
        agents: [worker],
        llm: new MockChatModel([{ toolCalls: [{ id: 'h1', name: 'transfer_to_worker', args: {} }] }, { text: '收工' }]),
    });
    const graph = supervisor.compile();

    const out = (await graph.invoke({ messages: [new HumanMessage('开始')] })) as { messages: BaseMessage[] };

    expect(String(out.messages[out.messages.length - 1].content)).toContain('收工');
});
```

- [ ] **Step 3: 跑测试**

Run: `npx playwright test agent/chat/agents/supervisor.spec.ts --workers=1 --reporter=list`
Expected: PASS，1 passed。若报 peer / 类型错误，回到 Step 1 处理依赖，不得绕过版本锁。

- [ ] **Step 4: 类型检查与提交**

Run: `npx tsc --noEmit`（Expected: 退出码 0）

```bash
git add package.json package-lock.json agent/chat/agents/supervisor.spec.ts
git commit -m "chore(chat): 引入 langgraph-supervisor 0.0.20 并冒烟最小 handoff"
```

---

### Task 2: `ChatStateAnnotation`、reducers 与 `errors` 通道

supervisor 与子 Agent 需要一份同时含 `messages` 与领域字段的 stateSchema（spec §8「这是全图能跑通的前提」）。被扇出并发写的通道必须配 reducer（spec §4.3 约束③），新增的 `errors` 通道 reducer = concat（spec §6.2）。

**Files:**
- Create: `agent/chat/state.ts`
- Modify: `agent/state.ts`（`AgentError` + `AgentState.errors`）
- Test: `agent/chat/state.spec.ts`（新增）

**Interfaces:**
- Consumes: `AgentState` 全部字段类型、`MessagesAnnotation`（`@langchain/langgraph`）。
- Produces:
  - `export interface AgentError { url: string; message: string }`（`agent/state.ts`）；`AgentState` 新增 `errors?: AgentError[]`（可选，与 `scoutRun?` 风格一致）。
  - `export function mergePagesByUrl(prev: PageInfo[], next: PageInfo[]): PageInfo[]`——按 `url` 去重、后者覆盖前者。
  - `export const concatReducer = <T,>(prev: T[], next: T[]): T[] => [...prev, ...next]`
  - `export function concatUniqueBy<T>(keyFn: (item: T) => string): (prev: T[], next: T[]) => T[]`——拼接后按 keyFn 去重（后者覆盖前者）。
  - `export function mergeRecordReducer<T>(prev: Record<string, T>, next: Record<string, T>): Record<string, T>`——`{ ...prev, ...next }`。
  - `export const ChatStateAnnotation = Annotation.Root({ ...MessagesAnnotation.spec, /* 领域通道 */ })`；领域标量通道（`goal` / `env` / `iteration` / `maxIterations` / `hopCount` / `maxHops` / `currentPlan` / `pendingFixes` / `finalReport` / `scoutRun` / `availableOps`）用默认 last-write-wins，并带安全默认值（`goal: ''`、`iteration: 0`、`maxIterations: 3`、`hopCount: 0`、`maxHops: 25`、数组型默认 `() => []`、`currentPlan: null`、`pendingFixes: () => []`、`finalReport: ''`、`scoutRun: false`）；`env` 不给默认值（runner 每轮播种）。并发写通道的 reducer 分配：`sitemap → mergePagesByUrl`、`generatedPages → concatReducer`、`availablePages → concatUniqueBy(filePath)`、`generatedRoutes/generatedSpecs → concatUniqueBy(filePath)`、`testResults → concatReducer`、`scoutData → mergeRecordReducer`、`errors → concatReducer`。
  - `export const DOMAIN_STATE_KEYS = ['goal','env','iteration','maxIterations','hopCount','maxHops','sitemap','availablePages','availableOps','generatedPages','generatedRoutes','generatedSpecs','testResults','currentPlan','pendingFixes','finalReport','scoutRun','scoutData','errors'] as const`
  - `export type ChatState = typeof ChatStateAnnotation.State`

- [ ] **Step 1: 写失败的测试**

创建 `agent/chat/state.spec.ts`：

```ts
import { test, expect } from '../../fixtures';
import { Annotation, StateGraph, MessagesAnnotation } from '@langchain/langgraph';
import { HumanMessage } from '@langchain/core/messages';
import type { PageInfo } from '../state';
import { ChatStateAnnotation, DOMAIN_STATE_KEYS, mergePagesByUrl, concatUniqueBy, mergeRecordReducer } from './state';

test('mergePagesByUrl：按 url 去重，后者覆盖前者', () => {
    const a: PageInfo = { title: '旧', url: 'http://x/1', hasPageEntity: false };
    const b: PageInfo = { title: '新', url: 'http://x/1', hasPageEntity: true };
    const c: PageInfo = { title: '其它', url: 'http://x/2', hasPageEntity: false };
    expect(mergePagesByUrl([a, c], [b])).toEqual([b, c]);
});

test('concatUniqueBy：拼接后按 key 去重，后者覆盖前者', () => {
    const dedupe = concatUniqueBy((f: { filePath: string; content: string }) => f.filePath);
    const prev = [{ filePath: 'a.ts', content: '旧' }];
    const next = [{ filePath: 'a.ts', content: '新' }, { filePath: 'b.ts', content: 'x' }];
    expect(dedupe(prev, next)).toEqual([{ filePath: 'a.ts', content: '新' }, { filePath: 'b.ts', content: 'x' }]);
});

test('mergeRecordReducer：后者键覆盖前者，其余保留', () => {
    expect(mergeRecordReducer({ a: '1', b: '2' }, { b: '3' })).toEqual({ a: '1', b: '3' });
});

test('errors 通道 reducer = concat：扇出分支并发写入各自条目不丢', async () => {
    const probe = Annotation.Root({
        ...MessagesAnnotation.spec,
        errors: Annotation<{ url: string; message: string }[]>({
            reducer: (a, b) => [...a, ...b],
            default: () => [],
        }),
    });
    const fail = (url: string) => async () => ({ errors: [{ url, message: 'boom' }] });
    const graph = new StateGraph(probe)
        .addNode('f1', fail('u1'))
        .addNode('f2', fail('u2'))
        .addEdge('__start__', 'f1')
        .addEdge('__start__', 'f2')
        .compile();
    const out = (await graph.invoke({ messages: [new HumanMessage('x')] })) as { errors: { url: string }[] };
    expect(out.errors.map((e) => e.url).sort()).toEqual(['u1', 'u2']);
});

test('ChatStateAnnotation 领域通道齐备且 messages 来自 MessagesAnnotation', () => {
    for (const key of DOMAIN_STATE_KEYS) {
        expect((ChatStateAnnotation.spec as Record<string, unknown>)[key]).toBeDefined();
    }
    expect((ChatStateAnnotation.spec as Record<string, unknown>).messages).toBeDefined();
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/state.spec.ts --workers=1 --reporter=list`
Expected: FAIL——`Cannot find module './state'`。

- [ ] **Step 3: 实现**

`agent/state.ts` 末尾附近新增 `AgentError` 并在 `AgentState` 加 `errors?: AgentError[]`（中文注释：扇出分支失败隔离清单，不回喂 pendingFixes）。

创建 `agent/chat/state.ts`：按 Interfaces 清单实现。`Annotation` 与 `MessagesAnnotation` 从 `@langchain/langgraph` import；领域类型从 `../state` import。每个通道配中文注释说明 reducer 选择的理由（sitemap 按 url 合并：分支只更新自己那页的 `hasPageEntity`；generatedRoutes/Specs 去重：重生成同路径文件应覆盖而非累积）。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx playwright test agent/chat/state.spec.ts --workers=1 --reporter=list`
Expected: PASS，5 passed。

- [ ] **Step 5: 类型检查与提交**

Run: `npx tsc --noEmit`（Expected: 退出码 0）

```bash
git add agent/chat/state.ts agent/chat/state.spec.ts agent/state.ts
git commit -m "feat(chat): 新增 ChatStateAnnotation 与并发 reducer，errors 通道落地"
```

---

### Task 3: 节点改造——目标页入参与 fanOut 隔离

给 `mine_page` / `scout` 节点加上「可被指定目标」的入参（spec §4.3 约束①），并在 fanOut 模式下禁掉浏览器回退（约束②）与 `pendingFixes` 写入（§4.4）。

**Files:**
- Modify: `agent/nodes/page-miner.node.ts:83-91`（目标选取）、`:94-125`（DOM 来源分支）、`:159-178`（返回值）
- Modify: `agent/nodes/scout-runner.node.ts:22-26`（候选选取）
- Test: `agent/nodes/page-miner.target.spec.ts`（新增）、`agent/nodes/scout-target.spec.ts`（新增）

**Interfaces:**
- Consumes: `AgentState` / `AgentError`、`resolveNodeModel`（`agent/llm/chat-model.ts`）、`MockChatModel`。
- Produces:
  - `export function pickScoutTargets(state: AgentState, target?: { url: string }): PageInfo[]`（`scout-runner.node.ts`）：`target` 给定时返回 `[sitemap 中 url 匹配且未生成实体的页]`（无匹配返回 `[]`）；未给定时保持现行为（未生成实体 → 按相关度排序 → 前 10）。
  - `pageMinerNode` / `scoutRunnerNode` 消费 `config.configurable.target`（`{ url: string; title?: string }`）：给定 `target` 时按 `state.sitemap.find(p => p.url === target.url)` 定位目标页（找不到则返回 `{}`，fanOut 时返回 `{ errors: [{ url: target.url, message: '目标页面不在 sitemap 中' }] }`）；未给定时保持现行为（自选首个相关未知页）。
  - `config.configurable.fanOut === true` 时 `pageMinerNode`：无 scout JSON → 不碰浏览器，返回 `{ errors: [{ url, message: '扇出分支缺少 scout JSON，已跳过（并发模式禁用浏览器回退）' }] }`；成功路径的返回值**不含** `pendingFixes` 键。`fanOut` 未置时现行为逐字保留（含浏览器回退与 newPage 续跑保障）。

- [ ] **Step 1: 写失败的测试**

创建 `agent/nodes/page-miner.target.spec.ts`：

```ts
import { test, expect } from '../../fixtures';
import type { AgentState, PageInfo } from '../state';
import { MockChatModel } from '../llm/mock-chat-model';
import { pageMinerNode } from './page-miner.node';

const PAGE = (url: string, title: string): PageInfo => ({ title, url, hasPageEntity: false });

function makeState(sitemap: PageInfo[]): AgentState {
    return {
        goal: 'g', env: { baseUrl: 'http://x', testServiceUrl: 'http://x', username: 'u', password: 'p', ignoreHttpsErrors: true },
        iteration: 0, maxIterations: 3, hopCount: 0, maxHops: 25,
        sitemap, availablePages: [], availableOps: [], generatedPages: [], generatedRoutes: [],
        generatedSpecs: [], testResults: [], currentPlan: null, pendingFixes: [], finalReport: '',
    } as AgentState;
}

/** 假 page：任何方法被调用都抛错，用来证明 fanOut 分支没碰浏览器。 */
const forbiddenPage = new Proxy({}, { get: () => () => { throw new Error('并发模式下禁止访问共享 page'); } });

test('mine_page 消费 target 入参：按指定 url 挖矿，不再自选首个未知页', async () => {
    const state = makeState([PAGE('http://x/a', '甲'), PAGE('http://x/b', '乙')]);
    const model = new MockChatModel([{ text: '```typescript\nexport class BPage {}\n```' }]);
    const patch = await pageMinerNode(state, {
        configurable: { page: forbiddenPage, llm: model, outputRoot: undefined, target: { url: 'http://x/b', title: '乙' } },
    } as never);
    // 命中 scout JSON 缺失 + fanOut 未开，会走浏览器回退——本用例只验证目标选取，故用 fanOut 拦截回退：
    expect(patch.errors?.[0]?.url).toBe('http://x/b'); // 证明选中的确实是 b
});

test('mine_page fanOut：无 scout JSON 时记 errors、不碰 page、不写 pendingFixes', async () => {
    const state = makeState([PAGE('http://x/a', '甲')]);
    const patch = await pageMinerNode(state, {
        configurable: { page: forbiddenPage, llm: new MockChatModel([{ text: '' }]), target: { url: 'http://x/a' }, fanOut: true },
    } as never);
    expect(patch.errors).toHaveLength(1);
    expect(patch.generatedPages).toBeUndefined();
    expect(patch.pendingFixes).toBeUndefined();
});
```

> 注：第一个用例用「errors 的 url 是 b」反证目标选取正确（fanOut 未开、无 JSON 时会先命中回退分支抛错；为让用例聚焦，可给第一个用例也加 `fanOut: true`，则断言不变——选中 b 的证明仍是 errors[0].url）。实现时以加 `fanOut: true` 后的版本为准。

创建 `agent/nodes/scout-target.spec.ts`：

```ts
import { test, expect } from '../../fixtures';
import type { AgentState, PageInfo } from '../state';
import { pickScoutTargets } from './scout-runner.node';

const PAGE = (url: string, hasPageEntity = false): PageInfo => ({ title: url, url, hasPageEntity });

function makeState(sitemap: PageInfo[]): AgentState {
    return { goal: 'g', sitemap } as never;
}

test('pickScoutTargets：target 给定时只侦察该页（已挖则空）', () => {
    const state = makeState([PAGE('http://x/a'), PAGE('http://x/b', true)]);
    expect(pickScoutTargets(state, { url: 'http://x/a' }).map((p) => p.url)).toEqual(['http://x/a']);
    expect(pickScoutTargets(state, { url: 'http://x/b' })).toEqual([]);
    expect(pickScoutTargets(state, { url: 'http://x/none' })).toEqual([]);
});

test('pickScoutTargets：未给定时保持现行为（未挖页按相关度取前 10）', () => {
    const many = Array.from({ length: 12 }, (_, i) => PAGE(`http://x/${i}`));
    expect(pickScoutTargets(makeState(many))).toHaveLength(10);
    expect(pickScoutTargets(makeState([PAGE('http://x/a', true)]))).toEqual([]);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/nodes/page-miner.target.spec.ts agent/nodes/scout-target.spec.ts --workers=1 --reporter=list`
Expected: FAIL——`pickScoutTargets` 不存在 / `target`、`fanOut` 入参未消费。

- [ ] **Step 3: 实现**

`scout-runner.node.ts`：抽出 `pickScoutTargets`（现 `:22-26` 的过滤+排序+slice 原样搬入，`target` 分支按 Interfaces 实现）；`scoutRunnerNode` 改为 `const candidates = pickScoutTargets(state, config?.configurable?.target as { url: string } | undefined)`，其余逻辑不动。

`page-miner.node.ts`：
- 目标选取段（`:83-85`）改为：先读 `const targetParam = config?.configurable?.target as { url: string; title?: string } | undefined` 与 `const fanOut = config?.configurable?.fanOut === true`；`target = targetParam ? state.sitemap.find(p => p.url === targetParam.url) : <现行为>`；`if (!target)` 分支按 Interfaces 返回（fanOut 记 errors）。
- DOM 来源段（`:94-125`）：`scoutJsonPath` 缺失且 `fanOut` 时提前返回 `{ errors: [{ url: target.url, message: '扇出分支缺少 scout JSON，已跳过（并发模式禁用浏览器回退）' }] }`；其余分支保持。
- 返回值（`:159-178`）：`fanOut` 时只返回 `{ sitemap: updatedSitemap, generatedPages: [...], availablePages: [...] }`（不含 `pendingFixes`）；非 fanOut 保持逐字不动。

- [ ] **Step 4: 跑测试确认通过 + 节点既有 spec 回归**

Run: `npx playwright test agent/nodes/page-miner.target.spec.ts agent/nodes/scout-target.spec.ts --workers=1 --reporter=list`
Expected: PASS。

Run: `npx playwright test agent/chat/capability-tools.spec.ts --workers=1 --reporter=list`
Expected: PASS（透传改造前工具层未动，确认节点签名兼容）。

- [ ] **Step 5: 类型检查与提交**

Run: `npx tsc --noEmit`（Expected: 退出码 0）

```bash
git add agent/nodes/page-miner.node.ts agent/nodes/page-miner.target.spec.ts agent/nodes/scout-runner.node.ts agent/nodes/scout-target.spec.ts
git commit -m "feat(nodes): mine/scout 支持指定目标页，fanOut 模式禁用浏览器回退"
```

---

### Task 4: 能力工具参数透传与集合导出

工具的 schema 里 `mine_page` 已有 `{url, title}`、`scout` 补 `{url}`，但节点此前不消费（Task 3 已让节点能消费）；本任务把工具入参透传进节点 config，并导出确认门白名单集合供 Task 6 分组使用。

**Files:**
- Modify: `agent/chat/capability-tools.ts:154-164`（`make` 的 tool 函数）、`:188`（scout schema）
- Test: `agent/chat/capability-tools.spec.ts`（追加用例）

**Interfaces:**
- Consumes: Task 3 的 `config.configurable.target` / `fanOut` 约定。
- Produces:
  - `export const READONLY_OPS` / `export const SCAFFOLD_TOOLS`（原私有 const 加 `export`，其余不变）。
  - `buildCapabilityTools` 返回的工具中：`mine_page` 被调用时把 `args.url` / `args.title` 写入节点 config 的 `configurable.target`（两者都给才写）；`scout` 被调用时把 `args.url` 写入 `configurable.target`。`configFor` 在工具执行时构造，改造点在 `make` 的 tool 函数体内、调 `nodes[name]` 之前按 `name` 分支补 `target`。

- [ ] **Step 1: 写失败的测试**

在 `agent/chat/capability-tools.spec.ts` 末尾追加：

```ts
test('mine_page 工具把 url/title 入参透传给节点 config.target', async () => {
    let seen: unknown;
    const tools = buildCapabilityTools(
        { state: {} as AgentState, page: { current: {} as never }, model: new MockChatModel('') },
        {
            mine_page: async (_state, config) => {
                seen = config?.configurable?.target;
                return {};
            },
        }
    );
    const mine = tools.find((t) => t.name === 'mine_page')!;
    await mine.invoke({ url: 'http://x/a', title: '甲' });
    expect(seen).toEqual({ url: 'http://x/a', title: '甲' });
});

test('scout 工具带 {url} 入参并透传给节点 config.target', async () => {
    let seen: unknown;
    const tools = buildCapabilityTools(
        { state: {} as AgentState, page: { current: {} as never }, model: new MockChatModel('') },
        {
            scout: async (_state, config) => {
                seen = config?.configurable?.target;
                return {};
            },
        }
    );
    const scout = tools.find((t) => t.name === 'scout')!;
    await scout.invoke({ url: 'http://x/a' });
    expect(seen).toEqual({ url: 'http://x/a' });
});
```

（文件顶部按需补 import；若原文件已有 `MockChatModel` / `buildCapabilityTools` import 则复用。）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/capability-tools.spec.ts --workers=1 --reporter=list`
Expected: FAIL——两条新用例中 `seen` 为 `undefined`。

- [ ] **Step 3: 实现**

`capability-tools.ts`：
- `make` 的 tool 函数改为接收 `args`：调 `nodes[name]` 前 `const config = configFor(name);`，若 `name === 'mine_page'` 且 `args.url` 为字符串，则 `(config.configurable as Record<string, unknown>).target = { url: args.url, ...(typeof args.title === 'string' ? { title: args.title } : {}) }`；若 `name === 'scout'` 且 `args.url` 为字符串，同样写 `target`。
- `scout` 的 `make` 调用补 schema：`z.object({ url: z.string().optional().describe('只侦察指定页面 URL（可选，缺省按相关度批量侦察）') })`。
- `READONLY_OPS` / `SCAFFOLD_TOOLS` 加 `export`（中文注释不变）。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx playwright test agent/chat/capability-tools.spec.ts --workers=1 --reporter=list`
Expected: PASS（含两条新用例）。

- [ ] **Step 5: 类型检查与提交**

Run: `npx tsc --noEmit`（Expected: 退出码 0）

```bash
git add agent/chat/capability-tools.ts agent/chat/capability-tools.spec.ts
git commit -m "feat(chat): mine_page/scout 工具透传目标页入参，导出确认门白名单集合"
```

---

### Task 5: exploreAgent——Send 扇出、失败隔离与 finalize

核心收益任务：确定性流水线 + 真并发（spec §3.2、§4）。节点包装器负责两件事：给节点构造 `configFor`（page/llm/outputRoot/logger/target/fanOut），以及把 patch 回写 `sharedState`（同 turn 内 plan/run 阶段经闭包可见——Review Focus #3）。

**Files:**
- Create: `agent/chat/agents/explore.agent.ts`
- Test: `agent/chat/agents/explore.spec.ts`（新增）

**Interfaces:**
- Consumes: Task 2 的 `ChatStateAnnotation` / `ChatState` / `DOMAIN_STATE_KEYS`；Task 3 的节点 `target` / `fanOut` 约定；`resolveCapabilityModel`、`DEFAULT_NODES`（`capability-tools.ts` 的节点映射目前私有——本任务在 `explore.agent.ts` 内自建映射 `EXPLORE_NODES: Record<ExploreNodeName, NodeFn>`，从 `../nodes/*` 直接 import 节点函数，与 `capability-tools.ts` 的 `DEFAULT_NODES` 同构）；`Send`、`StateGraph`、`START`、`END`（`@langchain/langgraph`）。
- Produces:
  - `export type ExploreNodeName = 'explore_sitemap' | 'scout' | 'mine_page'`
  - `export interface ExploreAgentDeps { stateSchema: typeof ChatStateAnnotation; sharedState: AgentState; page: PageHolder; model: BaseChatModel; outputRoot?: string; logger?: AgentLogger; nodeOverrides?: Partial<Record<ExploreNodeName, NodeFn | StructuredToolInterface>> }`
  - `export function buildExploreAgent(deps: ExploreAgentDeps): CompiledStateGraph`——图名 `exploreAgent`（`.compile({ name: 'exploreAgent' })`；若 0.2.74 的 `compile` 不接受 `name` 参数，改由 `StateGraph` 构造选项命名，以类型提示为准）。拓扑：`START → explore_sitemap →（条件边 Send 扇出）→ scout → mine → finalize → END`；`scout` 用 `Command({ update, goto: new Send('mine', { url, title }) })` 把目标页传给 mine（spec 偏差 2 的落法；若 `Command.goto` 不支持 `Send`，退化为单一复合分支节点 `scout_mine`，顺序执行两节点）。
  - 条件边路由：`(state) => state.sitemap.filter(p => !p.hasPageEntity && relevanceScore(state.goal, p) > 0).map(p => new Send('scout', { url: p.url, title: p.title }))`；空列表时返回 `[]`（无未挖页直接收束，finalize 不跑）。
  - 包装器（每个分支节点共用）：`async (state: ChatState) => { try { const fn = resolveNode(name); const config = buildConfig(name, state); const patch = await fn(state as unknown as AgentState, config); Object.assign(deps.sharedState, patch); return patch as Partial<ChatState>; } catch (error) { const item = { url: extractUrl(state, error), message: String(error instanceof Error ? error.message : error) }; return { errors: [item] } as Partial<ChatState>; } }`——`extractUrl` 优先取 `state.url`（Send 载荷叠加），取不到时取「当前首个未知页」的 url（scout 抛错场景）。`buildConfig`：`configurable: { page: deps.page.current, llm: resolveCapabilityModel(name, deps), outputRoot, logger, target: state.url ? { url: state.url, title: state.title } : undefined, fanOut: true }`。
  - `nodeOverrides` 的 `StructuredToolInterface` 形态：包装为「调工具、返回 `{}`」的节点（确定性流水线不回喂工具结果，写日志即可）。
  - `finalize` 节点：若 `state.generatedPages.length > 0` 且 `!deps.sharedState.pendingFixes.some(f => f.type === 'newPage')`，返回 `{ pendingFixes: [{ filePath: deps.sharedState.generatedRoutes.at(-1)?.filePath ?? '', type: 'step', description: \`本轮新增 ${state.generatedPages.length} 个页面，请重新生成 route 以引用新 page\`, suggestedPatch: '重新生成 route/spec，引用新建的 page entity' }] }`；否则返回 `{}`。同样回写 `sharedState`。

- [ ] **Step 1: 写失败的测试**

创建 `agent/chat/agents/explore.spec.ts`：

```ts
import { test, expect } from '../../../fixtures';
import type { AgentState, PageInfo } from '../../state';
import { MockChatModel } from '../../llm/mock-chat-model';
import { ChatStateAnnotation } from '../state';
import { buildExploreAgent } from './explore.agent';
import type { NodeFn } from '../capability-tools';

const silentLogger = { log() {}, warn() {}, error() {} } as never;
const PAGES: PageInfo[] = [
    { title: '甲', url: 'http://x/a', hasPageEntity: false },
    { title: '乙', url: 'http://x/b', hasPageEntity: false },
    { title: '丙', url: 'http://x/c', hasPageEntity: false },
];

function setup(nodeOverrides: Record<string, NodeFn>) {
    const sharedState = { goal: 'g', sitemap: PAGES, generatedPages: [], pendingFixes: [] } as never as AgentState;
    const graph = buildExploreAgent({
        stateSchema: ChatStateAnnotation,
        sharedState,
        page: { current: {} as never },
        model: new MockChatModel(''),
        logger: silentLogger,
        nodeOverrides,
    });
    return { sharedState, graph };
}

const exploreOk: NodeFn = async () => ({ sitemap: PAGES });
const mineFor = (url: string): NodeFn => async () => ({
    sitemap: PAGES.map((p) => (p.url === url ? { ...p, hasPageEntity: true } : p)),
    generatedPages: [{ filePath: `${url}.page.ts`, content: 'x' }],
    availablePages: [{ name: url, className: 'X', filePath: `${url}.page.ts` }],
});

test('扇出拓扑：3 个未挖页 → 3 条分支，各自钉住自己的 url（互不串）', async () => {
    const seen: string[] = [];
    const scout: NodeFn = async (_s, config) => {
        const url = (config!.configurable!.target as { url: string }).url;
        seen.push(url);
        return { scoutData: { [url]: '/tmp/x.dom.json' } };
    };
    const seenMine: string[] = [];
    const mine: NodeFn = async (_s, config) => {
        const url = (config!.configurable!.target as { url: string }).url;
        seenMine.push(url);
        return mineFor(url)(_s, config);
    };
    const { graph } = setup({ explore_sitemap: exploreOk, scout, mine_page: mine });
    const out = (await graph.invoke({ goal: 'g', sitemap: PAGES })) as { generatedPages: unknown[]; sitemap: PageInfo[] };
    expect(seen.sort()).toEqual(['http://x/a', 'http://x/b', 'http://x/c']);
    expect(seenMine.sort()).toEqual(['http://x/a', 'http://x/b', 'http://x/c']);
    expect(out.generatedPages).toHaveLength(3); // reducer 合并不丢：头覆盖型 reducer 这里会 = 1
    expect(out.sitemap.every((p) => p.hasPageEntity)).toBe(true);
});

test('失败隔离：一条分支抛错，其余分支跑完，errors 恰 1 条，pendingFixes 未被污染', async () => {
    const boom: NodeFn = async (_s, config) => {
        throw new Error(`scout 失败 ${(config?.configurable?.target as { url: string }).url}`);
    };
    const goodUrls: string[] = [];
    const scout: NodeFn = async (_s, config) => {
        const url = (config!.configurable!.target as { url: string }).url;
        if (url === 'http://x/b') throw new Error('故意失败');
        goodUrls.push(url);
        return { scoutData: { [url]: '/tmp/x.dom.json' } };
    };
    const { graph } = setup({ explore_sitemap: exploreOk, scout, mine_page: mineFor('unused') });
    const out = (await graph.invoke({ goal: 'g', sitemap: PAGES })) as {
        errors: { url: string; message: string }[];
        generatedPages: unknown[];
        pendingFixes: unknown[];
    };
    expect(goodUrls.sort()).toEqual(['http://x/a', 'http://x/c']);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0].url).toBe('http://x/b');
    expect(out.generatedPages).toHaveLength(2);
    expect(out.pendingFixes).toHaveLength(1); // 只剩 finalize 那一条 step，不含任何分支污染
    expect((out.pendingFixes[0] as { type: string }).type).toBe('step');
});

test('finalize：本轮有新增页面 → 恰写一条 step 型 pendingFix；无新增 → 不写', async () => {
    const none: NodeFn = async () => ({});
    const { graph: gNone } = setup({ explore_sitemap: async () => ({ sitemap: [] }), scout: none, mine_page: none });
    const outNone = (await gNone.invoke({ goal: 'g', sitemap: [] })) as { pendingFixes: unknown[] };
    expect(outNone.pendingFixes).toHaveLength(0);
});

test('Review Focus #3：扇出后 sharedState 同步到新值（同 turn 的 plan 阶段可见）', async () => {
    const mine: NodeFn = async (_s, config) =>
        mineFor((config!.configurable!.target as { url: string }).url)(_s, config);
    const { sharedState, graph } = setup({ explore_sitemap: exploreOk, scout: async () => ({}), mine_page: mine });
    await graph.invoke({ goal: 'g', sitemap: PAGES });
    expect(sharedState.generatedPages).toHaveLength(3);
    expect(sharedState.sitemap.every((p) => p.hasPageEntity)).toBe(true);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/agents/explore.spec.ts --workers=1 --reporter=list`
Expected: FAIL——`Cannot find module './explore.agent'`。

- [ ] **Step 3: 实现 explore.agent.ts**

按 Interfaces 实现。要点：
- `EXPLORE_NODES` 映射从 `../nodes/sitemap-explorer.node`、`scout-runner.node`、`page-miner.node` import。
- 节点包装器统一处理 try/catch → `errors`；`Object.assign(deps.sharedState, patch)` 在返回前（成功路径）。
- `explore_sitemap` 节点**不加 `fanOut`**（串行入口，保留浏览器路径），分支 scout/mine 才置 `fanOut: true`、传 `target`。
- `scout` 分支节点返回 `Command({ update: patch, goto: new Send('mine', { url, title }) })`（spec 偏差 2；若不支持则改单节点复合）。
- 扇出路由带 `relevanceScore(state.goal, p) > 0` 过滤。
- `finalize` 后 `addEdge('finalize', END)`；空扇出时图自然收束。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx playwright test agent/chat/agents/explore.spec.ts --workers=1 --reporter=list`
Expected: PASS，4 passed。

- [ ] **Step 5: 类型检查与提交**

Run: `npx tsc --noEmit`（Expected: 退出码 0）

```bash
git add agent/chat/agents/explore.agent.ts agent/chat/agents/explore.spec.ts
git commit -m "feat(chat): exploreAgent 扇出并行挖矿，分支失败隔离 + finalize 收尾"
```

---

### Task 6: planAgent / runAgent / supervisor 组装与提示词

把三个子 Agent 与主管装起来：`partitionTools` 按名分组（fail-fast），`buildAgentGraph` 组装并编译，graph.ts 保留 `buildChatGraph` 名字 re-export。

**Files:**
- Create: `agent/chat/agents/plan.agent.ts`、`agent/chat/agents/run.agent.ts`、`agent/chat/agents/supervisor.ts`
- Modify: `agent/chat/graph.ts`（改为 re-export）、`agent/chat/system.prompt.ts`
- Test: `agent/chat/agents/supervisor.spec.ts`（Task 1 已建，追加用例）

**Interfaces:**
- Consumes: Task 5 的 `buildExploreAgent`；Task 2 的 `ChatStateAnnotation`；Task 4 导出的 `READONLY_OPS` / `SCAFFOLD_TOOLS`；`capability-tools.ts` 的 `isDestructiveTool`；Task 1 冒烟验证过的 `createSupervisor` / `createReactAgent`。
- Produces:
  - `export const PLAN_CAPABILITY_NAMES = new Set(['plan_tests', 'generate_code'])`、`export const RUN_CAPABILITY_NAMES = new Set(['run_tests', 'repair_failures'])`、`export const EXPLORE_CAPABILITY_NAMES = new Set(['explore_sitemap', 'scout', 'mine_page'])`（`supervisor.ts`）。
  - `export function partitionTools(tools: StructuredToolInterface[]): { exploreOverrides: Map<ExploreNodeName, StructuredToolInterface>; plan: StructuredToolInterface[]; run: StructuredToolInterface[] }`——explore 能力名入 `exploreOverrides`；PLAN 能力名与 `READONLY_OPS` 入 plan；RUN 能力名、`SCAFFOLD_TOOLS`、其余 `isDestructiveTool(name) === true` 的入 run；其余（未分类）**throw new Error(`partitionTools：工具「${name}」无法分类，请登记到确认门白名单或能力清单`)**（Review Focus #5）。
  - `export function buildAgentGraph(deps: BuildAgentGraphDeps): CompiledStateGraph`，`BuildAgentGraphDeps = { model: BaseChatModel; tools: StructuredToolInterface[]; stateSchema?: typeof ChatStateAnnotation; sharedState: AgentState; page: PageHolder; outputRoot?: string; logger?: AgentLogger; checkpointer?: BaseCheckpointSaver; nodeOverrides?: ExploreAgentDeps['nodeOverrides'] }`——内部 `partitionTools(deps.tools)`，建三个子 Agent，`createSupervisor({ agents, llm: deps.model, stateSchema, prompt: SUPERVISOR_SYSTEM_PROMPT, supervisorName: 'supervisor' })`，`.compile({ checkpointer: deps.checkpointer ?? new MemorySaver() })`。
  - `buildPlanAgent(deps: { model; tools; stateSchema }): CompiledStateGraph`——`createReactAgent({ llm, tools, prompt: PLAN_SYSTEM_PROMPT, stateSchema, name: 'planAgent' })`；`buildRunAgent` 同构（`RUN_SYSTEM_PROMPT`、`runAgent`）。
  - `graph.ts`：`export { buildAgentGraph as buildChatGraph }` + 重新导出 `BuildAgentGraphDeps` 类型；删除旧 `createReactAgent` 实现。
  - `system.prompt.ts`：三个新提示词（中文，内容要点见 Step 3）。

- [ ] **Step 1: 写失败的测试**

在 `agent/chat/agents/supervisor.spec.ts` 追加：

```ts
import { z } from 'zod';
import { tool } from '@langchain/core/tools';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { MemorySaver } from '@langchain/langgraph';
import type { AgentState } from '../../state';
import { ChatStateAnnotation } from '../state';
import { partitionTools, buildAgentGraph } from './supervisor';

const mkTool = (name: string): StructuredToolInterface =>
    tool(async () => 'ok', { name, description: `工具 ${name}`, schema: z.object({}) });

test('partitionTools：能力/只读/破坏性/scaffold 各归其组', () => {
    const groups = partitionTools([
        mkTool('explore_sitemap'), mkTool('mine_page'), mkTool('scout'),
        mkTool('plan_tests'), mkTool('generate_code'),
        mkTool('run_tests'), mkTool('repair_failures'),
        mkTool('appCardExists'), mkTool('discoverAppInterfaces'),
        mkTool('addApp'), mkTool('deleteAllDrawerRulesExceptBuiltin'),
        mkTool('restart_browser'),
    ]);
    expect([...groups.exploreOverrides.keys()].sort()).toEqual(['explore_sitemap', 'mine_page', 'scout']);
    expect(groups.plan.map((t) => t.name).sort()).toEqual(['appCardExists', 'discoverAppInterfaces', 'generate_code', 'plan_tests']);
    expect(groups.run.map((t) => t.name).sort()).toEqual(['addApp', 'deleteAllDrawerRulesExceptBuiltin', 'repair_failures', 'restart_browser', 'run_tests']);
});

test('partitionTools：未分类工具 fail-fast，不静默入组', () => {
    expect(() => partitionTools([mkTool('echo')])).toThrow(/无法分类/);
});

test('buildAgentGraph：编译产物可 invoke，supervisor 经 handoff 驱动子 Agent 工具', async () => {
    const calls: string[] = [];
    const exploreTool = tool(async () => { calls.push('explore_sitemap'); return '发现 1 个页面'; },
        { name: 'explore_sitemap', description: '探索', schema: z.object({}) });
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_exploreAgent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'explore_sitemap', args: {} }] },
        { text: '探索完成' },
    ]);
    const graph = buildAgentGraph({
        model,
        tools: [exploreTool],
        stateSchema: ChatStateAnnotation,
        sharedState: { goal: 'g' } as never as AgentState,
        page: { current: {} as never },
        checkpointer: new MemorySaver(),
    });
    const out = (await graph.invoke({ messages: [new HumanMessage('开始')], goal: 'g' })) as { messages: BaseMessage[] };
    expect(calls).toEqual(['explore_sitemap']);
    expect(String(out.messages[out.messages.length - 1].content)).toContain('探索完成');
});

test('Review Focus #1：子 Agent 收到未挂载工具 → 报错回喂，回合不崩', async () => {
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_planAgent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'run_tests', args: {} }] }, // planAgent 没挂 run_tests
        { text: '我没有这个工具，如实说明' },
    ]);
    const graph = buildAgentGraph({
        model,
        tools: [mkTool('plan_tests'), mkTool('generate_code')],
        stateSchema: ChatStateAnnotation,
        sharedState: { goal: 'g' } as never as AgentState,
        page: { current: {} as never },
        checkpointer: new MemorySaver(),
    });
    const out = (await graph.invoke({ messages: [new HumanMessage('跑测')], goal: 'g' })) as { messages: BaseMessage[] };
    const toolMsg = out.messages.find((m) => m.getType() === 'tool');
    expect(toolMsg).toBeDefined(); // 报错被回喂为 ToolMessage
    expect(String(out.messages[out.messages.length - 1].content)).toContain('如实说明');
});
```

（顶部按需补 import。）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/agents/supervisor.spec.ts --workers=1 --reporter=list`
Expected: FAIL——`Cannot find module './supervisor'`。

- [ ] **Step 3: 实现**

`plan.agent.ts` / `run.agent.ts`：按 Interfaces 各约 20 行。

`supervisor.ts`：`partitionTools` 按 Interfaces 实现；`buildAgentGraph` 组装——`exploreOverrides` 传给 `buildExploreAgent` 的 `nodeOverrides`；plan/run 组的工具直接进对应 `createReactAgent`；`restart_browser` 经 `SCAFFOLD_TOOLS` 归 run（在 runAgent 里与破坏性 ops 同挂，确认门已在 runner 层包裹，不受影响）。

`system.prompt.ts`：
- `SUPERVISOR_SYSTEM_PROMPT`：身份=测试自动化主管；**不亲自调用业务工具**，只做派发；阶段顺序 explore（探索站点）→ plan（规划与编码）→ run（执行与修复）；按用户意图与当前进度决定派发给谁；三个子 Agent 一句话职责说明；破坏性操作的用户确认由系统接管；用中文交流；无法确定时说明现象与选项。
- `PLAN_SYSTEM_PROMPT`：身份=规划与编码专员；可用工具 plan_tests / generate_code / 只读查询 ops（appCardExists、discoverAppInterfaces）；信息不足先用只读工具查；产物只落工作区不自动提交。
- `RUN_SYSTEM_PROMPT`：身份=执行与修复专员；可用工具 run_tests / repair_failures / 业务 ops / restart_browser；写操作前系统会请求用户确认，被拒后不要重试；页面切换一律菜单/Tab 点击，禁止 page.goto；失败如实报告。
- 删除 `CHAT_SYSTEM_PROMPT`（全文已无引用，Task 7 改 runner 后确认）。

`graph.ts`：按 Interfaces 改为 re-export。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx playwright test agent/chat/agents/supervisor.spec.ts --workers=1 --reporter=list`
Expected: PASS（含 Task 1 冒烟共 6 passed）。

- [ ] **Step 5: 类型检查与提交**

Run: `npx tsc --noEmit`（Expected: 退出码 0；`graph.ts` 改后 `runner.ts` 仍未改，编译应通过——`BuildAgentGraphOptions` 与旧 `BuildChatGraphOptions` 不同名不同形参，旧调用处 `runner.ts:168-172` 传 `{ model, tools, checkpointer }` 缺少新增的必填 `sharedState`/`page` 会报错——**故本 Task 的 `BuildAgentGraphDeps` 中 `sharedState` / `page` 设为可选**，Task 7 才接线；或本 Task 内同步改 `runner.ts` 调用处补传 `sharedState: this.state, page: options.page`。采用后者：本 Task 一并修改 `runner.ts:168-172` 的 `buildChatGraph` 调用处补传两参，但不做播种/同步等其余改动。）

```bash
git add agent/chat/agents/plan.agent.ts agent/chat/agents/run.agent.ts agent/chat/agents/supervisor.ts agent/chat/agents/supervisor.spec.ts agent/chat/graph.ts agent/chat/system.prompt.ts agent/chat/runner.ts
git commit -m "feat(chat): supervisor 三子 Agent 组装与工具分组，提示词按阶段拆分"
```

---

### Task 7: runner 接线与既有 spec 迁移

runner 每轮把领域状态播种进图通道、回合结束同步回来；既有 MockChatModel 脚本按分组前插 `transfer_to_*`；嵌套 interrupt 往返与递归不变量钉死。

**Files:**
- Modify: `agent/chat/runner.ts:218-230`（`turn` 播种）、`:232-269`（`runGraph` 同步与递归分支）
- Modify: `agent/chat/runner.spec.ts`、`agent/chat/interrupt.spec.ts`、`agent/chat/graph.spec.ts`
- Test: 上述 spec（重写/追加）

**Interfaces:**
- Consumes: Task 6 的 `buildChatGraph`（新签名）。
- Produces:
  - `turn` 的 invoke 载荷改为 `{ messages: [new HumanMessage(input)], ...pickDomain(this.state) }`，`pickDomain` 从 `this.state` 按 `DOMAIN_STATE_KEYS` 抽取（去掉 `undefined` 值）。
  - `runGraph` 的中断循环结束后（`if (!request) return` 之前与每次 invoke 正常返回后统一在循环外做）：`const snapshot = await this.graph.getState(config); Object.assign(this.state, pickDomain(snapshot.values ?? {}))`。
  - 递归错误分支：保留现行为；**若** Step 3 的递归不变量测试失败，则在 `updateState` 前调用 `await this.sealDanglingToolCalls()`（复用现有方法）。

- [ ] **Step 1: 迁移 graph.spec.ts（重写）**

`graph.spec.ts` 原用例驱动旧 `buildChatGraph`（单 echo 工具）已不再适用（未分类工具 fail-fast）。重写为：

```ts
test('buildChatGraph（=buildAgentGraph）编译 supervisor：含 handoff 工具与子 Agent 名', () => {
    const graph = buildChatGraph({
        model: new MockChatModel(''),
        tools: [],
        stateSchema: ChatStateAnnotation,
        sharedState: { goal: 'g' } as never as AgentState,
        page: { current: {} as never },
    });
    const toolNames = (graph as unknown as { tools?: { name: string }[] }).tools?.map((t) => t.name) ?? [];
    // createSupervisor 会把 handoff 工具挂到 supervisor；子 Agent 名可从图结构断言
    expect(graph).toBeDefined();
});
```

（以实际编译产物的可断言面为准：至少断言编译不抛错、且 `transfer_to_planAgent` / `transfer_to_runAgent` 出现在 supervisor 工具列表或图的节点集合中。）

- [ ] **Step 2: 迁移 runner.spec.ts / interrupt.spec.ts 的 MockChatModel 脚本**

规则：**每条脚本首条模型回复改为 `transfer_to_<组>Agent` 的 toolCall**，组 = 该脚本后续工具名经 `partitionTools` 的归属（`explore_sitemap`→`exploreAgent`；`deleteAllDrawerRulesExceptBuiltin` / `restart_browser`→`runAgent`）。`MockChatModel` 是全局共享脚本队列，supervisor 与子 Agent 消费同一份，插入位置即队列最前。涉及用例（按现文件行号）：runner.spec ①（:37 前插 transfer_to_exploreAgent）、②（:68 前插 transfer_to_runAgent）、②b、③（:98 前插 transfer_to_runAgent）、④（:126 前插 transfer_to_exploreAgent）、⑤（:154 的动态脚本改为每轮交替产出 `transfer_to_exploreAgent` 与 `explore_sitemap` toolCall）、restart_browser 三条（:253 / :288 / :332 前插 transfer_to_runAgent）、⑧（:380 前插 transfer_to_runAgent）。interrupt.spec（:31 前插 transfer_to_runAgent）。**不改任何断言**——它们验证的行为（工具执行、确认门、打断、封印）应保持不变；若有断言因嵌套结构自然失效（如消息条数），只放宽该处计数，语义断言不动。

- [ ] **Step 3: 追加嵌套 interrupt 往返与递归不变量测试**

在 `agent/chat/interrupt.spec.ts` 末尾追加（嵌套往返即 spec §7 B 的固化）：

```ts
test('嵌套：破坏性 ops 在 runAgent 子图内 interrupt → 顶层 getState 检出 → resume accept=true 执行副作用', async () => {
    // 装配 buildChatGraph，tools 注入破坏性 stub（同现有用例的工具），
    // 脚本：[transfer_to_runAgent, toolCall(破坏性工具), text]；
    // 首轮 invoke → getState 检出中断载荷 → Command({resume:{accept:true}}) → 副作用发生。
});

test('嵌套：resume accept=false → 副作用不发生', async () => {
    // 同上，resume 值 accept:false，断言副作用未发生。
});
```

在 `agent/chat/runner.spec.ts` 末尾追加（spec §6.1 残留项）：

```ts
test('递归不变量：触限后消息流无悬空 tool_calls（每个 loop 各自持此不变量）', async () => {
    // maxHopsPerTurn 取小值（如 3），模型每轮交替 transfer_to_exploreAgent / explore_sitemap；
    // turn 结束后遍历 runner.messages：每个 AIMessage 的 tool_calls 都有同 id 的 ToolMessage。
});
```

若该用例失败：在 `runGraph` 的 `GraphRecursionError` 分支、`updateState` 之前加 `await this.sealDanglingToolCalls();` 再重跑。

- [ ] **Step 4: 实现 runner.ts 改动并跑全部迁移后 spec**

Run: `npx playwright test agent/chat/runner.spec.ts agent/chat/interrupt.spec.ts agent/chat/graph.spec.ts --workers=1 --reporter=list`
Expected: PASS 全绿（含新追加用例）。

- [ ] **Step 5: 类型检查与提交**

Run: `npx tsc --noEmit`（Expected: 退出码 0）

```bash
git add agent/chat/runner.ts agent/chat/runner.spec.ts agent/chat/interrupt.spec.ts agent/chat/graph.spec.ts
git commit -m "feat(chat): runner 播种/同步领域通道，spec 迁移 supervisor 三 Agent 形态"
```

---

### Task 8: 全量回归

**Files:**
- 无新增/修改；只跑验证。

- [ ] **Step 1: 类型检查**

Run: `npx tsc --noEmit`
Expected: 退出码 0。

- [ ] **Step 2: 精确回归全部相关 spec**

Run: `npx playwright test agent/chat/state.spec.ts agent/chat/agents/supervisor.spec.ts agent/chat/agents/explore.spec.ts agent/chat/capability-tools.spec.ts agent/chat/ops-tools.spec.ts agent/chat/interrupt.spec.ts agent/chat/runner.spec.ts agent/chat/graph.spec.ts agent/chat/main.spec.ts agent/chat/repl.spec.ts agent/chat/tool-guard.spec.ts agent/chat/browser-session.spec.ts --workers=1 --reporter=list`

Expected: PASS 全绿。**不要**整跑 `npx playwright test agent`。

- [ ] **Step 3: 人工核对确认门未被放宽**

Run: `git diff 73cc482 -- agent/chat/tool-guard.ts agent/chat/ops-tools.ts`
Expected: 无 diff（确认门实现零改动）；`git diff 73cc482 --stat` 确认 `maf/` 无改动。

- [ ] **Step 4: 残留改动提交（若有）**

```bash
git status --short
# 无改动则跳过；有必要修补则单独提交：
git add -A agent/chat agent/state.ts agent/nodes
git commit -m "test(chat): 多 Agent 重构回归补齐"
```

---

## 完成后

- 各 Task 提交即为回滚单元（spec §9）；`git revert` 任一或全部可回到 `73cc482` 的扁平结构。`agent/nodes/` 的改动全部为新增可选入参（`target` / `fanOut`），不改变原调用路径行为，可独立回滚。
- 验收后建议跑一次真端到端（真模型 + 真站点多页面挖掘），属于 spec §7 D 明确划出的范围外验证，单开任务进行。
