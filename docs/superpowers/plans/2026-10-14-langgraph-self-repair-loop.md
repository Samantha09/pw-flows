# LangGraph 自修复闭环 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为 `agent/graph.ts` 补上 `TestRunner` + `Debugger` 两个节点与自修复回边，拆分 `iteration`/`hopCount`，新增预检与可注入 runner，让「生成 → 跑测 → 失败诊断 → 带上下文重生成 → 再跑测」的闭环真正成立且可测。

**Architecture:** 沿用方案 A（中央调度）：新增的跑测/修复阶段统一回到 `Supervisor`，由唯一的纯函数 `decideNext` 决定下一跳。`RouteCoder → TestRunner`（新边）→ 通过回 `Supervisor`、失败进 `Debugger`，`Debugger → Supervisor`。执行器通过 `RunnableConfig.configurable.runner` 注入，图集成测试用 stub runner 证明闭环，无需真实登录。

**Tech Stack:** TypeScript（strict，Node16）、LangGraph `StateGraph`、zod、TypeScript Compiler API（预检）、Node `child_process.spawn`（默认 runner）、Playwright（用 `fixtures` 的 `test`/`expect` 跑 agent 单测）、tsx。

**Spec:** `docs/superpowers/specs/2026-10-14-langgraph-self-repair-loop-design.md`

## Global Constraints

- 提示词、代码注释、日志/报错/test.step 名称、Git 提交信息：**中文**；变量/函数/类名英文。
- 文件名 kebab-case；Page entity 类名以 `Page` 结尾；route 函数 `runXxxRoute`。
- TypeScript 严格模式，`target: ES2022`，`module: Node16`；每个任务结束必须 `npx tsc --noEmit` 通过。
- **不整跑** `npx playwright test agent`（含真实扫描/项目生成副作用）；只精确指定 spec 文件，命令形如 `npx playwright test agent/<path>.spec.ts --workers=1 --reporter=list`。
- **不自动 `git commit` 生成的产品文件**；但本计划的**源码**任务按 TDD 提交（提交信息中文）。
- **不自动 `git stash`**（当前分支有未提交的 token-gw 改动，`git stash -u` 会误伤）。
- **不触碰 `maf/` 与生成产物**；改动全部落在 `agent/`。
- 默认最大自修复轮次 `maxIterations = 3`；跳数上限 `maxHops = 25`。
- 预检与 stdout 解析为 **best-effort**（spec §1.4）：只做「语法 + 相对导入可解析」两类；解析不确定时给兜底 `failures`，不追求完整还原每一层 `test.step`。
- 新增文件均为普通 TypeScript，**不引入新运行时依赖**（`typescript`、`zod`、`@langchain/*` 已在 `devDependencies`）。

## Review Focus

以下为 spec 隐含、单测若不专门覆盖最可能踩坑的输入/条件（每条在对应任务的测试步骤中已落到具体断言）：

1. **预检只校验相对导入** —— 生成的 `.route.ts` 里 `import { test } from '@playwright/test'`（裸包名）**必须不被判为「模块无法解析」**，否则每条产物都会假失败。
2. **目录 index 解析** —— 相对导入 `./x` 目标实际落在 `x/index.ts` 时**必须解析成功**，不能只认 `.ts` 单文件。
3. **`testResults` 上限** —— 连续失败超过 5 次时只保留最近 5 条，且 `Debugger` 读的是**最新一条**而非被裁掉的首条。
4. **注入 runner 生效** —— 提供 `configurable.runner` 时**绝不** spawn 真实 `npx playwright`（集成测试不能有真实子进程/登录副作用）。
5. **`hopCount` 兜底** —— 当 `maxIterations` 被调得很大而 runner 恒失败时，图仍在 `hopCount > maxHops` 处终止，不死循环。

---

### Task 1: 状态与通道基础（拆分 iteration/hopCount + 扩展 TestResult）

**Files:**
- Modify: `agent/state.ts`（新增 `TestFailure`、扩展 `TestResult`、`AgentState` 加 `hopCount`/`maxHops`）
- Modify: `agent/graph.ts:15-32`（新增两个 channel）
- Modify: `agent/index.ts:55-70`（initialState 补字段）
- Modify: `agent/state.spec.ts`、`agent/graph.spec.ts`、`agent/nodes/supervisor.node.spec.ts`、`agent/nodes/route-coder.node.spec.ts`、`agent/nodes/page-miner.node.spec.ts`、`agent/nodes/test-planner.node.spec.ts`、`agent/prompt/nodes/test-planner.prompt.spec.ts`（所有 `AgentState` 字面量补 `hopCount`/`maxHops`）

**Interfaces:**
- Consumes: 无（基础任务）
- Produces: `AgentState` 新增 `hopCount: number`、`maxHops: number`；`TestFailure { title; message; location?; screenshotPath? }`；`TestResult { success; stage: 'compile'|'runtime'; stdout; stderr; exitCode; failures: TestFailure[]; specPath; durationMs }`。后续任务全部依赖这些字段。

- [ ] **Step 1: 改 `agent/state.ts`**

把现有 `TestResult`（第 44-49 行）整体替换为：

```ts
export interface TestFailure {
    /** 失败用例标题或编译错误摘要 */
    title: string;
    /** 错误信息 / 断言差异 */
    message: string;
    /** 源码位置 file:line（可选） */
    location?: string;
    /** 失败截图路径（可选） */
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

在 `AgentState` 接口中，把 `iteration` / `maxIterations` 两行替换为：

```ts
    /** 自修复轮次：仅 Debugger 递增；上限 maxIterations（默认 3）。语义变更（原 = Supervisor 跳数） */
    iteration: number;
    maxIterations: number;
    /** 拓扑跳数：Supervisor 每次执行 +1；防探索期死循环 */
    hopCount: number;
    /** 跳数上限（默认 25） */
    maxHops: number;
```

- [ ] **Step 2: 改 `agent/graph.ts` 的 channel 块**

在 `maxIterations` channel（第 19 行）之后插入：

```ts
    hopCount: { value: (x: number, y?: number) => y ?? x, default: () => 0 },
    maxHops: { value: (x: number, y?: number) => y ?? x, default: () => 25 },
```

- [ ] **Step 3: 补齐所有 `AgentState` 字面量**

在下列每个字面量的 `maxIterations: <n>,` 之后补一行 `hopCount: 0,` 与一行 `maxHops: 25,`：

`agent/index.ts`（initialState，`maxIterations: options.maxIterations ?? 3,` 之后）、`agent/state.spec.ts`（第 16 行后）、`agent/graph.spec.ts`（`maxIterations: 5,` 后）、`agent/nodes/supervisor.node.spec.ts`（第 8 行后）、`agent/nodes/route-coder.node.spec.ts`（第 11 行后）、`agent/nodes/page-miner.node.spec.ts`（第 12 行后）、`agent/nodes/test-planner.node.spec.ts`（第 11 行后）、`agent/prompt/nodes/test-planner.prompt.spec.ts`（第 9 行后）。

- [ ] **Step 4: 类型检查（应通过）**

Run: `npx tsc --noEmit`
Expected: 无输出（0 错误）。若报 `hopCount` 缺失，说明有字面量漏改，按报错路径补齐。

- [ ] **Step 5: 跑受影响的单测（应通过）**

Run: `npx playwright test agent/state.spec.ts agent/nodes/supervisor.node.spec.ts agent/nodes/route-coder.node.spec.ts agent/nodes/page-miner.node.spec.ts agent/nodes/test-planner.node.spec.ts agent/prompt/nodes/test-planner.prompt.spec.ts --workers=1 --reporter=list`
Expected: 全部 PASS（此步只验证类型与既有行为未破，逻辑改动在后续任务）。

- [ ] **Step 6: 提交**

```bash
git add agent/state.ts agent/graph.ts agent/index.ts agent/state.spec.ts agent/graph.spec.ts agent/nodes/supervisor.node.spec.ts agent/nodes/route-coder.node.spec.ts agent/nodes/page-miner.node.spec.ts agent/nodes/test-planner.node.spec.ts agent/prompt/nodes/test-planner.prompt.spec.ts
git commit -m "feat(agent): 拆分 iteration/hopCount 并扩展 TestResult 结构"
```

---

### Task 2: 抽取相关性工具 relevance.ts

**Files:**
- Create: `agent/utils/relevance.ts`
- Create: `agent/utils/relevance.spec.ts`
- Modify: `agent/nodes/page-miner.node.ts:64-76`（删除私有 `relevanceScore`，改为 import）
- Modify: `agent/nodes/scout-runner.node.ts:14-26`（同上）

**Interfaces:**
- Consumes: 无
- Produces: `relevanceScore(goal: string, page: { title: string; url: string }): number` —— 供 `supervisor.node.ts`（Task 3）、`page-miner.node.ts`（Task 9）复用。

- [ ] **Step 1: 写失败测试 `agent/utils/relevance.spec.ts`**

```ts
import { test, expect } from '../../fixtures';
import { relevanceScore } from './relevance';

test('目标整词命中标题或 URL 时得满分', () => {
    expect(relevanceScore('login', { title: 'Login', url: '/x' })).toBe(100);
    expect(relevanceScore('login', { title: 'x', url: '/login' })).toBe(100);
});

