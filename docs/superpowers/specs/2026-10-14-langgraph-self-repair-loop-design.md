# LangGraph 自主编排自修复闭环 设计规格

> 状态：待审阅
> 日期：2026-10-14
> 作者：Claude Code + User
> 关联：[2026-07-15-langgraph-agent-design.md](2026-07-15-langgraph-agent-design.md)（原始设计，本次补齐其 Phase 5）

## 1. 背景与目标

### 1.1 背景（现状实证）

原始设计（`2026-07-15`）把终态定为「只给 `login.env`，Agent 自动探索→生成→跑测→失败自修复，全程无需人工干预」。但当前 `agent/graph.ts` 只实现了 6 个节点（Supervisor / SitemapExplorer / ScoutRunner / PageMiner / TestPlanner / RouteCoder），**没有 TestRunner、没有 Debugger**，`RouteCoder` 产出后直接 `END`。`state.ts` 里的 `testResults` / `pendingFixes` / `finalReport` 三个字段定义了却无人写入。即：**自修复闭环在代码层面完全缺失**。

此外发现现有路由存在一个结构性缺陷，解释了闭环为何无法简单接上：

> `supervisorNode` 每次执行都 `iteration + 1`，`supervisorRouter` 以 `iteration > maxIterations` 判 END。`iteration` 实际数的是**「Supervisor 跳数」**，而探索阶段本身就要跳 4~N 次。`maxIterations = 3` 会在还没到 RouteCoder 时就把图掐死——**计数器语义与终止条件都被探索阶段占用了**。

### 1.2 目标

让 `agent/graph.ts` 真正满足原始设计的自修复闭环：**生成 → 跑测 → 失败 → 诊断 → 带上下文重生成 → 再跑测 …… 直至通过或达最大轮次**，并用可重复的测试证明闭环成立。本次范围 = 「闭环成立 + 顺带加固」，**不包含**真实目标端到端跑通（留作后续专项）。

### 1.3 达成标准（验收口径）

1. 图中新增 `TestRunner`、`Debugger` 两个节点，控制流形成回边闭环。
2. `iteration`（自修复轮次）与 `hopCount`（拓扑跳数）语义分离；探索阶段不再消耗自修复轮次。
3. **用 MockLLMProvider + 注入式 runner 的图集成测试证明**：首次跑测失败 → Debugger 产出待修项 → RouteCoder 带上下文重生成 → 第二次跑测通过 → END；以及「连续失败至上限 → END 且产出失败报告」两条路径。
4. `npx tsc --noEmit` 通过；新增/修改节点的单测覆盖关键分支。
5. 不整跑 `npx playwright test agent`（含真实扫描/项目生成副作用），只精确指定 spec。

### 1.4 范围裁定（2026-10-14）

**先完善 Agent（闭环结构），准确性后续再考量。** 即：本次以「闭环成立、可终止、可测」为硬目标；以下准确性/保真度问题一律「尽力而为、不阻塞闭环、后续专项迭代」：

- playwright list reporter 文本解析的字段保真度（解析不出时用兜底 `failures`，不追求完整还原每一层 `test.step`）。
- Debugger 的 fix 分类精度（分类只决定「是否回 PageMiner」；其余一律整文件重生成，降低对分类的依赖）。
- `preflight` 的检查完备度（只做「语法 + 相对导入可解析」两类 cheap 检查，不做完整类型检查）。

## 2. 非目标（本次明确不做）

- **不做**真实 demo 页面端到端跑通（依赖生成码可编译、可独立登录等前置，另立专项）。
- **不做** Scout 脚本修复（`docs/superpowers/notes/2026-07-17-scout-known-issues.md` 已判定生产不可用）。
- **不做**自动 `git commit`；**不做**自动 `git stash` 快照回滚——当前分支存在未提交改动（token-gw 等），`git stash -u` 会误伤人工在改的文件。`agent/utils/git-snapshot.ts` 保留但仅人工启用。
- **不保证**生成代码真实可跑通；预检只「报告编译问题」不「修复」，最终是否通过由自修复轮次上限兜底。
- **不重构** RouteCoder/PageMiner 的 LLM 调用方式与 prompt 主体，只做闭环所需的最小扩展。

