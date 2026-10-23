# Agent 真实运行入口 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给已闭合的 LangGraph Agent 引擎补一个真实可运行的入口（spec + 参数工具 + CLI 子命令），让人能对真实应用跑通「探索→挖页→规划→生成→跑测→自修复」全流程。

**Architecture:** 引擎（`agent/index.ts` 的 `runAgent`）与图节点完全不动。新增一个薄入口 spec（用 `fixtures` 的 `page` 调 `runAgent`）、一个可单测的参数解析工具（环境变量 → 入参），并在 `agent/cli.ts` 增加 `run` 子命令把 CLI 选项映射为环境变量。

**Tech Stack:** TypeScript（strict，Node16）、Playwright（`fixtures` 的 `test`）、commander（现有 CLI）、tsx。

**Spec:** `docs/superpowers/specs/2026-10-14-agent-runnable-entry-design.md`

## Global Constraints

- 提示词、代码注释、日志/报错/test.step 名称、Git 提交信息：**中文**；变量/函数/类名英文。
- 文件名 kebab-case；TypeScript 严格模式 `target: ES2022`、`module: Node16`；每个任务结束必须 `npx tsc --noEmit` 通过。
- **不整跑** `npx playwright test agent`（含真实副作用）；只精确指定 spec 文件，或 `--list` 仅收集。
- **不改闭环引擎**：`state.ts`、`graph.ts`、`nodes/*`、`utils/{relevance,preflight,agent-test-runner}.ts` 一律不动。
- **不自动 `git commit` 生成产物**；不触碰 `maf/` 既有稳定代码；产物仅落在 `maf/modules/agent-generated/` 与 `routes/agent-generated/`。
- **不自动 `git stash`**（当前分支有未提交的 token-gw 改动）。
- 默认 `maxIterations=3`、`maxHops=25`。
- 真实运行 `run.spec.ts` 必须有 `AGENT_GOAL` 跳过门，避免宽 glob 误触发。

## Review Focus

以下为 spec 隐含、单测若不专门覆盖最可能踩坑的输入/条件（每条落到对应任务的断言）：

1. **跳过门有效** —— 未设 `AGENT_GOAL` 时 `buildRunOptionsFromEnv` 返回 `goal=''`，spec `test.skip` 生效，宽 glob 不产生副作用。
2. **数值回落** —— `AGENT_MAX_ITERATIONS`/`AGENT_MAX_HOPS` 为 `'abc'`、`'0'`、`'-1'`、空 时回落 3/25，不产生 `NaN` 传入引擎。
3. **CLI 映射** —— `--goal/--max-iterations/--max-hops` 必须落到 `AGENT_GOAL/AGENT_MAX_ITERATIONS/AGENT_MAX_HOPS`，否则 spec 读不到目标而 skip。
4. **不硬断言"通过"** —— 真实运行"未通过"是有效结论，spec 只断言 `finalReport` 非空，避免把正常失败当测试错误。

---

### Task 1: 运行参数解析工具 + 单测

**Files:**
- Create: `agent/utils/run-options.ts`
- Test: `agent/utils/run-options.spec.ts`

**Interfaces:**
- Consumes: 无
- Produces: `RunOptionsFromEnv { goal: string; maxIterations: number; maxHops: number }`；`buildRunOptionsFromEnv(env: NodeJS.ProcessEnv): RunOptionsFromEnv`。Task 2、Task 3 依赖。

- [ ] **Step 1: 写失败测试**

```ts
// agent/utils/run-options.spec.ts
import { test, expect } from '../../fixtures';
import { buildRunOptionsFromEnv } from './run-options';

test('未设置 AGENT_GOAL 时 goal 为空串（供跳过门判断）', () => {
    expect(buildRunOptionsFromEnv({}).goal).toBe('');
});

test('AGENT_GOAL 透传并 trim', () => {
    expect(buildRunOptionsFromEnv({ AGENT_GOAL: '  创建应用  ' }).goal).toBe('创建应用');
});

test('合法数值透传', () => {
    const o = buildRunOptionsFromEnv({ AGENT_GOAL: 'g', AGENT_MAX_ITERATIONS: '5', AGENT_MAX_HOPS: '40' });
    expect(o.maxIterations).toBe(5);
    expect(o.maxHops).toBe(40);
});

test('缺省或非法数值回落到 3 / 25', () => {
    expect(buildRunOptionsFromEnv({}).maxIterations).toBe(3);
    expect(buildRunOptionsFromEnv({}).maxHops).toBe(25);
    for (const bad of ['abc', '0', '-1', '']) {
        const o = buildRunOptionsFromEnv({ AGENT_MAX_ITERATIONS: bad, AGENT_MAX_HOPS: bad });
        expect(Number.isNaN(o.maxIterations)).toBe(false);
        expect(o.maxIterations).toBe(3);
        expect(o.maxHops).toBe(25);
    }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/utils/run-options.spec.ts --workers=1 --reporter=list`