test('关键词分别命中标题与 URL 时累加', () => {
    // 'add' 命中标题(+10)，'app' 命中标题(+10)
    expect(relevanceScore('add app', { title: 'Add application', url: '/other' })).toBe(20);
    // 'risk' 命中标题(+10)，'list' 命中 URL(+5)
    expect(relevanceScore('risk list', { title: 'risk warning', url: '/list' })).toBe(15);
});

test('单字符词与完全无关页面得 0', () => {
    expect(relevanceScore('a b', { title: 'nothing', url: '/none' })).toBe(0);
    expect(relevanceScore('add app', { title: 'about', url: '/about' })).toBe(0);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx playwright test agent/utils/relevance.spec.ts --workers=1 --reporter=list`
Expected: FAIL（`Cannot find module './relevance'`）。

- [ ] **Step 3: 实现 `agent/utils/relevance.ts`**

```ts
/** 页面与用户目标的相关性得分；0 表示不相关。整词命中给满分，关键词分别累加。 */
export function relevanceScore(goal: string, page: { title: string; url: string }): number {
    const g = goal.toLowerCase();
    const title = page.title.toLowerCase();
    const url = page.url.toLowerCase();
    if (title.includes(g) || url.includes(g)) return 100;
    const keywords = g.split(/\s+/).filter((s) => s.length >= 2);
    let score = 0;
    for (const kw of keywords) {
        if (title.includes(kw)) score += 10;
        if (url.includes(kw)) score += 5;
    }
    return score;
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx playwright test agent/utils/relevance.spec.ts --workers=1 --reporter=list`
Expected: PASS（3 条）。

- [ ] **Step 5: 让 page-miner / scout-runner 复用（删私有实现）**

在 `agent/nodes/page-miner.node.ts`：删除第 64-76 行的私有 `relevanceScore` 函数，在 import 区加入 `import { relevanceScore } from '../utils/relevance';`。
在 `agent/nodes/scout-runner.node.ts`：删除第 14-26 行的私有 `relevanceScore` 函数，同样加入 `import { relevanceScore } from '../utils/relevance';`。

- [ ] **Step 6: 类型检查 + 回归**

Run: `npx tsc --noEmit && npx playwright test agent/nodes/page-miner.node.spec.ts --workers=1 --reporter=list`
Expected: tsc 无输出；page-miner 用例 PASS。

- [ ] **Step 7: 提交**

```bash
git add agent/utils/relevance.ts agent/utils/relevance.spec.ts agent/nodes/page-miner.node.ts agent/nodes/scout-runner.node.ts
git commit -m "refactor(agent): 抽取 relevanceScore 到共享工具"
```

---

### Task 3: Supervisor 决策表（decideNext）

**Files:**
- Modify: `agent/nodes/supervisor.node.ts`（整体改写）
- Modify: `agent/nodes/supervisor.node.spec.ts`（整体改写，覆盖决策表全部分支）

**Interfaces:**
- Consumes: `relevanceScore`（Task 2）；`AgentState.hopCount`/`maxHops`（Task 1）。
- Produces: `type NextNode = 'SitemapExplorer' | 'ScoutRunner' | 'PageMiner' | 'TestPlanner' | 'RouteCoder' | typeof END`；`decideNext(state): NextNode`；`supervisorNode(state): Partial<AgentState>`（递增 `hopCount`，终态写 `finalReport`）；`supervisorRouter(state): NextNode`。Task 10 的 `graph.ts` 直接使用这三个导出。

- [ ] **Step 1: 改写 `agent/nodes/supervisor.node.spec.ts`（失败测试）**

```ts
import { test, expect } from '../../fixtures';
import { decideNext, supervisorNode } from './supervisor.node';
import type { AgentState } from '../state';

function baseState(): AgentState {
    return {
        goal: 'add app',
        env: {} as any,
        iteration: 0,
        maxIterations: 3,
        hopCount: 0,
        maxHops: 25,
        sitemap: [{ title: 'Add app', url: '/app', hasPageEntity: true }],
        availablePages: [],
        availableOps: [],
        generatedPages: [],
        generatedRoutes: [],
        generatedSpecs: [],
        testResults: [],
        currentPlan: null,
        pendingFixes: [],
        finalReport: '',
    };
}

test('决策表 1：finalReport 非空 → END', () => {
    const s = baseState();
    s.finalReport = 'done';
    expect(decideNext(s)).toBe('__end__');
});

test('决策表 2：iteration 超上限 → END', () => {
    const s = baseState();
    s.iteration = 4;
    expect(decideNext(s)).toBe('__end__');
});

test('决策表 3：hopCount 超上限 → END', () => {
    const s = baseState();
    s.hopCount = 26;
    expect(decideNext(s)).toBe('__end__');
});

test('决策表 4：sitemap 为空 → SitemapExplorer', () => {
    const s = baseState();
    s.sitemap = [];
    expect(decideNext(s)).toBe('SitemapExplorer');
});

test('决策表 5：未侦察且存在相关未知页 → ScoutRunner', () => {
    const s = baseState();
    s.scoutRun = false;
    s.sitemap = [{ title: 'Add app', url: '/app', hasPageEntity: false }];
    expect(decideNext(s)).toBe('ScoutRunner');
});

test('决策表 5 反例：未知页与目标无关 → 不侦察，直接进规划', () => {
    const s = baseState();
    s.scoutRun = false;
    s.sitemap = [{ title: '关于', url: '/about', hasPageEntity: false }];
    expect(decideNext(s)).toBe('TestPlanner');
});

test('决策表 6：pendingFixes 含 newPage → PageMiner', () => {
    const s = baseState();
    s.currentPlan = { steps: [] };
    s.pendingFixes = [{ filePath: 'x', type: 'newPage', description: 'd', suggestedPatch: 'p' }];
    expect(decideNext(s)).toBe('PageMiner');
});

test('决策表 7：无计划且存在相关未知页 → PageMiner', () => {
    const s = baseState();
    s.scoutRun = true;
    s.sitemap = [{ title: 'Add app', url: '/app', hasPageEntity: false }];
    expect(decideNext(s)).toBe('PageMiner');
});

test('决策表 8：无计划且无相关未知页 → TestPlanner', () => {
    expect(decideNext(baseState())).toBe('TestPlanner');
});

test('决策表 9：有待修项（非 newPage）→ RouteCoder', () => {
    const s = baseState();
    s.currentPlan = { steps: [] };
    s.generatedRoutes = [{ filePath: 'r', content: '' }];
    s.pendingFixes = [{ filePath: 'r', type: 'step', description: 'd', suggestedPatch: 'p' }];
    expect(decideNext(s)).toBe('RouteCoder');
});

test('决策表 10：有计划、无待修项 → END', () => {
    const s = baseState();
    s.currentPlan = { steps: [] };
    s.generatedRoutes = [{ filePath: 'r', content: '' }];
    expect(decideNext(s)).toBe('__end__');
});

test('supervisorNode 递增 hopCount 但非终态不写 finalReport', () => {
    const patch = supervisorNode(baseState()) as Partial<AgentState>;
    expect(patch.hopCount).toBe(1);
    expect(patch.finalReport).toBeUndefined();
});

test('supervisorNode 判定终态时写入 finalReport', () => {
    const s = baseState();
    s.iteration = 4;
    const patch = supervisorNode(s) as Partial<AgentState>;
    expect(patch.hopCount).toBe(1);
    expect(patch.finalReport).toContain('add app');
});

test('supervisorNode 的 finalReport 反映最近一次跑测通过', () => {
    const s = baseState();
    s.generatedRoutes = [{ filePath: 'r', content: '' }];
    s.currentPlan = { steps: [] };
    s.testResults = [
        { success: false, stage: 'runtime', stdout: '', stderr: '', exitCode: 1, failures: [{ title: 'x', message: 'boom' }], specPath: 's', durationMs: 1 },
        { success: true, stage: 'runtime', stdout: '', stderr: '', exitCode: 0, failures: [], specPath: 's', durationMs: 1 },
    ];
    const patch = supervisorNode(s) as Partial<AgentState>;
    expect(patch.finalReport).toContain('通过');
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx playwright test agent/nodes/supervisor.node.spec.ts --workers=1 --reporter=list`
Expected: FAIL（`decideNext` 未导出）。

- [ ] **Step 3: 改写 `agent/nodes/supervisor.node.ts`**

```ts
/**
 * Supervisor 节点：闭环节点的唯一决策点。
 * decideNext 为纯函数（node 与 router 共用），消除 node/router 逻辑分裂。
 */
import { END } from '@langchain/langgraph';
import type { AgentState } from '../state';
import { relevanceScore } from '../utils/relevance';

export type NextNode =
    | 'SitemapExplorer'
    | 'ScoutRunner'
    | 'PageMiner'
    | 'TestPlanner'
    | 'RouteCoder'
    | typeof END;

/** 「相关且未知」页面：未生成 page entity，且与目标相关。 */
function hasRelevantUnknownPage(state: AgentState): boolean {
    return state.sitemap.some((p) => !p.hasPageEntity && relevanceScore(state.goal, p) > 0);
}

/** 决策表：有序判定，命中即返回。 */
export function decideNext(state: AgentState): NextNode {
    if (state.finalReport) return END;
    if (state.iteration > state.maxIterations) return END;
    if (state.hopCount > state.maxHops) return END;
    if (!state.sitemap || state.sitemap.length === 0) return 'SitemapExplorer';
    if (!state.scoutRun && hasRelevantUnknownPage(state)) return 'ScoutRunner';
    if (state.pendingFixes.some((f) => f.type === 'newPage')) return 'PageMiner';
    if (!state.currentPlan && hasRelevantUnknownPage(state)) return 'PageMiner';
    if (!state.currentPlan) return 'TestPlanner';
    if (state.pendingFixes.length > 0) return 'RouteCoder';
    return END;
}

/** 组装终态报告。 */
function buildFinalReport(state: AgentState): string {
    const last = state.testResults[state.testResults.length - 1];
    const passed = Boolean(last?.success);
    const lines = [
        `目标：${state.goal}`,
        `结果：${passed ? '通过' : '未通过'}`,
        `自修复轮次：${state.iteration}/${state.maxIterations}`,
        `拓扑跳数：${state.hopCount}/${state.maxHops}`,
        `生成页面：${state.generatedPages.length} 个`,
        `生成路线：${state.generatedRoutes.length} 条`,
        `生成用例：${state.generatedSpecs.length} 个`,
        `跑测次数：${state.testResults.length}`,
    ];
    if (!passed && last) {
        const first = last.failures[0];
        lines.push(`末次失败：${last.stage}${first ? ` - ${first.title}: ${first.message.split('\n')[0]}` : ''}`);
    }
    if (state.hopCount > state.maxHops) {
        lines.push('跳数超限，疑似死循环');
    }
    return lines.join('\n');
}

export function supervisorNode(state: AgentState): Partial<AgentState> {
    const hopCount = state.hopCount + 1;
    const next = decideNext({ ...state, hopCount });
    if (next !== END) {
        return { hopCount };
    }
    return { hopCount, finalReport: buildFinalReport({ ...state, hopCount }) };
}

export function supervisorRouter(state: AgentState): NextNode {
    return decideNext(state);
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx playwright test agent/nodes/supervisor.node.spec.ts --workers=1 --reporter=list`
Expected: PASS（全部 14 条）。

- [ ] **Step 5: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无输出。

- [ ] **Step 6: 同步既有 `agent/graph.spec.ts` 探索用例（保持套件绿）**

新决策表第 7 条要求「未知页与 goal 相关」才会分流到 `PageMiner`。既有探索用例的页面「Unknown Page」与 goal「explore and add app」不相关（`relevanceScore === 0`），改完后会**跳过** PageMiner 直接进 TestPlanner，导致 `expect(final.generatedPages).toHaveLength(1)` 失败。把该用例的 goal 与页面文本改为相关即可：

在 `agent/graph.spec.ts` 中：
- `makeState` 的 `goal: 'explore and add app'` 改为 `goal: 'add app'`；
- `html` 的 `<a href="/unknown">Unknown Page</a>` 与 `<h1>Unknown Page</h1>` 改为 `<a href="/app">Add app</a>` 与 `<h1>Add app</h1>`；
- 其余（sessionStorage、route 拦截、mock 三键）不动。

> 本步骤只保证旧用例在 Task 3 后仍为绿；Task 10 会整体替换该文件（含本条探索路径的强化版本）。

Run: `npx playwright test agent/graph.spec.ts --workers=1 --reporter=list`
Expected: PASS（1 条）。

- [ ] **Step 7: 提交**

```bash
git add agent/nodes/supervisor.node.ts agent/nodes/supervisor.node.spec.ts agent/graph.spec.ts
git commit -m "feat(agent): Supervisor 决策表抽为纯函数 decideNext"
```

---

### Task 4: 预检工具 preflight.ts

**Files:**
- Create: `agent/utils/preflight.ts`
- Create: `agent/utils/preflight.spec.ts`

**Interfaces:**
- Consumes: `GeneratedFile`、`TestFailure`（Task 1）。
- Produces: `PreflightResult { ok: boolean; failures: TestFailure[] }`；`preflightGeneratedFiles(files: GeneratedFile[], opts: { root: string; tsconfigPath?: string }): PreflightResult`。Task 6 的 `TestRunner` 使用它。

- [ ] **Step 1: 写失败测试 `agent/utils/preflight.spec.ts`**

```ts
import { test, expect } from '../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { preflightGeneratedFiles } from './preflight';

function tmp(): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'agent-pre-'));
}

test('语法正确的文件且无相对导入 → ok', () => {
    const root = tmp();
    const r = preflightGeneratedFiles(
        [{ filePath: 'routes/x.route.ts', content: `export async function runX(page: any) { await page.title(); }` }],
        { root }
    );
    expect(r.ok).toBe(true);
    expect(r.failures).toEqual([]);
});

test('裸包名导入（@playwright/test）不被判为模块无法解析', () => {
    const root = tmp();
    const r = preflightGeneratedFiles(
        [{ filePath: 'routes/x.route.ts', content: `import { test } from '@playwright/test';\nexport const a = test;` }],
        { root }
    );
    expect(r.ok).toBe(true);
});

test('相对导入目标不存在 → 报模块无法解析', () => {
    const root = tmp();
    const r = preflightGeneratedFiles(
        [{ filePath: 'routes/x.route.ts', content: `import { test } from '../../../fixtures';\nexport const a = test;` }],
        { root }
    );
    expect(r.ok).toBe(false);
    expect(r.failures[0].title).toBe('模块无法解析');
});

test('相对导入指向的 .ts 文件存在 → 解析成功', () => {
    const root = tmp();
    fs.mkdirSync(path.join(root, 'routes'), { recursive: true });
    fs.writeFileSync(path.join(root, 'routes', 'y.route.ts'), 'export const y = 1;');
    const r = preflightGeneratedFiles(
        [{ filePath: 'routes/x.spec.ts', content: `import { y } from './y.route';\nexport const a = y;` }],
        { root }
    );
    expect(r.ok).toBe(true);
});

test('相对导入指向目录 index.ts → 解析成功', () => {
    const root = tmp();
    fs.mkdirSync(path.join(root, 'routes', 'z'), { recursive: true });
    fs.writeFileSync(path.join(root, 'routes', 'z', 'index.ts'), 'export const z = 1;');
    const r = preflightGeneratedFiles(
        [{ filePath: 'routes/x.spec.ts', content: `import { z } from './z';\nexport const a = z;` }],
        { root }
    );
    expect(r.ok).toBe(true);
});

test('语法错误 → 报语法错误', () => {
    const root = tmp();
    const r = preflightGeneratedFiles(
        [{ filePath: 'routes/x.route.ts', content: `export async function runX( {` }],
        { root }
    );
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.title === '语法错误')).toBe(true);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx playwright test agent/utils/preflight.spec.ts --workers=1 --reporter=list`
Expected: FAIL（`Cannot find module './preflight'`）。

- [ ] **Step 3: 实现 `agent/utils/preflight.ts`**

```ts
/**
 * 生成物预检：只做「语法 + 相对导入可解析」两类 cheap 检查（不跑真编译，快且确定）。
 * 只报告不修复——修复由 Debugger + RouteCoder 重生成完成。
 */
import * as fs from 'fs';
import * as path from 'path';
import ts from 'typescript';
import type { GeneratedFile, TestFailure } from '../state';

export interface PreflightResult {
    ok: boolean;
    failures: TestFailure[];
}

/** 收集源码中的相对导入说明符（from '...' / require('...')，仅以 . 开头者）。 */
function collectRelativeImports(source: string): string[] {
    const results: string[] = [];
    const regex = /(?:from\s+|require\(\s*)['"](\.[^'"]+)['"]/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(source)) !== null) {
        results.push(m[1]);
    }
    return results;
}

/** 把相对说明符解析到磁盘（支持 .ts/.tsx/index.ts/index.tsx）。 */
function isResolvable(spec: string, fromDir: string, root: string): boolean {
    const base = path.resolve(root, fromDir, spec);
    const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        path.join(base, 'index.ts'),
        path.join(base, 'index.tsx'),
    ];
    return candidates.some((c) => fs.existsSync(c) && fs.statSync(c).isFile());
}

function lineAt(source: string, pos?: number): number {
    if (pos === undefined) return 0;
    return source.slice(0, pos).split('\n').length;
}

export function preflightGeneratedFiles(
    files: GeneratedFile[],
    opts: { root: string; tsconfigPath?: string }
): PreflightResult {
    const failures: TestFailure[] = [];
    for (const file of files) {
        // 1. 语法诊断（transpileModule 只做句法层面的编译，不做类型检查）
        const out = ts.transpileModule(file.content, {
            reportDiagnostics: true,
            compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.Node16 },
        });
        for (const d of out.diagnostics ?? []) {
            failures.push({
                title: '语法错误',
                message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
                location: `${file.filePath}:${lineAt(file.content, d.start)}`,
            });
        }

        // 2. 相对导入解析
        const fromDir = path.posix.dirname(file.filePath);
        for (const spec of collectRelativeImports(file.content)) {
            if (!isResolvable(spec, fromDir, opts.root)) {
                failures.push({
                    title: '模块无法解析',
                    message: `${file.filePath} -> ${spec}`,
                });
            }
        }
    }
    return { ok: failures.length === 0, failures };
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx playwright test agent/utils/preflight.spec.ts --workers=1 --reporter=list`
Expected: PASS（6 条）。

- [ ] **Step 5: 类型检查 + 提交**

Run: `npx tsc --noEmit`
```bash
git add agent/utils/preflight.ts agent/utils/preflight.spec.ts
git commit -m "feat(agent): 新增生成物预检（语法 + 相对导入可解析）"
```

---

### Task 5: 可注入执行器 agent-test-runner.ts

**Files:**
- Create: `agent/utils/agent-test-runner.ts`
- Create: `agent/utils/agent-test-runner.spec.ts`

**Interfaces:**
- Consumes: `TestResult`、`TestFailure`（Task 1）。
- Produces: `AgentRunner { run(specPath, opts: { cwd; env? }): Promise<TestResult> }`；`createPlaywrightRunner(): AgentRunner`；`parsePlaywrightListOutput(stdout, stderr, exitCode): TestFailure[]`。Task 6 使用；Task 10 的 `RunAgentOptions.runner` 类型使用 `AgentRunner`。

- [ ] **Step 1: 写失败测试 `agent/utils/agent-test-runner.spec.ts`**

```ts
import { test, expect } from '../../fixtures';
import { parsePlaywrightListOutput } from './agent-test-runner';

test('exit 0 → 无失败项', () => {
    expect(parsePlaywrightListOutput('  2 passed (3.1s)', '', 0)).toEqual([]);
});

test('失败时从 list reporter 标题行提取失败项', () => {
    const stdout = `  1) routes/x.spec.ts › 创建应用
    Error: expect(received).toBe(expected)
    Expected: 200
    Received: 500
  2) routes/x.spec.ts › 删除应用
    TimeoutError: locator.click: Timeout 30000ms exceeded.`;
    const failures = parsePlaywrightListOutput(stdout, '', 1);
    expect(failures).toHaveLength(2);
    expect(failures[0].title).toContain('创建应用');
    expect(failures[0].message).toContain('Received: 500');
    expect(failures[1].title).toContain('删除应用');
});

test('无法解析标题行时给出兜底失败项（保证 Debugger 有输入）', () => {
    const failures = parsePlaylistFallback();
    expect(failures).toHaveLength(1);
    expect(failures[0].title).toBe('运行失败');
    expect(failures[0].message).toContain('boom');
});

function parsePlaylistFallback() {
    return parsePlaywrightListOutput('no structured output here', 'Error: boom', 1);
}
```

- [ ] **Step 2: 运行确认失败**

Run: `npx playwright test agent/utils/agent-test-runner.spec.ts --workers=1 --reporter=list`
Expected: FAIL（`Cannot find module './agent-test-runner'`）。

- [ ] **Step 3: 实现 `agent/utils/agent-test-runner.ts`**

```ts
/**
 * 测试执行器：默认 spawn playwright，也可由调用方注入实现（便于单测/图测试）。
 * list reporter 文本解析为 best-effort：exit code 为主，文本为辅，且有兜底失败项。
 */
import { spawn } from 'child_process';
import type { TestFailure, TestResult } from '../state';

export interface AgentRunner {
    run(specPath: string, opts: { cwd: string; env?: NodeJS.ProcessEnv }): Promise<TestResult>;
}

/** 从 playwright list reporter stdout 解析失败项（退出码 0 视为无失败）。 */
export function parsePlaywrightListOutput(stdout: string, stderr: string, exitCode: number): TestFailure[] {
    if (exitCode === 0) return [];
    const titles: string[] = [];
    const titleRegex = /^\s*\d+\)\s+(.+?)\s*$/gm;
    let m: RegExpExecArray | null;
    while ((m = titleRegex.exec(stdout)) !== null) {
        titles.push(m[1].trim());
    }
    const tail = (stderr || stdout).trim().split('\n').slice(-20).join('\n');
    if (titles.length > 0) {
        return titles.map((title) => ({ title, message: tail }));
    }
    return [{ title: '运行失败', message: tail }];
}