## 3. 范围与总体拓扑

### 3.1 控制流拓扑（方案 A：中央调度）

新增的测试/修复阶段统一回到 `Supervisor` 决策，路由策略集中一处（单一 `decideNext`），便于单测覆盖全部路径。

```
                                        ┌──────────────────────────────────────────┐
                                        │              Supervisor                   │
                                        │  （决定下一跳，唯一决策点 decideNext）        │
                                        └──────────────────────────────────────────┘
   ┌──────────────┬───────────────┬───────────────┬──────────────┬───────────────┐
   ▼              ▼               ▼               ▼              ▼               ▼
SitemapExplorer ScoutRunner    PageMiner      TestPlanner     RouteCoder        END
   │              │               │               │              │
   └──────────────┴───────────────┘               │              │
                                                  ▼              │
                                          TestPlanner → RouteCoder
                                                                 │
                                                                 ▼
                                                            TestRunner
                                                        ┌────┴────┐
                                             通过 (success) │         │ 失败 (fail)
                                                          ▼         ▼
                                                     Supervisor ← Debugger
                                                          │  (迭代 +1，产出待修项)
                                                          ▼
                                            待修项含 newPage → PageMiner
                                            否则             → RouteCoder（带上下文重生成）
```

边定义：

- `Supervisor --条件边--> { SitemapExplorer | ScoutRunner | PageMiner | TestPlanner | RouteCoder | END }`（沿用现状，判定函数改为 `decideNext`）
- `SitemapExplorer → Supervisor`（现状）
- `ScoutRunner → Supervisor`（现状）
- `PageMiner → Supervisor`（现状）
- `TestPlanner → RouteCoder`（现状）
- **`RouteCoder → TestRunner`（新增，替换原 `RouteCoder → Supervisor`）**
- **`TestRunner --条件边--> { Supervisor（通过）| Debugger（失败）}`（新增）**
- **`Debugger → Supervisor`（新增）**

### 3.2 决策表（`decideNext` 有序判定，命中即返回）

| 序 | 条件 | 去向 |
|---|---|---|
| 1 | `finalReport` 非空（终态已写） | `END` |
| 2 | `iteration > maxIterations` | `END` |
| 3 | `hopCount > maxHops` | `END` |
| 4 | `sitemap` 为空 | `SitemapExplorer` |
| 5 | `!scoutRun` 且存在「相关且未知」页面 | `ScoutRunner` |
| 6 | `pendingFixes` 含 `newPage` 类型 | `PageMiner` |
| 7 | `!currentPlan` 且存在「相关且未知」页面 | `PageMiner` |
| 8 | `!currentPlan` | `TestPlanner` |
| 9 | `pendingFixes` 非空（修复待办） | `RouteCoder` |
| 10 | 其余 | `END` |

定义：**「相关且未知」页面** = `sitemap` 中 `hasPageEntity === false` 且 `relevanceScore(goal, page) > 0` 的页面。此收紧是为终止性服务：否则 PageMiner 会试图把全站未知页逐页挖完。

`iteration` 语义变更后（见 §4），第 2 条只在 Debugger 递增后生效；探索阶段不再触发它。`hopCount`（第 3 条）是探索/修复全流程的兜底防死循环。

## 4. 状态变更（`agent/state.ts`）

```ts
export interface AgentState {
  goal: string;
  env: LoginEnv;
  /** 自修复轮次：仅 Debugger 递增；上限 maxIterations（默认 3）。语义变更（原 = Supervisor 跳数） */
  iteration: number;
  maxIterations: number;
  /** 拓扑跳数：Supervisor 每次执行 +1；防探索期死循环（新增） */
  hopCount: number;
  /** 跳数上限，默认 25（新增） */
  maxHops: number;

  sitemap: PageInfo[];
  availablePages: PageCatalogEntry[];
  availableOps: OpInfo[];
  generatedPages: GeneratedFile[];
  generatedRoutes: GeneratedFile[];
  generatedSpecs: GeneratedFile[];

  /** 每次跑测结果，追加；加固：只保留最近 5 条 */
  testResults: TestResult[];
  currentPlan: TestPlan | null;
  /** 本轮待修项：Debugger 每轮【替换】而非追加 */
  pendingFixes: PendingFix[];
  /** 终态报告：Supervisor 在决定 END 的那一跳写入 */
  finalReport: string;

  scoutRun?: boolean;
  scoutData?: Record<string, string>;
}
```