Expected: FAIL（`run-options` 模块不存在）

- [ ] **Step 3: 最小实现**

```ts
// agent/utils/run-options.ts
/** 运行期参数解析：环境变量 → runAgent 入参（真实运行入口用）。 */
export interface RunOptionsFromEnv {
    /** 测试目标；空串表示未配置（入口据此 skip） */
    goal: string;
    /** 自修复轮次上限，默认 3 */
    maxIterations: number;
    /** 拓扑跳数上限，默认 25 */
    maxHops: number;
}

/** 解析正整数：非正数/NaN 时回落 fallback。 */
function positiveInt(raw: string | undefined, fallback: number): number {
    if (raw === undefined) return fallback;
    const n = parseInt(raw, 10);
    return Number.isNaN(n) || n <= 0 ? fallback : n;
}

export function buildRunOptionsFromEnv(env: NodeJS.ProcessEnv): RunOptionsFromEnv {
    return {
        goal: (env.AGENT_GOAL ?? '').trim(),
        maxIterations: positiveInt(env.AGENT_MAX_ITERATIONS, 3),
        maxHops: positiveInt(env.AGENT_MAX_HOPS, 25),
    };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx playwright test agent/utils/run-options.spec.ts --workers=1 --reporter=list`
Expected: 4 passed

- [ ] **Step 5: 类型检查**

Run: `npx tsc --noEmit`
Expected: 退出码 0

- [ ] **Step 6: 提交**

```bash
git add agent/utils/run-options.ts agent/utils/run-options.spec.ts
git commit -m "feat(agent): 新增运行参数解析工具与单测"
```

---

### Task 2: 真实运行入口 spec

**Files:**
- Create: `agent/run.spec.ts`

**Interfaces:**
- Consumes: `runAgent`（`agent/index.ts`）、`buildRunOptionsFromEnv`（Task 1）、`fixtures` 的 `test`
- Produces: 可执行 spec `agent/run.spec.ts`；Task 3 的 CLI 命令依赖其路径。

- [ ] **Step 1: 写入口 spec**

```ts
// agent/run.spec.ts
/**
 * 真实运行入口：对真实应用执行 Agent 全流程（探索→挖页→规划→生成→跑测→自修复）。
 * 未设置 AGENT_GOAL 时跳过，避免宽 glob 误触发真实副作用。
 * 用法：npm run agent -- run --goal "创建应用并校验列表出现"
 */
import { test, expect } from '../fixtures';
import { runAgent } from './index';
import { buildRunOptionsFromEnv } from './utils/run-options';

test('对真实应用运行自主 Agent', async ({ page }) => {
    test.setTimeout(1_800_000); // 全流程最长 30 分钟
    const opts = buildRunOptionsFromEnv(process.env);
    test.skip(!opts.goal, '未设置 AGENT_GOAL，跳过真实 Agent 运行');

    console.log(`目标：${opts.goal}（maxIterations=${opts.maxIterations}, maxHops=${opts.maxHops}）`);

    const final = await runAgent({
        goal: opts.goal,
        envPath: 'login.env',
        page,
        maxIterations: opts.maxIterations,
        maxHops: opts.maxHops,
    });

    console.log('生成页面：', final.generatedPages.map((f) => f.filePath));
    console.log('生成路线：', final.generatedRoutes.map((f) => f.filePath));
    console.log('生成用例：', final.generatedSpecs.map((f) => f.filePath));
    console.log('终态报告：\n' + final.finalReport);

    // 真实运行"未通过"是有效结论，只断言引擎产出了报告
    expect(final.finalReport).not.toBe('');
});
```

- [ ] **Step 2: 收集校验（不执行，无副作用）**

Run: `npx playwright test agent/run.spec.ts --list`
Expected: 列出 `对真实应用运行自主 Agent`，收集无错

- [ ] **Step 3: 跳过门验证（无副作用）**

Run: `npx playwright test agent/run.spec.ts --workers=1 --reporter=list`
Expected: `1 skipped`（未设 AGENT_GOAL）

- [ ] **Step 4: 类型检查**

Run: `npx tsc --noEmit`
Expected: 退出码 0

- [ ] **Step 5: 提交**

```bash
git add agent/run.spec.ts
git commit -m "feat(agent): 新增真实运行入口 spec（AGENT_GOAL 跳过门）"
```

---

### Task 3: CLI `run` 子命令接线