/** 默认执行器：spawn `npx playwright test <spec> --workers=1 --reporter=list`。 */
export function createPlaywrightRunner(): AgentRunner {
    return {
        run(specPath, opts): Promise<TestResult> {
            return new Promise<TestResult>((resolve) => {
                const started = process.hrtime.bigint();
                const finish = (r: Omit<TestResult, 'durationMs'>) =>
                    resolve({ ...r, durationMs: Number(process.hrtime.bigint() - started) / 1e6 });

                const child = spawn('npx', ['playwright', 'test', specPath, '--workers=1', '--reporter=list'], {
                    cwd: opts.cwd,
                    env: { ...process.env, ...opts.env },
                    stdio: ['ignore', 'pipe', 'pipe'],
                });
                let stdout = '';
                let stderr = '';
                child.stdout?.on('data', (d) => (stdout += d.toString()));
                child.stderr?.on('data', (d) => (stderr += d.toString()));
                child.on('error', (err) => {
                    finish({
                        success: false,
                        stage: 'runtime',
                        stdout,
                        stderr: `${stderr}\n${err.message}`,
                        exitCode: 1,
                        failures: [{ title: '执行器启动失败', message: err.message }],
                        specPath,
                    });
                });
                child.on('close', (code) => {
                    const exitCode = code ?? 1;
                    finish({
                        success: exitCode === 0,
                        stage: 'runtime',
                        stdout,
                        stderr,
                        exitCode,
                        failures: parsePlaywrightListOutput(stdout, stderr, exitCode),
                        specPath,
                    });
                });
            });
        },
    };
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx playwright test agent/utils/agent-test-runner.spec.ts --workers=1 --reporter=list`
Expected: PASS（3 条）。

- [ ] **Step 5: 类型检查 + 提交**

Run: `npx tsc --noEmit`
```bash
git add agent/utils/agent-test-runner.ts agent/utils/agent-test-runner.spec.ts
git commit -m "feat(agent): 新增可注入测试执行器与 list reporter 解析"
```

---

### Task 6: TestRunner 节点

**Files:**
- Create: `agent/nodes/test-runner.node.ts`
- Create: `agent/nodes/test-runner.node.spec.ts`

**Interfaces:**
- Consumes: `preflightGeneratedFiles`（Task 4）；`AgentRunner`、`createPlaywrightRunner`（Task 5）；`AgentState`、`TestResult`（Task 1）。
- Produces: `testRunnerNode(state, config?): Promise<Partial<AgentState>>`；`testRunnerRouter(state): 'Supervisor' | 'Debugger'`。Task 10 的 `graph.ts` 使用两者。

- [ ] **Step 1: 写失败测试 `agent/nodes/test-runner.node.spec.ts`**

```ts
import { test, expect } from '../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { testRunnerNode, testRunnerRouter } from './test-runner.node';
import type { AgentState, TestResult } from '../state';
import type { AgentRunner } from '../utils/agent-test-runner';

function stubRunner(success: boolean, calls?: { n: number }): AgentRunner {
    return {
        async run(specPath): Promise<TestResult> {
            if (calls) calls.n += 1;
            return {
                success,
                stage: 'runtime',
                stdout: '',
                stderr: '',
                exitCode: success ? 0 : 1,
                failures: success ? [] : [{ title: 'x', message: 'boom' }],
                specPath,
                durationMs: 1,
            };
        },
    };
}

function baseState(root: string): AgentState {
    return {
        goal: 'g',
        env: {} as any,
        iteration: 0,
        maxIterations: 3,
        hopCount: 0,
        maxHops: 25,
        sitemap: [],
        availablePages: [],
        availableOps: [],
        generatedPages: [],
        generatedRoutes: [{ filePath: 'routes/x.route.ts', content: 'export const a = 1;' }],
        generatedSpecs: [{ filePath: 'routes/x.spec.ts', content: 'export const b = 2;' }],
        testResults: [],
        currentPlan: { steps: [] },
        pendingFixes: [],
        finalReport: '',
    };
}

test('预检失败 → 合成 compile 结果且不调用 runner', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-tr-'));
    const s = baseState(root);
    s.generatedSpecs = [{ filePath: 'routes/x.spec.ts', content: `import { q } from './missing';\nexport const b = q;` }];
    const calls = { n: 0 };
    const res = await testRunnerNode(s, {
        configurable: { outputRoot: root, runner: stubRunner(true, calls) },
    });
    const last = res.testResults![res.testResults!.length - 1];
    expect(last.stage).toBe('compile');
    expect(last.success).toBe(false);
    expect(calls.n).toBe(0);
});