### 4.1 `TestResult` 扩展

现有 `TestResult` 仅 `{ success, stdout, stderr, exitCode }`（无任何写入方，扩展安全）。

```ts
export interface TestFailure {
  /** 失败用例标题或编译错误摘要 */
  title: string;
  /** 错误信息 / 断言差异 */
  message: string;
  /** 源码位置 file:line（可选） */
  location?: string;
  /** 失败截图路径（可选，来自 test-results/） */
  screenshotPath?: string;
}

export interface TestResult {
  success: boolean;
  /** 阶段：compile = 写盘后预检失败（未跑 playwright）；runtime = 真实跑测 */
  stage: 'compile' | 'runtime';
  stdout: string;
  stderr: string;
  exitCode: number;
  /** 结构化失败项，供 Debugger 消费 */
  failures: TestFailure[];
  /** 本次执行的 spec 相对路径 */
  specPath: string;
  durationMs: number;
}
```

### 4.2 channel 注册（`agent/graph.ts`）

新增 `hopCount`（默认 0）、`maxHops`（默认 25）两个 channel；`testResults` / `pendingFixes` / `finalReport` channel 保持，语义由节点约定。

## 5. 节点职责与接口

### 5.1 `supervisor.node.ts`（改写）

导出：

```ts
type NextNode =
  | 'SitemapExplorer' | 'ScoutRunner' | 'PageMiner'
  | 'TestPlanner' | 'RouteCoder' | typeof END;

/** 纯函数：唯一决策点，供 node 与 router 共用 */
export function decideNext(state: AgentState): NextNode;

/** 节点：递增 hopCount；若判定为终态则写入 finalReport */
export function supervisorNode(state: AgentState): Partial<AgentState>;

/** 条件边路由：直接返回 decideNext(state) */
export function supervisorRouter(state: AgentState): NextNode;
```

- `supervisorNode` 调用 `decideNext`；当返回 `END` 时组装 `finalReport`（依据末条 `testResults` 判定通过/失败，附 `iteration`、`hopCount`、产物计数）。
- 保证 node 与 router 判定一致（同一函数），消除现有 node/router 逻辑分裂。

### 5.2 `test-runner.node.ts`（新增）

```ts
export interface TestRunnerConfig {
  /** 可注入的执行器；缺省用 createPlaywrightRunner() */
  runner?: AgentRunner;
  /** 预检根目录，默认 outputRoot */
  root?: string;
}

export async function testRunnerNode(
  state: AgentState,
  config?: RunnableConfig
): Promise<Partial<AgentState>>;
```

职责：

1. 取当前 `generatedSpecs` 末项为待测 spec。
2. **预检**：对 `generatedRoutes` / `generatedSpecs` 末项做静态检查（见 §6.1）。预检失败 → 合成一条 `stage: 'compile'` 的失败 `TestResult`，**直接返回，不 spawn playwright**。
3. 预检通过 → 调 `runner.run(specPath, { cwd, env })` 跑真实 playwright。
4. 结果追加进 `testResults`（保留最近 5 条），返回 `{ testResults }`。
5. **跑测通过时清空 `pendingFixes`**（返回 `{ testResults, pendingFixes: [] }`）。否则上一轮的待修项会残留，Supervisor 下一跳仍走决策表第 9 条回到 RouteCoder，形成「通过后又修复」的死循环。一次通过即代表无待修项。

### 5.3 `debugger.node.ts`（新增）

```ts
export async function debuggerNode(
  state: AgentState,
  config?: RunnableConfig
): Promise<Partial<AgentState>>;
```