**Files:**
- Modify: `agent/cli.ts`（`COMMANDS` 表、`buildEnv`、新增 `run` 命令注册）

**Interfaces:**
- Consumes: `agent/run.spec.ts`（Task 2）
- Produces: `npm run agent -- run --goal "..."` 可执行入口。

- [ ] **Step 1: `COMMANDS` 增加 run 映射**

在 `COMMANDS` 对象末尾增加：

```ts
    run: 'agent/run.spec.ts',
```

- [ ] **Step 2: `buildEnv` 增加三项映射**

在 `buildEnv` 的 `if (options.llmProvider)` 之后增加：

```ts
    // run 子命令
    if (options.goal) env.AGENT_GOAL = options.goal;
    if (options.maxIterations) env.AGENT_MAX_ITERATIONS = options.maxIterations;
    if (options.maxHops) env.AGENT_MAX_HOPS = options.maxHops;
```

并在 `RunOptions` 接口增加：

```ts
    goal?: string;
    maxIterations?: string;
    maxHops?: string;
```

- [ ] **Step 3: 注册 run 命令**

在 `main()` 中 `pipeline` 命令之前新增：

```ts
    addCommonOptions(
        program
            .command('run')
            .description('对真实应用运行自主 Agent（探索→挖页→规划→生成→跑测→自修复）')
            .option('--goal <text>', '本次测试目标，对应 AGENT_GOAL（必填，否则跳过）')
            .option('--max-iterations <n>', '自修复轮次上限，默认 3')
            .option('--max-hops <n>', '拓扑跳数上限，默认 25')
    ).action(async (options: RunOptions) => {
        loadEnvFiles(options);
        const code = await runSpec(COMMANDS.run, options);
        process.exit(code);
    });
```

- [ ] **Step 4: 类型检查**

Run: `npx tsc --noEmit`
Expected: 退出码 0

- [ ] **Step 5: 冒烟（--help 不含副作用）**

Run: `npx tsx agent/cli.ts --help`
Expected: 帮助中包含 `run` 命令及其描述

- [ ] **Step 6: 提交**

```bash
git add agent/cli.ts
git commit -m "feat(agent): CLI 增加 run 子命令运行真实 Agent"
```

---

### Task 4: 真实端到端验收（手动，用户环境）

**Files:** 无（仅运行与复盘）

**Interfaces:**
- Consumes: Task 1–3 全部产物
- Produces: 实跑结论 + 必要的后续修复项

- [ ] **Step 1: 用聚焦目标实跑**

Run: `npm run agent -- run --goal "创建应用并校验列表出现" --headed`
（或 `AGENT_GOAL="..." npx playwright test agent/run.spec.ts --workers=1 --reporter=list --headed`）

Expected: 打印逐跳日志、产物路径与 `finalReport`；`maf/modules/agent-generated/pages/` 与 `routes/agent-generated/` 有产物。

- [ ] **Step 2: 复盘**

查看 `agent-run.log` 与 `finalReport`，记录：是否跑通、卡在哪一跳、是否触发自修复。**如有阻塞，按 CLAUDE.md §7 向用户报告现象/已尝试/选项/推荐，再定后续任务。**

- [ ] **Step 3: 产物 review**

人工 review `routes/agent-generated/*` 与 `maf/modules/agent-generated/pages/*`；**不自动提交**产物。

---

## Self-Review

**Spec 覆盖：**

| Spec 章节 | 覆盖任务 |
|---|---|
| §3.1 入口 spec | Task 2 |
| §3.2 参数工具 | Task 1 |
| §3.3 CLI 子命令 | Task 3 |
| §4 输入/输出 | Task 2、Task 4 |
| §5 错误处理 | Task 2（不硬断言通过）、Task 4（复盘） |
| §6 测试策略 | Task 1（单测）、Task 2 Step 3（跳过门）、Task 4（真实） |
| §7 验收标准 | Task 1–4 各步 |
| §8 回滚 | 全增量，无既有改动的任务 |

**占位符扫描：** 无 TBD / TODO；所有代码块均为可复制实现。

**类型一致性：** `RunOptionsFromEnv` 字段在 Task 1 定义、Task 2 消费一致；`COMMANDS.run` 路径与 Task 2 文件名一致；CLI 选项名 `--goal/--max-iterations/--max-hops` 与 `buildEnv` 映射键 `AGENT_GOAL/AGENT_MAX_ITERATIONS/AGENT_MAX_HOPS` 一致。

**Review Focus 落点：** ①跳过门 → Task 1 首条测试 + Task 2 Step 3；②数值回落 → Task 1 末条测试；③CLI 映射 → Task 3 Step 2；④不硬断言 → Task 2 Step 1 断言。