test('预检通过 + runner 成功 → runtime success，清空 pendingFixes', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-tr-'));
    const s = baseState(root);
    s.pendingFixes = [{ filePath: 'r', type: 'step', description: 'd', suggestedPatch: 'p' }];
    const res = await testRunnerNode(s, {
        configurable: { outputRoot: root, runner: stubRunner(true) },
    });
    const last = res.testResults![res.testResults!.length - 1];
    expect(last.success).toBe(true);
    expect(res.pendingFixes).toEqual([]);
});

test('预检通过 + runner 失败 → runtime fail，保留 pendingFixes 不变（不写回）', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-tr-'));
    const s = baseState(root);
    const res = await testRunnerNode(s, {
        configurable: { outputRoot: root, runner: stubRunner(false) },
    });
    const last = res.testResults![res.testResults!.length - 1];
    expect(last.success).toBe(false);
    expect(last.stage).toBe('runtime');
    expect(res.pendingFixes).toBeUndefined();
});

test('testResults 超过 5 条时只保留最近 5 条', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-tr-'));
    const s = baseState(root);
    s.testResults = Array.from({ length: 5 }, (_, i) => ({
        success: false, stage: 'runtime' as const, stdout: '', stderr: '', exitCode: 1,
        failures: [{ title: `old-${i}`, message: 'm' }], specPath: 's', durationMs: 1,
    }));
    const res = await testRunnerNode(s, {
        configurable: { outputRoot: root, runner: stubRunner(false) },
    });
    expect(res.testResults).toHaveLength(5);
    expect(res.testResults![0].failures[0].title).toBe('old-1');
});