职责：

1. 读末条 `testResults`（失败项） + 当前失败代码（`generatedRoutes` / `generatedSpecs` 末项内容）。
2. 调用 LLM（`debugger.prompt.ts`），产出 `PendingFix[]`。
3. 返回 `{ pendingFixes: fixes, iteration: state.iteration + 1 }`。
4. 若 `state.iteration + 1 > state.maxIterations`：返回 `{ pendingFixes: [], iteration: state.iteration + 1, finalReport: <失败报告> }`，令 Supervisor 走 `END`（决策表第 1 条优先）。

### 5.4 `route-coder.node.ts`（扩展）

新增「修复上下文」分支：当 `state.pendingFixes.length > 0` 时，`buildRouteCoderPrompt` 额外注入：

- 上一版失败代码（`generatedRoutes` / `generatedSpecs` 末项 `content`）。
- 末条 `TestResult` 的 `stage` 与 `failures`（title/message/location）。
- 本轮 `pendingFixes`（分类 + 描述 + 建议）。

要求 LLM **整文件重生成**并覆盖同名文件（`baseFileName` 不变，路径幂等）。修复成功后返回新 `generatedRoutes`/`generatedSpecs`（**替换末项**而非追加，避免无限增长）。

### 5.5 `page-miner.node.ts`（微调）

- 只挖「相关且未知」页面（`relevanceScore > 0`）——与决策表 §3.2 的「相关且未知」定义一致。
- 挖到目标页后，从 `pendingFixes` 中**移除 `newPage` 类 fix**，避免 Supervisor 下一跳原地再回 PageMiner 形成死循环。
- **续跑保障**：若移除 `newPage` 后 `pendingFixes` 变为空，补一条合成 fix（`type: 'step'`，`description: '已补页面「<标题>」，请重新生成 route 以引用新 page'`）。否则 Supervisor 下一跳会因 `pendingFixes` 为空落到决策表第 10 条直接 `END`，导致「补完页面却没重新生成/跑测」——闭环断开。

## 6. 新增工具接口

### 6.1 预检 `agent/utils/preflight.ts`

```ts
export interface PreflightResult {
  ok: boolean;
  failures: TestFailure[];
}

/** 对生成的 .route/.spec 做「语法 + 相对导入可解析」检查（不跑真编译，快且确定） */
export function preflightGeneratedFiles(
  files: GeneratedFile[],
  opts: { root: string; tsconfigPath?: string }
): PreflightResult;
```

检查内容（用 TypeScript Compiler API，`typescript` 已是依赖）：

1. **语法诊断**：`ts.createSourceFile(...)` 或 `ts.transpileModule` 收集句法错误，转 `TestFailure`。
2. **相对导入解析**：扫描所有 `import ... from '<相对路径>'`，按 `.ts/.tsx/index.ts` 规则解析到磁盘；解析不到 → `TestFailure`（`title: '模块无法解析'`，`message: 源路径 -> 目标路径`）。

> 动机：现有 `route-coder.prompt.ts` 硬编码 `import { test } from '../../../fixtures'`，而产物落在 `demo-apps/<demo>/routes/agent-generated/` 下时该相对层级**通常错误**。预检能把这类「写盘后必炸」的问题在一轮内暴露给 Debugger，省一次真实 playwright 启动。

预检**只报告**，不自动改代码——修复仍由 RouteCoder 重生成完成。

### 6.2 执行器 `agent/utils/agent-test-runner.ts`

```ts
export interface AgentRunner {
  run(specPath: string, opts: { cwd: string; env?: NodeJS.ProcessEnv }): Promise<TestResult>;
}

/** 默认执行器：spawn `npx playwright test <spec> --workers=1 --reporter=list`，解析结果 */
export function createPlaywrightRunner(): AgentRunner;

/** 从 playwright list reporter stdout 解析失败项（导出以便单测） */
export function parsePlaywrightListOutput(stdout: string, stderr: string, exitCode: number): TestFailure[];
```

