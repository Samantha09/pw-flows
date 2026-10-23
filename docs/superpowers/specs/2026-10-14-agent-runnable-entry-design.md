# Agent 真实运行入口 — 设计说明（spec）

**日期：** 2026-10-14
**关联规划：** 2026-07-15-langgraph-agent-phase1-3、2026-10-14-langgraph-self-repair-loop
**状态：** 待用户审核

## 1. 背景与目标

`agent/index.ts` 的 `runAgent(options)` 已是完整闭环引擎（Supervisor 中央调度 → SitemapExplorer / ScoutRunner / PageMiner / TestPlanner / RouteCoder / TestRunner / Debugger 自修复），并由 `agent/graph.spec.ts` 用 stub LLM + stub runner 覆盖了全部闭环路径。

**但它没有任何调用入口**：全仓库无一处调用 `runAgent`，`agent/cli.ts` 仅封装了旧的录制器 spec。因此"引擎可用、但人跑不起来"。

本 spec 的目标：**给闭环引擎补一个真实可运行的入口**，让人能对真实应用执行「探索 → 挖页 → 规划 → 生成 → 跑测 → 失败自修复」全流程，并看到终态报告与产物。

## 2. 范围

**做：**
- 新增真实运行入口 spec `agent/run.spec.ts`（用 `fixtures` 的 `page`，调 `runAgent`）。
- 新增运行参数解析工具 `agent/utils/run-options.ts`（环境变量 → `runAgent` 入参），可单测。
- 在 `agent/cli.ts` 增加 `run` 子命令，把 CLI 选项映射为环境变量并运行该 spec。

**不做（非目标）：**
- 不改闭环引擎的任何节点/边/状态语义（`state.ts`、`graph.ts`、`nodes/*`、`utils/{relevance,preflight,agent-test-runner}.ts` 一律不动）。
- 不追求生成准确率（沿用既有"先闭环、准确性延后"的裁定）。
- 不新增运行时依赖。
- 不自动 `git commit` 生成的产物文件。

## 3. 接口

### 3.1 `agent/run.spec.ts`

```ts
import { test } from '../fixtures';
import { runAgent } from './index';
import { buildRunOptionsFromEnv } from './utils/run-options';

test('对真实应用运行自主 Agent', async ({ page }) => {
    test.setTimeout(1_800_000); // 全流程（探索+侦察+多次 LLM+多轮跑测）最长 30 分钟
    const opts = buildRunOptionsFromEnv(process.env);
    test.skip(!opts.goal, '未设置 AGENT_GOAL，跳过真实 Agent 运行');
    const final = await runAgent({
        goal: opts.goal,
        envPath: 'login.env',
        page,
        maxIterations: opts.maxIterations,
        maxHops: opts.maxHops,
    });
    // 打印产物与报告（真实运行的结论在 finalReport 文本里，不硬断言"通过"）
    console.log('生成页面：', final.generatedPages.map((f) => f.filePath));
    console.log('生成路线：', final.generatedRoutes.map((f) => f.filePath));
    console.log('生成用例：', final.generatedSpecs.map((f) => f.filePath));
    console.log('终态报告：\n' + final.finalReport);
    expect(final.finalReport).not.toBe('');
});
```

**跳过门（关键安全设计）：** 未设 `AGENT_GOAL` 时 `test.skip`，保证 `npx playwright test agent`（宽 glob）**不会**意外触发真实 Agent 的探索/侦察/生成/跑测副作用。

### 3.2 `agent/utils/run-options.ts`

```ts
export interface RunOptionsFromEnv {
    goal: string;          // AGENT_GOAL，空串表示未配置
    maxIterations: number; // AGENT_MAX_ITERATIONS，默认 3
    maxHops: number;       // AGENT_MAX_HOPS，默认 25
}
export function buildRunOptionsFromEnv(env: NodeJS.ProcessEnv): RunOptionsFromEnv;
```

- `goal`：取 `AGENT_GOAL`，`trim()` 后原样返回（不设默认值——默认值会让"跳过门"失效）。
- `maxIterations` / `maxHops`：`parseInt`，非正数或 NaN 时回落到默认 3 / 25。

### 3.3 `agent/cli.ts` 新增 `run` 子命令