test('无 spec 时跳过（返回空 patch）', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-tr-'));
    const s = baseState(root);
    s.generatedSpecs = [];
    const res = await testRunnerNode(s, { configurable: { outputRoot: root, runner: stubRunner(true) } });
    expect(res).toEqual({});
});

test('testRunnerRouter：末条失败 → Debugger；成功或为空 → Supervisor', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-tr-'));
    const s = baseState(root);
    expect(testRunnerRouter(s)).toBe('Supervisor');
    s.testResults = [{ success: false, stage: 'runtime', stdout: '', stderr: '', exitCode: 1, failures: [], specPath: 's', durationMs: 1 }];
    expect(testRunnerRouter(s)).toBe('Debugger');
    s.testResults = [{ success: true, stage: 'runtime', stdout: '', stderr: '', exitCode: 0, failures: [], specPath: 's', durationMs: 1 }];
    expect(testRunnerRouter(s)).toBe('Supervisor');
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx playwright test agent/nodes/test-runner.node.spec.ts --workers=1 --reporter=list`
Expected: FAIL（`Cannot find module './test-runner.node'`）。

- [ ] **Step 3: 实现 `agent/nodes/test-runner.node.ts`**

```ts
/**
 * TestRunner 节点：对最新生成的 spec 先预检、再跑真实 playwright（或注入的执行器）。
 * 结果追加进 testResults（保留最近 5 条）；跑测通过时清空 pendingFixes。
 */
import type { RunnableConfig } from '@langchain/core/runnables';
import type { AgentState, TestResult } from '../state';
import { AgentLogger } from '../utils/logger';
import { createPlaywrightRunner, type AgentRunner } from '../utils/agent-test-runner';
import { preflightGeneratedFiles } from '../utils/preflight';

const MAX_STORED_RESULTS = 5;

function appendCapped(list: TestResult[], item: TestResult): TestResult[] {
    return [...list, item].slice(-MAX_STORED_RESULTS);
}

export function testRunnerRouter(state: AgentState): 'Supervisor' | 'Debugger' {
    const last = state.testResults[state.testResults.length - 1];
    return last && !last.success ? 'Debugger' : 'Supervisor';
}

export async function testRunnerNode(state: AgentState, config?: RunnableConfig): Promise<Partial<AgentState>> {
    const outputRoot = (config?.configurable?.outputRoot as string | undefined) ?? process.cwd();
    const logger = (config?.configurable?.logger as AgentLogger | undefined) ?? new AgentLogger(outputRoot);
    const runner = (config?.configurable?.runner as AgentRunner | undefined) ?? createPlaywrightRunner();

    const spec = state.generatedSpecs[state.generatedSpecs.length - 1];
    if (!spec) {
        logger.log('TestRunner：没有可执行的 spec，跳过');
        return {};
    }

    // 预检：语法 + 相对导入（只报告不修复）
    const files = [...state.generatedRoutes.slice(-1), spec];
    const pre = preflightGeneratedFiles(files, { root: outputRoot });
    if (!pre.ok) {
        logger.log(`TestRunner：预检发现 ${pre.failures.length} 个问题，跳过真实跑测`);
        const result: TestResult = {
            success: false,
            stage: 'compile',
            stdout: '',
            stderr: pre.failures.map((f) => `${f.title}: ${f.message}`).join('\n'),
            exitCode: 1,
            failures: pre.failures,
            specPath: spec.filePath,
            durationMs: 0,
        };
        return { testResults: appendCapped(state.testResults, result) };
    }

    logger.log(`TestRunner：执行 spec ${spec.filePath}`);
    const result = await runner.run(spec.filePath, { cwd: outputRoot });
    logger.log(`TestRunner：${result.success ? '通过' : '失败'}（${Math.round(result.durationMs)}ms）`);

    const patch: Partial<AgentState> = { testResults: appendCapped(state.testResults, result) };
    if (result.success) {
        // 一次通过即代表无待修项，清空避免「通过后又修复」的死循环
        patch.pendingFixes = [];
    }
    return patch;
}
```

- [ ] **Step 4: 运行确认通过**

Run: `npx playwright test agent/nodes/test-runner.node.spec.ts --workers=1 --reporter=list`
Expected: PASS（6 条）。

- [ ] **Step 5: 类型检查 + 提交**

Run: `npx tsc --noEmit`
```bash
git add agent/nodes/test-runner.node.ts agent/nodes/test-runner.node.spec.ts
git commit -m "feat(agent): 新增 TestRunner 节点与预检/执行分流"
```

---

### Task 7: Debugger 节点与 prompt

**Files:**
- Create: `agent/prompt/nodes/debugger.prompt.ts`
- Create: `agent/nodes/debugger.node.ts`
- Create: `agent/nodes/debugger.node.spec.ts`

**Interfaces:**
- Consumes: `PendingFix`、`TestResult`（Task 1）。
- Produces: `buildDebuggerPrompt(state): string`；`buildFailureReport(state): string`；`debuggerNode(state, config?): Promise<Partial<AgentState>>`。Task 10 的 `graph.ts` 使用 `debuggerNode`。

- [ ] **Step 1: 写失败测试 `agent/nodes/debugger.node.spec.ts`**

```ts
import { test, expect } from '../../fixtures';
import { debuggerNode } from './debugger.node';
import { MockLLMProvider } from '../llm/mock.provider';
import type { AgentState } from '../state';

function baseState(): AgentState {
    return {
        goal: 'add app',
        env: {} as any,
        iteration: 0,
        maxIterations: 3,
        hopCount: 0,
        maxHops: 25,
        sitemap: [],
        availablePages: [],
        availableOps: [],
        generatedPages: [],
        generatedRoutes: [{ filePath: 'routes/x.route.ts', content: 'export const a = 1;' }],
        generatedSpecs: [{ filePath: 'routes/x.spec.ts', content: 'export const b = 2;' }],
        testResults: [
            { success: false, stage: 'runtime', stdout: '', stderr: 'boom', exitCode: 1, failures: [{ title: 'x', message: 'boom' }], specPath: 'routes/x.spec.ts', durationMs: 1 },
        ],
        currentPlan: { steps: [] },
        pendingFixes: [],
        finalReport: '',
    };
}

const fixesJson = JSON.stringify([
    { filePath: 'routes/x.route.ts', type: 'selector', description: '选择器过期', suggestedPatch: '改用 data-testid' },
]);

test('Debugger 产出 PendingFix[] 并替换 pendingFixes、递增 iteration', async () => {
    const res = await debuggerNode(baseState(), { configurable: { llm: new MockLLMProvider(fixesJson) } });
    expect(res.pendingFixes).toHaveLength(1);
    expect(res.pendingFixes![0].type).toBe('selector');
    expect(res.iteration).toBe(1);
    expect(res.finalReport).toBeUndefined();
});

test('达到自修复上限时写失败报告并清空 pendingFixes', async () => {
    const s = baseState();
    s.iteration = 3; // maxIterations = 3，下一轮 = 4 > 3
    const res = await debuggerNode(s, { configurable: { llm: new MockLLMProvider(fixesJson) } });
    expect(res.iteration).toBe(4);
    expect(res.pendingFixes).toEqual([]);
    expect(res.finalReport).toContain('未通过');
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx playwright test agent/nodes/debugger.node.spec.ts --workers=1 --reporter=list`
Expected: FAIL（`Cannot find module './debugger.node'`）。

- [ ] **Step 3: 实现 `agent/prompt/nodes/debugger.prompt.ts`**

```ts
import type { AgentState } from '../../state';

/** 生成调试 prompt：输入失败信息与当前代码，输出 PendingFix[] 的 JSON。 */
export function buildDebuggerPrompt(state: AgentState): string {
    const last = state.testResults[state.testResults.length - 1];
    const route = state.generatedRoutes[state.generatedRoutes.length - 1];
    const spec = state.generatedSpecs[state.generatedSpecs.length - 1];
    const failures = last?.failures ?? [];
    return `你是一名资深 Playwright 调试专家。下面是最近一次跑测的失败信息与生成的代码，请给出修复建议。

测试目标：${state.goal}

失败阶段：${last?.stage ?? 'unknown'}（exitCode=${last?.exitCode ?? 'n/a'}）

失败项：
${failures.map((f) => `- [${f.title}] ${f.message}${f.location ? ` @ ${f.location}` : ''}`).join('\n') || '（无结构化失败项，见 stderr）'}

stderr（末尾片段）：
${(last?.stderr ?? '').slice(-2000)}

当前 route 文件（${route?.filePath ?? '无'}）：
\`\`\`typescript
${route?.content ?? ''}
\`\`\`

当前 spec 文件（${spec?.filePath ?? '无'}）：
\`\`\`typescript
${spec?.content ?? ''}
\`\`\`

可用 page 实体：${state.availablePages.map((p) => p.className).join(', ') || '（无）'}
可用 ops：${state.availableOps.map((o) => o.name).join(', ') || '（无）'}
站点地图（标题 -> URL, hasPageEntity）：
${state.sitemap.map((p) => `- ${p.title}: ${p.url} (${p.hasPageEntity})`).join('\n') || '（无）'}

请返回符合下述 Schema 的 JSON 数组（不要 markdown，直接返回原始 JSON），每项为一个修复项：
[
  {
    "filePath": "待修复文件相对路径",
    "type": "selector" | "wait" | "step" | "newPage" | "config",
    "description": "问题描述（中文）",
    "suggestedPatch": "具体修复建议（中文，自然语言）"
  }
]

规则：
- 失败原因是缺少所需页面（计划里用到的页面没有 page entity）时，type 用 "newPage"。
- 能通过改用已存在的 page/ops 资源解决时，type 用 "step" 或 "selector"。
- 至少给一条修复项；不要返回空数组。
`;
}
```

- [ ] **Step 4: 实现 `agent/nodes/debugger.node.ts`**

```ts
/**
 * Debugger 节点：读末条失败 TestResult 与当前失败代码，产出 PendingFix[]（整轮【替换】）。
 * 达自修复上限时清空 pendingFixes 并写失败 finalReport，令 Supervisor 走 END。
 */
import type { RunnableConfig } from '@langchain/core/runnables';
import { z } from 'zod';
import type { LLMProvider } from '../llm/provider';
import type { AgentState, PendingFix } from '../state';
import { buildDebuggerPrompt } from '../prompt/nodes/debugger.prompt';
import { extractJson } from '../utils/prompts';
import { AgentLogger } from '../utils/logger';

const pendingFixSchema = z.object({
    filePath: z.string(),
    type: z.enum(['selector', 'wait', 'step', 'newPage', 'config']),
    description: z.string(),
    suggestedPatch: z.string(),
});
const pendingFixListSchema = z.array(pendingFixSchema);

/** 达上限时的失败报告。 */
export function buildFailureReport(state: AgentState): string {
    const last = state.testResults[state.testResults.length - 1];
    return [
        `目标：${state.goal}`,
        `结果：未通过（自修复轮次已达上限 ${state.maxIterations}）`,
        `末次阶段：${last?.stage ?? 'unknown'}`,
        `失败项数：${last?.failures.length ?? 0}`,
        `生成路线：${state.generatedRoutes.length} 条`,
        `生成用例：${state.generatedSpecs.length} 个`,
    ].join('\n');
}

export async function debuggerNode(state: AgentState, config?: RunnableConfig): Promise<Partial<AgentState>> {
    const llm = config?.configurable?.llm as LLMProvider | undefined;
    const outputRoot = (config?.configurable?.outputRoot as string | undefined) ?? process.cwd();
    const logger = (config?.configurable?.logger as AgentLogger | undefined) ?? new AgentLogger(outputRoot);
    if (!llm) throw new Error('未在 RunnableConfig.configurable 中提供 llm');

    const nextIteration = state.iteration + 1;
    if (nextIteration > state.maxIterations) {
        logger.log(`Debugger：已达自修复上限 ${state.maxIterations}，输出失败报告`);
        return { pendingFixes: [], iteration: nextIteration, finalReport: buildFailureReport(state) };
    }

    logger.log(`Debugger：分析失败并产出待修项（第 ${nextIteration} 轮）`);
    const prompt = buildDebuggerPrompt(state);
    const raw = await llm.chat([{ role: 'user', content: prompt }], { maxTokens: 4096 });
    const fixes = pendingFixListSchema.parse(extractJson<unknown>(raw)) as PendingFix[];
    logger.log(`Debugger：产出 ${fixes.length} 个待修项`);
    return { pendingFixes: fixes, iteration: nextIteration };
}
```

- [ ] **Step 5: 运行确认通过**

Run: `npx playwright test agent/nodes/debugger.node.spec.ts --workers=1 --reporter=list`
Expected: PASS（2 条）。

- [ ] **Step 6: 类型检查 + 提交**

Run: `npx tsc --noEmit`
```bash
git add agent/prompt/nodes/debugger.prompt.ts agent/nodes/debugger.node.ts agent/nodes/debugger.node.spec.ts
git commit -m "feat(agent): 新增 Debugger 节点与调试 prompt"
```

---

### Task 8: RouteCoder 修复上下文 + 替换末项

**Files:**
- Modify: `agent/prompt/nodes/route-coder.prompt.ts`（新增可选 `repairContext` 段）
- Modify: `agent/nodes/route-coder.node.ts`（修复轮注入上下文；重生成时**替换**末项而非追加）
- Modify: `agent/nodes/route-coder.node.spec.ts`（新增修复轮用例）

**Interfaces:**
- Consumes: `pendingFixes`、`testResults`（Task 1）；`buildRouteCoderPrompt`（同文件）。
- Produces: `buildRouteCoderPrompt(state, routeName, resources, repairContext?)`（第 4 参可选）；`routeCoderNode` 在 `pendingFixes.length > 0` 时返回**等长**的 `generatedRoutes`/`generatedSpecs`（替换末项）。

- [ ] **Step 1: 改 `agent/prompt/nodes/route-coder.prompt.ts`**

将函数签名改为：

```ts
/** 生成 route coder prompt，用于根据测试计划生成 route 和 spec 文件。 */
export function buildRouteCoderPrompt(
    state: AgentState,
    routeName: string,
    resources: RouteCoderResourceMap,
    repairContext?: string
): string {
    return `你是一名资深的 Playwright E2E 工程师。请根据下面的测试计划，生成一条可运行的 TypeScript route 文件和对应的 spec 文件。

测试目标：${state.goal}
${repairContext ? `\n${repairContext}\n` : ''}
测试计划（JSON）：
\`\`\`json
${JSON.stringify(state.currentPlan, null, 2)}
\`\`\`
`;
}
```

> 注意：`return` 后其余原有文本（可用 page/ops 列表、生成要求 1-9、JSON 输出格式）**保持不变**，只在大段前插入 `${repairContext ? ... : ''}` 这一行。若修复轮，必须在生成要求里额外加一条硬约束——在上述生成要求列表末尾（第 9 条后）追加：

```
${repairContext ? '10. 这是「修复重生成」：必须整文件重生成并覆盖同名文件，不要只给 diff，不要改动导出函数名。\n' : ''}
```

- [ ] **Step 2: 改 `agent/nodes/route-coder.node.ts`**

在 `import` 区加入无需新增（沿用现有）。修改主函数体：

```ts
const isRepair = state.pendingFixes.length > 0;

const prompt = buildRouteCoderPrompt(
    state,
    routeName,
    resources,
    isRepair ? buildRepairContext(state) : undefined
);
const raw = await llm.chat([{ role: 'user', content: prompt }], { maxTokens: 8192 });
const parsed = extractJson<unknown>(raw);
const code = generatedCodeSchema.parse(parsed);

const routeFile: GeneratedFile = { filePath: routeFilePath, content: code.routeCode };
const specFile: GeneratedFile = { filePath: specFilePath, content: code.specCode };

const routeFullPath = writeGeneratedFile(routeFile, { root: outputRoot });
const specFullPath = writeGeneratedFile(specFile, { root: outputRoot });
logger.log(`RouteCoder：已写入 ${routeFullPath}`);
logger.log(`RouteCoder：已写入 ${specFullPath}`);

const replaceLast = <T>(list: T[], item: T): T[] => (isRepair && list.length > 0 ? [...list.slice(0, -1), item] : [...list, item]);

return {
    generatedRoutes: replaceLast(state.generatedRoutes, routeFile),
    generatedSpecs: replaceLast(state.generatedSpecs, specFile),
};
```

并在文件底部（`export { routeNameFromGoal };` 之前）新增：

```ts
/** 组装修复轮上下文：失败阶段/失败项 + 本轮待修项。 */
function buildRepairContext(state: AgentState): string {
    const last = state.testResults[state.testResults.length - 1];
    const failures = last?.failures ?? [];
    return `这是第 ${state.iteration} 轮修复。上一次跑测【失败】（阶段：${last?.stage ?? 'unknown'}）。
失败项：
${failures.map((f) => `- [${f.title}] ${f.message}${f.location ? ` @ ${f.location}` : ''}`).join('\n') || '（无结构化失败项）'}

本轮待修项（请据此整文件重生成）：
${state.pendingFixes.map((f) => `- [${f.type}] ${f.filePath}: ${f.description}｜建议：${f.suggestedPatch}`).join('\n')}`;
}
```

- [ ] **Step 3: 在 `agent/nodes/route-coder.node.spec.ts` 追加修复轮用例**

在文件末尾追加：

```ts
test('routeCoderNode 修复轮替换末项而非追加', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-rc-'));
    const routeCode = `export async function runAddAppDemoRoute(page: any) { /* v2 */ }`;
    const specCode = `import { runAddAppDemoRoute } from './add-app-demo.route';\nrunAddAppDemoRoute(null);`;
    const llm = new MockLLMProvider(JSON.stringify({ routeCode, specCode }));

    const state = baseState();
    state.generatedRoutes = [{ filePath: 'routes/agent-generated/add-app-demo.route.ts', content: '/* v1 */' }];
    state.generatedSpecs = [{ filePath: 'routes/agent-generated/add-app-demo.spec.ts', content: '/* v1 */' }];
    state.testResults = [
        { success: false, stage: 'runtime', stdout: '', stderr: 'boom', exitCode: 1, failures: [{ title: 't', message: 'boom' }], specPath: 's', durationMs: 1 },
    ];
    state.pendingFixes = [{ filePath: 'routes/agent-generated/add-app-demo.route.ts', type: 'selector', description: 'd', suggestedPatch: 'p' }];

    const result = await routeCoderNode(state, { configurable: { llm, outputRoot: tmp } });

    expect(result.generatedRoutes).toHaveLength(1);
    expect(result.generatedSpecs).toHaveLength(1);
    expect(result.generatedRoutes![0].content).toContain('v2');
    const written = fs.readFileSync(path.join(tmp, result.generatedRoutes![0].filePath), 'utf-8');
    expect(written).toContain('v2');
});
```

- [ ] **Step 4: 运行确认通过**

Run: `npx playwright test agent/nodes/route-coder.node.spec.ts --workers=1 --reporter=list`
Expected: PASS（2 条：原有用例 + 新修复轮用例）。

- [ ] **Step 5: 类型检查 + 提交**

Run: `npx tsc --noEmit`
```bash
git add agent/prompt/nodes/route-coder.prompt.ts agent/nodes/route-coder.node.ts agent/nodes/route-coder.node.spec.ts
git commit -m "feat(agent): RouteCoder 支持修复上下文并替换末项重生成"
```

---

### Task 9: PageMiner 收紧 + 清理 newPage + 续跑保障

**Files:**
- Modify: `agent/nodes/page-miner.node.ts`（相关页限定、清 `newPage`、必要时补合成 `step` fix）
- Modify: `agent/nodes/page-miner.node.spec.ts`（新增两条用例）

**Interfaces:**
- Consumes: `relevanceScore`（Task 2）；`PendingFix`（Task 1）。
- Produces: `pageMinerNode` 只挖「相关且未知」页；返回的 `pendingFixes` 已剔除 `newPage`，若剔除后为空则含一条合成 `step` fix。

- [ ] **Step 1: 在 `agent/nodes/page-miner.node.spec.ts` 追加用例（先失败）**

先把 `baseState` 的 `goal: 'explore'` 改为 `goal: 'unknown'`——与页面标题「Unknown Page」相关（`relevanceScore === 100`），满足本任务新增的相关页限定；否则既有用例会因目标页被过滤掉而失败。

在文件末尾追加：

```ts
test('pageMinerNode 挖到目标页后移除 newPage 待修项并补一条 step 续跑项', async ({ page }) => {
    await page.setContent(`<button id="ok">OK</button>`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-pm-'));
    const llm = new MockLLMProvider(`\`\`\`typescript
export class UnknownPage {
  constructor(private readonly page: any) {}
}
\`\`\``);
    const state = baseState(tmp);
    state.pendingFixes = [{ filePath: 'routes/x.route.ts', type: 'newPage', description: '缺页面', suggestedPatch: '补页面' }];
    const result = await pageMinerNode(state, { configurable: { page, llm, outputRoot: tmp } } as any);
    expect(result.pendingFixes).toHaveLength(1);
    expect(result.pendingFixes![0].type).toBe('step');
    expect(result.pendingFixes!.some((f) => f.type === 'newPage')).toBe(false);
});

test('pageMinerNode 在无相关未知页时不生成任何文件', async ({ page }) => {
    await page.setContent(`<button id="ok">OK</button>`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-pm-'));
    const llm = new MockLLMProvider('unused');
    const state = baseState(tmp);
    state.goal = 'add app';
    state.sitemap = [{ title: '关于我们', url: 'https://example.com/about', hasPageEntity: false }];
    const result = await pageMinerNode(state, { configurable: { page, llm, outputRoot: tmp } } as any);
    expect(result).toEqual({});
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npx playwright test agent/nodes/page-miner.node.spec.ts --workers=1 --reporter=list`
Expected: 新用例 FAIL（当前实现会把无关页也挖、且不改 `pendingFixes`）。

- [ ] **Step 3: 改 `agent/nodes/page-miner.node.ts`**

(a) 目标选择（第 94-96 行）改为相关性过滤：

```ts
    const target = state.sitemap
        .filter((p) => !p.hasPageEntity && relevanceScore(state.goal, p) > 0)
        .sort((a, b) => relevanceScore(state.goal, b) - relevanceScore(state.goal, a))[0];
```

(b) 在 return 之前（第 169 行 `return {` 之前）计算修复项清理：

```ts
    const hadNewPage = state.pendingFixes.some((f) => f.type === 'newPage');
    let pendingFixes = state.pendingFixes.filter((f) => f.type !== 'newPage');
    if (hadNewPage && pendingFixes.length === 0) {
        // 续跑保障：补完页面后必须有待修项，否则 Supervisor 会直接 END，闭环断开
        pendingFixes = [
            {
                filePath: state.generatedRoutes[state.generatedRoutes.length - 1]?.filePath ?? '',
                type: 'step',
                description: `已补页面「${target.title}」，请重新生成 route 以引用新 page`,
                suggestedPatch: '重新生成 route/spec，引用新建的 page entity',
            },
        ];
    }
```

(c) 在 return 对象中加入 `pendingFixes`：

```ts
    return {
        sitemap: updatedSitemap,
        generatedPages: [...state.generatedPages, generatedFile],
        availablePages: [...state.availablePages, newCatalogEntry],
        pendingFixes,
    };
```

- [ ] **Step 4: 运行确认通过**

Run: `npx playwright test agent/nodes/page-miner.node.spec.ts --workers=1 --reporter=list`
Expected: PASS（3 条）。

- [ ] **Step 5: 类型检查 + 提交**

Run: `npx tsc --noEmit`
```bash
git add agent/nodes/page-miner.node.ts agent/nodes/page-miner.node.spec.ts
git commit -m "feat(agent): PageMiner 限定相关页并保持修复闭环不断裂"
```

---

### Task 10: 图接线 + index.ts + 闭环集成测试

**Files:**
- Modify: `agent/graph.ts`（新增 `TestRunner`/`Debugger` 节点与边）
- Modify: `agent/index.ts`（`RunAgentOptions` 支持 `runner`/`maxHops`，注入 configurable 并补日志）
- Modify: `agent/graph.spec.ts`（整体替换为 4 条集成用例：3 条闭环 + 1 条探索路径，均注入 stub runner）

**Interfaces:**
- Consumes: `testRunnerNode`/`testRunnerRouter`（Task 6）、`debuggerNode`（Task 7）、`decideNext`/`supervisorNode`/`supervisorRouter`（Task 3）、`AgentRunner`（Task 5）。
- Produces: 完整闭环图；`RunAgentOptions.runner?: AgentRunner`、`RunAgentOptions.maxHops?: number`。

- [ ] **Step 1: 改写 `agent/graph.ts`**

import 区加入：

```ts
import { testRunnerNode, testRunnerRouter } from './nodes/test-runner.node';
import { debuggerNode } from './nodes/debugger.node';
```

在 `.addNode('RouteCoder', routeCoderNode)` 之后加入：

```ts
        .addNode('TestRunner', testRunnerNode)
        .addNode('Debugger', debuggerNode)
```

把 `.addEdge('RouteCoder', 'Supervisor')` 替换为：

```ts
        .addEdge('RouteCoder', 'TestRunner')
        .addConditionalEdges('TestRunner', testRunnerRouter, {
            Supervisor: 'Supervisor',
            Debugger: 'Debugger',
        })
        .addEdge('Debugger', 'Supervisor')
```

（`Supervisor` 的条件边、`SitemapExplorer/ScoutRunner/PageMiner → Supervisor`、`TestPlanner → RouteCoder`、`setEntryPoint('Supervisor')` 均保持不变。）

- [ ] **Step 2: 改 `agent/index.ts`**

(a) 顶部 import 加入：

```ts
import type { AgentRunner } from './utils/agent-test-runner';
```

(b) `RunAgentOptions` 加两个字段：

```ts
    maxIterations?: number;
    /** 跳数上限，默认 25 */
    maxHops?: number;
    /** 可注入的测试执行器；缺省时 TestRunner 使用真实 playwright */
    runner?: AgentRunner;
```

(c) `initialState` 补齐（Task 1 已加 `hopCount`/`maxHops`，此处确保 `maxHops` 用变量）：

```ts
        hopCount: 0,
        maxHops: options.maxHops ?? 25,
```

(d) `graph.invoke` 的 configurable 传入 runner：

```ts
        configurable: { page: options.page, llm, outputRoot: options.outputRoot, logger, runner: options.runner },
```

(e) 末尾日志追加一行：

```ts
    logger.log(`Agent 跳数：${finalState.hopCount}/${finalState.maxHops}`);
```

- [ ] **Step 3: 改写 `agent/graph.spec.ts`**

整体替换为：

```ts
import { test, expect } from '../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildAgentGraph } from './graph';
import { MockLLMProvider } from './llm/mock.provider';
import type { AgentState, LoginEnv, TestResult } from './state';
import type { AgentRunner } from './utils/agent-test-runner';

const env: LoginEnv = {
    baseUrl: 'https://example.com',
    testServiceUrl: '',
    username: '',
    password: '',
    ignoreHttpsErrors: true,
};

/** 顺序脚本化的 stub 执行器：按 results 依次返回，超出则延续最后一个。 */
function stubRunner(results: boolean[]): { runner: AgentRunner; calls: { n: number } } {
    const calls = { n: 0 };
    const runner: AgentRunner = {
        async run(specPath): Promise<TestResult> {
            const success = results[Math.min(calls.n, results.length - 1)];
            calls.n += 1;
            return {
                success,
                stage: 'runtime',
                stdout: '',
                stderr: success ? '' : 'boom',
                exitCode: success ? 0 : 1,
                failures: success ? [] : [{ title: '运行失败', message: 'boom' }],
                specPath,
                durationMs: 1,
            };
        },
    };
    return { runner, calls };
}

function baseState(over: Partial<AgentState> = {}): AgentState {
    return {
        goal: 'add app',
        env,
        iteration: 0,
        maxIterations: 3,
        hopCount: 0,
        maxHops: 25,
        sitemap: [{ title: 'Add app', url: 'https://example.com/#/app', hasPageEntity: true }],
        availablePages: [],
        availableOps: [],
        generatedPages: [],
        generatedRoutes: [],
        generatedSpecs: [],
        testResults: [],
        currentPlan: null,
        pendingFixes: [],
        finalReport: '',
        scoutRun: true,
        ...over,
    };
}

/** 预检可通过的 mock 代码：导出名用合法标识符（不拼 baseName，避免连字符生成非法标识符），
 *  spec 仅相对引用同目录 route，保证 preflight 的「语法 + 相对导入」两项检查均通过。 */
function preflightCleanCode(baseName: string): string {
    const routeCode = `export async function runGeneratedRoute(page: any) { await page.waitForTimeout(0); }`;
    const specCode = `import { runGeneratedRoute } from './${baseName}.route';\nrunGeneratedRoute(null);`;
    return JSON.stringify({ routeCode, specCode });
}

const planJson = JSON.stringify({
    steps: [{ actor: 'ops', target: 'addApp', action: 'handler', args: { appName: 'Demo' }, reason: '创建应用' }],
});

function makeLlm(codeJson: string, pageCodeJson = ''): MockLLMProvider {
    return new MockLLMProvider((messages) => {
        const prompt = messages[messages.length - 1].content;
        // SitemapExplorer（识别主导航）与 PageMiner（生成 page entity）的 prompt 都含「DOM 摘要」，
        // 故用二者各自的独特措辞区分，避免误路由。
        if (prompt.includes('识别出主导航菜单')) return '[]';
        if (prompt.includes('生成一个 TypeScript page entity 类')) return pageCodeJson;
        // 注意：RouteCoder 的 prompt 同时含「测试计划」与「route 文件」两个子串，
        // 故必须先判「route 文件」，否则 RouteCoder 会误拿到 planJson。
        // TestPlanner 的 prompt 只含「测试计划」，Debugger 只含「调试专家」。
        if (prompt.includes('route 文件')) return codeJson;
        if (prompt.includes('测试计划')) return planJson;
        if (prompt.includes('调试专家')) {
            return JSON.stringify([
                { filePath: 'routes/agent-generated/add-app.route.ts', type: 'step', description: '断言失败', suggestedPatch: '修正断言' },
            ]);
        }
        return '';
    });
}

test('首个跑测通过 → 闭环终止且产出成功报告（不进入修复）', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-graph-'));
    // goal='add app' → baseFileName='add-app'
    const { runner, calls } = stubRunner([true]);
    const final = (await buildAgentGraph().invoke(baseState(), {
        configurable: { page: undefined, llm: makeLlm(preflightCleanCode('add-app')), outputRoot: tmp, runner },
    })) as AgentState;

    expect(calls.n).toBe(1);
    expect(final.testResults).toHaveLength(1);
    expect(final.testResults[0].success).toBe(true);
    expect(final.iteration).toBe(0);
    expect(final.pendingFixes).toEqual([]);
    expect(final.generatedRoutes).toHaveLength(1);
    expect(final.generatedSpecs).toHaveLength(1);
    expect(final.finalReport).toContain('通过');
});

test('首次失败→诊断→重生成→通过，闭环成立且重生成替换末项', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-graph-'));
    const { runner, calls } = stubRunner([false, true]);
    const final = (await buildAgentGraph().invoke(baseState(), {
        configurable: { page: undefined, llm: makeLlm(preflightCleanCode('add-app')), outputRoot: tmp, runner },
    })) as AgentState;

    expect(calls.n).toBe(2);
    expect(final.testResults).toHaveLength(2);
    expect(final.testResults[0].success).toBe(false);
    expect(final.testResults[1].success).toBe(true);
    expect(final.iteration).toBe(1);
    expect(final.pendingFixes).toEqual([]);
    expect(final.generatedRoutes).toHaveLength(1);
    expect(final.generatedSpecs).toHaveLength(1);
    expect(final.finalReport).toContain('通过');
});

test('连续失败至自修复上限 → 输出失败报告且正常终止', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-graph-'));
    const { runner, calls } = stubRunner([false]); // 恒失败
    const final = (await buildAgentGraph().invoke(baseState({ maxIterations: 2 }), {
        configurable: { page: undefined, llm: makeLlm(preflightCleanCode('add-app')), outputRoot: tmp, runner },
    })) as AgentState;

    // 首跑 + 2 轮修复后各一跑 = 3 次；
    expect(calls.n).toBe(3);
    expect(final.iteration).toBe(3);
    expect(final.pendingFixes).toEqual([]);
    expect(final.finalReport).toContain('未通过');
    expect(final.generatedRoutes).toHaveLength(1);
});

test('探索→挖页→规划→生成→跑测通过（保留原探索路径集成覆盖）', async ({ page }) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-graph-'));
    const html = `
    <nav><a href="/app">Add app</a></nav>
    <h1>Add app</h1>
    <button id="save">Save</button>
  `;
    await page.route(/https:\/\/example\.com.*/, (route) => {
        route.fulfill({ body: html, contentType: 'text/html' });
    });
    await page.goto('https://example.com');
    await page.evaluate(() => {
        sessionStorage.setItem('_token', 'test-token');
        sessionStorage.setItem('_dic', JSON.stringify({ labelType: ['x'] }));
    });

    // PageMiner 产物：合法 page entity 类（仅被 mock 返回，内容不影响断言）。
    const pageCode = '```typescript\nexport class AddAppPage {\n  constructor(private readonly page: any) {}\n}\n```';
    // 预置空 sitemap 触发 SitemapExplorer；页面标题「Add app」与 goal「add app」相关（relevance>0），
    // 才会被 PageMiner 通过决策表第 7 条挖取。
    const { runner, calls } = stubRunner([true]);
    const final = (await buildAgentGraph().invoke(baseState({ sitemap: [] }), {
        configurable: { page, llm: makeLlm(preflightCleanCode('add-app'), pageCode), outputRoot: tmp, runner },
    })) as AgentState;

    expect(calls.n).toBe(1);
    expect(final.sitemap).toHaveLength(1);
    expect(final.sitemap[0].hasPageEntity).toBe(true);
    expect(final.generatedPages).toHaveLength(1);
    expect(final.currentPlan).toBeDefined();
    expect(final.generatedRoutes).toHaveLength(1);
    expect(final.generatedSpecs).toHaveLength(1);
    expect(final.finalReport).toContain('通过');
});
```

> 说明：前三条用例预置**已知** `sitemap`（`hasPageEntity: true`）与 `scoutRun: true`，使图直接走 `TestPlanner → RouteCoder → TestRunner`，无需真实浏览器（`page: undefined` 安全，因为这条路径不经过任何使用 page 的节点）。第四条用例保留原「探索→挖页→规划→生成」集成覆盖：预置空 `sitemap`，用 route 拦截的假 HTML 跑通 `SitemapExplorer → PageMiner → TestPlanner → RouteCoder → TestRunner → END`（页面标题需与 goal 相关，否则新决策表第 7 条不会分流到 PageMiner）。

- [ ] **Step 4: 运行确认通过**

Run: `npx playwright test agent/graph.spec.ts --workers=1 --reporter=list`
Expected: PASS（4 条）。

- [ ] **Step 5: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无输出。

- [ ] **Step 6: 回归全部 agent 单测（精确指定，不整跑 agent 目录）**

Run: `npx playwright test agent/state.spec.ts agent/utils/relevance.spec.ts agent/utils/preflight.spec.ts agent/utils/agent-test-runner.spec.ts agent/nodes/supervisor.node.spec.ts agent/nodes/test-runner.node.spec.ts agent/nodes/debugger.node.spec.ts agent/nodes/route-coder.node.spec.ts agent/nodes/page-miner.node.spec.ts agent/nodes/test-planner.node.spec.ts agent/graph.spec.ts --workers=1 --reporter=list`
Expected: 全部 PASS。

- [ ] **Step 7: 提交**

```bash
git add agent/graph.ts agent/index.ts agent/graph.spec.ts
git commit -m "feat(agent): 接通 TestRunner/Debugger 回边，闭环自修复生效"
```

---

## 验收对照（spec §12）

| spec 验收项 | 落点 |
|---|---|
| 新增 TestRunner/Debugger 节点与回边 | Task 6、7、10 |
| `iteration`/`hopCount` 语义分离 | Task 1、3 |
| 闭环图集成用例（修复后通过 / 达上限失败） | Task 10 |
| 决策表每分支有单测 | Task 3 |
| `npx tsc --noEmit` 通过 | 每个任务 |
| 不整跑 agent 目录，只精确指定 spec | Global Constraints + 各任务 Run 行 |