- 执行：`spawn('npx', ['playwright','test', specPath, '--workers=1','--reporter=list'], { cwd, stdio: 'pipe' })`，收集 stdout/stderr，`durationMs = 结束 - 开始`。
- 解析（best-effort）：以 exit code 判 `success`；失败项从 stdout 的失败块（`1) ... › ...`）与 `test-results/` 目录（截图）提取；解析结果不确定时，`failures` 至少含一条 `{ title: '运行失败', message: stderr 末尾若干行 }`，保证 Debugger 总有输入。
- runner 通过 `RunnableConfig.configurable.runner` 注入；图测试注入 stub，真实运行用默认实现。

## 7. Prompt 变更

- **新增** `agent/prompt/nodes/debugger.prompt.ts`：输入失败 `TestResult`、失败代码、可用资源；输出符合 schema 的 `PendingFix[]`（见 §8.2）。要求分类准确、给出可执行建议。
- **扩展** `agent/prompt/nodes/route-coder.prompt.ts`：新增可选的「修复上下文」段落（§5.4）。无 `pendingFixes` 时行为不变。
- 「相关」判定复用现有 `relevanceScore` 逻辑（`page-miner.node.ts` / `scout-runner.node.ts` 各有一份私有实现）——本次**抽到共享 util** 以消除重复（`agent/utils/relevance.ts`），三处引用统一。

## 8. 接口与数据结构汇总

### 8.1 `AgentRunner`

见 §6.2。同步语义：`run()` 返回 `Promise<TestResult>`。

### 8.2 `PendingFix`（沿用现有类型，固定分类取值）

```ts
interface PendingFix {
  filePath: string;
  type: 'selector' | 'wait' | 'step' | 'newPage' | 'config';
  description: string;
  suggestedPatch: string; // 本次作为「建议说明」承载，不强制为可应用 diff
}
```

决策表第 6 条只关心 `type === 'newPage'` 是否存在；`suggestedPatch` 本轮按「自然语言建议」使用（已选定「整文件重生成」粒度，不做补丁写回）。

## 9. 错误处理

| 场景 | 处理 |
|---|---|
| 预检失败（语法/导入） | 合成 `stage:'compile'` 的失败 `TestResult` → Debugger；不 spawn playwright |
| 真实跑测失败 | 追加 `stage:'runtime'` 失败 `TestResult` → Debugger |
| 跑测脚本无法启动（npx 缺失等） | 捕获异常 → 合成失败 `TestResult`（`stderr` 记原因）→ Debugger |
| Debugger LLM 输出不可解析 | 抛错终止图（现状行为，不在本次加固范围）——记录到 `finalReport` |
| 达 `maxIterations` | Debugger 写 `finalReport`（失败）→ Supervisor `END` |
| 达 `maxHops` | Supervisor `END`，`finalReport` 标注「跳数超限，疑似死循环」 |
| `testResults` 无限增长 | 保留最近 5 条（§5.2） |
| `pendingFixes` 每轮残留 | Debugger 替换、PageMiner 清理 `newPage`（§5.3/§5.5） |

## 10. 测试策略

### 10.1 单元测试

- `supervisor.node.spec.ts`（改写）：对 `decideNext` 的**每一条决策表分支**给一组状态断言去向（含 `finalReport`/`iteration`/`hopCount` 三个终止条件、`newPage` 修复分流）。
- `test-runner.node.spec.ts`（新增）：注入 stub runner 覆盖「预检失败→compile 结果」「runner 成功→runtime success」「runner 失败→runtime fail」；`parsePlaywrightListOutput` 用捕获的样例 stdout 做快照/字段断言。
- `debugger.node.spec.ts`（新增）：MockLLM 返回 `PendingFix[]`，断言 `pendingFixes` 被替换、`iteration` 递增、达上限时写 `finalReport` 且清空 `pendingFixes`。
- `preflight.spec.ts`（新增）：正确代码 → ok；缺文件相对导入 → 报错；语法错 → 报错。
- `relevance.spec.ts`（新增，抽公共 util 后）：现有两处逻辑等价性。

### 10.2 图集成测试（关键验收）