- `COMMANDS` 增加 `run: 'agent/run.spec.ts'`。
- 通用选项基础上增加：
  - `--goal <text>` → `AGENT_GOAL`
  - `--max-iterations <n>` → `AGENT_MAX_ITERATIONS`
  - `--max-hops <n>` → `AGENT_MAX_HOPS`
- `buildEnv` 增加上述三项映射。
- 命令描述：`对真实应用运行自主 Agent（探索→挖页→规划→生成→跑测→自修复）`。

## 4. 输入 / 输出

**输入（运行期）：**
- `login.env`：`BASE_URL` / `LOGIN_USERNAME` / `LOGIN_PASSWORD` / `IGNORE_HTTPS_ERRORS`（已存在）。
- `agent.env`：LLM 配置（`AGENT_LLM_PROVIDER`、`ANTHROPIC_*`；已存在）。
- `AGENT_GOAL`：测试目标（必填，来自 `--goal` 或环境变量）。

**输出（产物，均在仓库根 cwd 下）：**
- `agent-run.log`：AgentLogger 逐跳日志。
- `maf/modules/agent-generated/pages/**`：PageMiner 生成的 page entity。
- `routes/agent-generated/<slug>.route.ts` / `.spec.ts`：RouteCoder 生成的 route/spec。
- `scout/*.dom.json`：ScoutRunner 侦察产物（ScoutRunner 节点在 `outputRoot/scout/`）。
- 控制台 + `finalReport`：终态结论（通过 / 未通过 / 达上限 / 超跳数）。

## 5. 错误处理

- `runAgent` 抛错（如缺 `login.env`、LLM 不可达）→ spec 失败并透出原始错误。
- 侦察脚本失败：`ScoutRunner` 内部已 catch 并降级（PageMiner 走浏览器实时探索兜底）。
- 跑测失败：由 Debugger 产出待修项 → RouteCoder 重生成（闭环），达 `maxIterations` / `maxHops` 后写失败 `finalReport` 正常终止。
- 真实运行"未通过"**不算 spec 报错**：结论体现在 `finalReport` 文本里，spec 只断言报告非空。

## 6. 测试策略

| 层 | 手段 | 覆盖 |
|---|---|---|
| 单元 | `agent/utils/run-options.spec.ts` | 缺 `AGENT_GOAL` → goal 为空；`AGENT_MAX_ITERATIONS/HOPS` 合法值透传；非法/缺省回落 3/25 |
| 集成（已有） | `agent/graph.spec.ts` | 闭环四条路径（stub LLM + stub runner），入口不动它 |
| 真实（手动验收） | `npm run agent -- run --goal "..."` | 端到端：探索→…→跑测→自修复；产物落盘；打印 `finalReport` |
| 安全 | `test.skip(!opts.goal)` | 宽 glob 下不误触发真实副作用 |

## 7. 验收标准

1. `npx tsc --noEmit` 退出码 0。
2. `npx playwright test agent/utils/run-options.spec.ts --workers=1 --reporter=list` 全绿。
3. `npx playwright test agent --list` 能列出 `agent/run.spec.ts`（收集无错）。
4. 未设 `AGENT_GOAL` 时，`agent/run.spec.ts` 被 skip（不产生副作用）。
5. 手动实跑 `npm run agent -- run --goal "<聚焦目标>"` 能跑完全流程并打印终态报告与产物路径。

## 8. 回滚方案

全部为**增量改动**（3 个新文件 + `cli.ts` 一处新增命令块），不改动任何既有行为。
回滚 = 删除 `agent/run.spec.ts`、`agent/utils/run-options.ts`、`agent/utils/run-options.spec.ts`，并移除 `cli.ts` 中 `run` 命令与对应 `buildEnv` 映射。`git revert <commit>` 亦可。

## 9. 已知限制 / 风险

- **目标相关性驱动的页数发散**：`hasRelevantUnknownPage` 按 `relevanceScore>0` 判定，宽泛目标（如"探索整个应用"）可能让 PageMiner 连挖很多页直至 `maxHops`。**建议用聚焦目标**（如"创建应用并校验列表出现"）。属已知"准确性延后"范畴。
- **真实副作用**：会登录真实应用、发真实 LLM 调用、在 `maf/modules/agent-generated/` 与 `routes/agent-generated/` 写文件、spawn 真实 playwright 跑生成的用例。请在明确知情下运行。
- 不触碰 `maf/` 下既有稳定代码，仅新增 `agent-generated` 子目录产物。