改写 `agent/graph.spec.ts`，新增两条闭环用例，均 **MockLLMProvider + 注入 stub runner**、写入临时目录：

1. **修复后通过**：stub runner 第 1 次返回失败、第 2 次返回成功。断言 `testResults.length === 2`、`testResults[0].success === false`、`iteration === 1`、`pendingFixes` 末态为空、`finalReport` 含成功语义、`generatedRoutes.length === 1`（重生成是替换而非追加）。
2. **达上限失败**：stub runner 恒失败。断言 `iteration === maxIterations + 1 的终止处`、`finalReport` 含失败语义、图正常 `END`（不抛错、不死循环）。

现有「探索→规划→生成」用例（`graph.spec.ts` 既有）同步更新：`makeState` 补 `hopCount`/`maxHops`，注入返回成功的 stub runner。

### 10.3 类型检查

`npx tsc --noEmit` 通过。

### 10.4 运行方式

精确指定：`npx playwright test agent/graph.spec.ts agent/nodes/<node>.spec.ts agent/utils/<util>.spec.ts --workers=1 --reporter=list`。**不**跑 `npx playwright test agent`。

## 11. 文件清单

| 文件 | 动作 |
|---|---|
| `agent/state.ts` | 改：`iteration` 语义、加 `hopCount`/`maxHops`、扩展 `TestResult`/加 `TestFailure` |
| `agent/graph.ts` | 改：加 `TestRunner`/`Debugger` 节点、改边、加 channel |
| `agent/nodes/supervisor.node.ts` | 改：抽 `decideNext`、改写 node/router |
| `agent/nodes/route-coder.node.ts` | 改：支持修复上下文、替换末项 |
| `agent/nodes/page-miner.node.ts` | 改：相关页限定、清 `newPage` fix |
| `agent/nodes/test-runner.node.ts` | 新增 |
| `agent/nodes/debugger.node.ts` | 新增 |
| `agent/utils/preflight.ts` | 新增 |
| `agent/utils/agent-test-runner.ts` | 新增 |
| `agent/utils/relevance.ts` | 新增（抽公共逻辑） |
| `agent/prompt/nodes/debugger.prompt.ts` | 新增 |
| `agent/prompt/nodes/route-coder.prompt.ts` | 改：加修复上下文段 |
| `agent/index.ts` | 改：初始状态补 `hopCount`/`maxHops`；按需注入 runner；末尾汇总日志 |
| `agent/graph.spec.ts` | 改：注入 stub runner、补字段、加两条闭环用例 |
| 各 `*.node.spec.ts` / `*.spec.ts` | 改/新增见 §10 |

## 12. 验收标准

1. §1.3 全部达成。
2. 决策表（§3.2）每一分支有单测断言。
3. 两条闭环图集成用例通过，证明「失败→诊断→重生成→通过」与「失败至上限」均可终止。
4. `npx tsc --noEmit` 通过。
5. 新增/改动文件均为普通 TypeScript，不引入新运行时依赖。

## 13. 回滚方案

- 全部改动集中在 `agent/` 下，且不触碰 `maf/` 稳定代码与生成产物。
- 出问题可整目录 `git checkout -- agent/` 回退（不涉及数据库/外部状态）。
- 新节点可独立摘除：`graph.ts` 恢复 `RouteCoder → Supervisor` 边即回到旧行为。

## 14. 风险

1. **playwright stdout 解析脆弱**：list reporter 文本随版本变化 → 用 exit code 判成败为主、文本解析为辅，并有兜底 `failures`。
2. **Debugger 分类依赖 LLM**：分类错误会导致修复方向偏差 → 分类仅决定「是否回 PageMiner」，其余一律整文件重生成，降低对分类精度的依赖。
3. **hopCount 上限误伤**：复杂目标可能需多次挖页 → 默认 25 偏宽松，且相关页限定已收敛挖页次数；超限时 `finalReport` 明确标注便于调参。
4. **生成码写盘路径**：RouteCoder 修复时同名覆盖，需保证 `baseFileName` 稳定（现有逻辑已基于 `goal` 派生，稳定）。
