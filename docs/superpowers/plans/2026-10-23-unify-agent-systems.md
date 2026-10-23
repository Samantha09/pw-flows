# 统一两套 Agent 体系（Path A+B）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 体系一（LangGraph 流水线）退役，chat 新增无人值守批量入口承接 `run` 语义；状态定义与事件定义各收敛为一套；原 maf 浏览器业务能力插件化（plugins/aisecgw），agent 核心零业务依赖。

**Architecture:** 新增独立批量入口 `agent/chat/batch.ts`，复用 main.ts 已导出的装配函数驱动 ChatRunner（goal/target 播种 → eager 登录 → 单 turn → 报告）；新增插件层 `agent/plugins/`（目录约定 + shape 校验加载器），maf 业务闭包迁入顶级 `plugins/aisecgw/` 由 env `AGENT_PLUGINS` 控制启用；体系一与 maf 残余按清单删除（state.ts、7 节点、插件闭包保留）；chat 的 `AgentEvent` 改名 `UiEvent` 消除与 lc-core 的同名冲突。

**Tech Stack:** TypeScript 严格模式 / Playwright test runner / LangChain + LangGraph（现有依赖，不新增）。

**Spec:** `docs/superpowers/specs/2026-10-23-unify-agent-systems-design.md`

## Global Constraints

- 代码注释、日志、报错、test.step 名一律中文；变量/函数/文件名英文（kebab-case）。
- 每个 TDD 循环必须先看测试失败（RED）再实现（GREEN）；Playwright runner 不做类型检查，每任务跑 `npx tsc --noEmit` 兜底。
- 测试命令统一 `npx playwright test <spec路径> --workers=1 --reporter=list`（agent 目录约定）。
- 每任务结束 commit（中文提交信息，结尾附 `Co-Authored-By: Claude Code <noreply@anthropic.com>`）。
- 不 push；不动 `maf/` 的**最终删除由本 plan Task 8 执行**（用户 2026-10-23 追加拍板，业务闭包先迁 plugins/）；git 操作仅限本分支工作区。
- 关键事实：`agent/cli.ts` 自执行 `main()`，spec 不可 import 它（纯函数须抽到 utils）；`BrowserSession` 构造已支持 `headless` 选项（browser-session.ts:45）；`buildFailureReport` 属于保留节点 debugger.node.ts，**不搬迁**。
- 插件化硬门：Task 6 完成后 `grep -rn "maf/" agent/` 必须归零（agent 核心零业务依赖，spec §3.6）。

## Review Focus

1. **turn 中途 LLM 网关错误**（turn reject）：batch 仍写 final-report（含异常说明）并以 exit 1 收束，不留空 runDir —— Task 2 测。
2. **自愈后翻绿**：chat 的 testResults 是无界 concat，早期失败残留数组中；exit 判定只看末条 `success` —— Task 2 测（残留失败 + 末条通过 → exit 0）。
3. **无 TTY 环境（管道/CI）**：batch 全程不经 readline/ink —— Task 2 以源码静态断言钉住（batch.ts 不 import repl/tui）。
4. **`--goal` 含空格/中文经 env 传递**到子进程不丢不改 —— Task 4 测。
5. **事件改名遗漏**：某处动态字符串引用 'AgentEvent'（tsc 抓不到）—— Task 6 grep 验证步骤。

---

### Task 1: final-report 公共模块搬迁（A1b）

**Files:**
- Create: `agent/utils/final-report.ts`
- Create: `agent/utils/final-report.spec.ts`
- Modify: `agent/nodes/supervisor.node.ts:37-58`（删除本地 `buildFinalReport`，改 import）

**Interfaces:**
- Consumes: `AgentState` 类型（`agent/state.ts`）；测试夹具构造方式参考 `agent/state.spec.ts`。
- Produces: `export function buildFinalReport(state: AgentState): string`（`agent/utils/final-report.ts`）——Task 2 消费。行为与 supervisor.node.ts:37-58 逐字等价（报告模板不变）。

- [ ] **Step 1: 写失败测试 `agent/utils/final-report.spec.ts`**

三个用例，夹具为最小可构造 AgentState（字段默认值参照 `agent/state.ts` 接口）：
```ts
test('全通过：末次成功时报告含通过结论与计数', ...)   // last.success=true → 含 '结果：通过'、生成路线 N 条
test('有失败：末次失败时报告含未通过结论与首条失败摘要', ...) // last.success=false, failures:[{title,message:'第一行\n第二行'}] → 含 '结果：未通过' 与 '末次失败：' + title + message 第一行
test('跳数超限：附超限提示行', ...)                    // hopCount>maxHops → 含 '跳数超限，疑似死循环'
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/utils/final-report.spec.ts --workers=1 --reporter=list`
Expected: FAIL（模块不存在，import 报错）

- [ ] **Step 3: 实现 `agent/utils/final-report.ts`**

把 supervisor.node.ts:37-58 的函数体原样搬迁（模板字符串逐字保留），加文件头中文注释说明来源与用途。

- [ ] **Step 4: 跑测试确认通过 + 回归体系一现状**

Run: `npx playwright test agent/utils/final-report.spec.ts --workers=1 --reporter=list`
Expected: PASS 3/3

- [ ] **Step 5: 改 `supervisor.node.ts` 引用公共模块**

删除本地函数，改为 `import { buildFinalReport } from '../utils/final-report';`。
Run: `npx playwright test agent/graph.spec.ts agent/run.spec.ts agent/nodes/supervisor.node.spec.ts --workers=1 --reporter=list`
Expected: 全绿（行为无变化）

- [ ] **Step 6: tsc + commit**

Run: `npx tsc --noEmit` → Expected: 0 错误（lc-core 以外也不新增）
```bash
git add agent/utils/final-report.ts agent/utils/final-report.spec.ts agent/nodes/supervisor.node.ts
git commit -m "refactor(agent): buildFinalReport 抽公共模块，为批量入口与体系一退役做准备"
```

---

### Task 2: batch.ts 批量入口（A1a / A1c / A1d）

**Files:**
- Create: `agent/chat/batch.ts`
- Create: `agent/chat/batch.spec.ts`

**Interfaces:**
- Consumes: Task 1 的 `buildFinalReport`；main.ts 导出装配函数 `parseChatEnv` / `buildRunnerOptions` / `createBrowserGate`（main.ts:33/70/98，读 main.ts:117-188 确认 ChatRunner 构造与 gate/session 接线方式）；`BrowserSession`（构造已支持 `headless`）。
- Produces:
  ```ts
  export interface BatchEnv { goal?: string; target?: string; headless: boolean; maxHops: number; runDir?: string }
  export function parseBatchEnv(env: NodeJS.ProcessEnv): BatchEnv
  // headless 默认 true（env 为 '0'/'false' 时 false）；maxHops = Number(env.AGENT_CHAT_MAX_HOPS) || 100
  export interface BatchRunOptions { goal: string; target: string; headless: boolean; maxHops: number; runDir?: string; overrides?: BatchOverrides }
  export async function runBatch(options: BatchRunOptions): Promise<number>  // 返回 exit code
  ```
  `BatchOverrides` 形态由实现按 main.ts 接线确定（至少可注入 gate/runner 工厂/session），仅供测试。
  Task 4 以子进程方式消费本入口（`npx tsx agent/chat/batch.ts`，env 契约见 spec §5.1）。

- [ ] **Step 1: 写失败测试 `agent/chat/batch.spec.ts`**

```ts
test('parseBatchEnv：缺省 headless=true、maxHops=100；goal/target 去空白后为空视为缺失', ...)
test('parseBatchEnv：AGENT_CHAT_HEADLESS=0 → false；AGENT_CHAT_MAX_HOPS=30 → 30', ...)
test('runBatch：流程顺序 goal/target 播种 → ensureBrowser → turn，全过 → exit 0 且写 final-report.md', ...)
// mock runner（overrides 注入）：state 可写、turn resolve、emit turn_finished{failed:false}、state.testResults 末条 {success:true}
// 断言：ensureBrowser 调用时 state.goal/state.targetUrl 已播种；runDir/final-report.md 存在且非空；state.finalReport 被写回
test('runBatch：ensureBrowser 失败 → exit 3，不写报告', ...)
test('runBatch：turn reject（网关错误）→ 仍写报告（含异常说明）并 exit 1', ...)
test('runBatch：末条测试失败 → exit 1；早期失败残留但末条通过 → exit 0（自愈谓词）', ...)
test('runBatch：事件订阅落 batch-events.log（JSONL，含 turn_finished）', ...)
test('静态断言：batch.ts 源码不含 "from \'./repl\'" 与 "tui/"（无 TTY 依赖，Review Focus 3）', ...)
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/batch.spec.ts --workers=1 --reporter=list`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `agent/chat/batch.ts`**

`runBatch` 按 spec §3.2 流程实现：构造 runner（`autoApprove: true`、`maxHopsPerTurn: options.maxHops`）→ 播种 `state.goal`/`state.targetUrl` → `await gate.ensureBrowser()`（catch → 写错误日志到 runDir，return 3）→ 订阅 events 落 JSONL → try `await runner.turn(goal)` catch 记 failed → `buildFinalReport(runner.state)` 写回 `state.finalReport` 并写 `<runDir>/final-report.md` + stdout 摘要 → 按 spec §5.1 谓词返回 exit code → `session.close()`（finally）。
`main()` 手动解析 `process.argv` 的 `--goal`/`--headless`（不引 commander），合并 `parseBatchEnv(process.env)`；goal/target 缺失 → 中文报错 + `process.exit(2)`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx playwright test agent/chat/batch.spec.ts --workers=1 --reporter=list`
Expected: PASS 8/8

- [ ] **Step 5: tsc + 窄域回归 + commit**

Run: `npx tsc --noEmit` → 0 错误
Run: `npx playwright test agent/chat/runner.spec.ts agent/chat/main.spec.ts --workers=1 --reporter=list` → 全绿（未动 runner/main，防装配函数签名误改）
```bash
git add agent/chat/batch.ts agent/chat/batch.spec.ts
git commit -m "feat(agent-chat): 无人值守批量入口 batch.ts——goal/target 播种、eager 登录、单 turn、终态报告与退出码"
```

---

### Task 3: plan_tests schema 清理（A1f / 决策 D6）

**Files:**
- Modify: `agent/chat/capability-tools.ts`（`plan_tests` 工具的 zod schema，约 :245）
- Test: `agent/chat/capability-tools.spec.ts`

**Interfaces:**
- Consumes: 无（独立小修）。
- Produces: `plan_tests` schema 不再声明 `goal` 参数（state.goal 是唯一来源，Task 2 已保证播种）。

- [ ] **Step 1: 写失败测试**

在 `capability-tools.spec.ts` 增：
```ts
test('plan_tests：schema 不再收 goal 参数（state.goal 为唯一来源）', ...)
// 断言 schema shape 无 goal 键；handler 调用 testPlannerNode 时未因缺 goal 参数报错
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/capability-tools.spec.ts --workers=1 --reporter=list -g "plan_tests"`
Expected: FAIL（schema 现有 goal 键 / 断言不成立）

- [ ] **Step 3: 实现**

从 `plan_tests` 的 zod schema 删除 `goal` 字段（handler 本就没消费它，无需改逻辑）。

- [ ] **Step 4: 跑测试确认通过 + 全文件回归**

Run: `npx playwright test agent/chat/capability-tools.spec.ts --workers=1 --reporter=list`
Expected: 全绿

- [ ] **Step 5: tsc + commit**

```bash
git add agent/chat/capability-tools.ts agent/chat/capability-tools.spec.ts
git commit -m "refactor(agent-chat): plan_tests 移除冗余 goal 参数——state.goal 是唯一来源"
```

---

### Task 4: cli 接线——chat --goal/--headless（A1e）

**Files:**
- Create: `agent/utils/chat-launcher.ts`
- Create: `agent/utils/chat-launcher.spec.ts`
- Modify: `agent/cli.ts`（chat 子命令加选项；`runChat` 改经 chat-launcher；约 :129-148、:299-310）

**Interfaces:**
- Consumes: Task 2 的 batch 入口（子进程 `npx tsx agent/chat/batch.ts`，env 契约 spec §5.1）。
- Produces:
  ```ts
  export interface ChatSpawnPlan { script: string; extraEnv: Record<string, string> }
  // goal 存在 → script='agent/chat/batch.ts'，extraEnv.AGENT_CHAT_GOAL=goal；否则 script='agent/chat/main.ts'
  // headless → extraEnv.AGENT_CHAT_HEADLESS='1'
  export function resolveChatSpawn(options: { goal?: string; headless?: boolean }): ChatSpawnPlan
  ```
  （`agent/utils/chat-launcher.ts`）

- [ ] **Step 1: 写失败测试 `agent/utils/chat-launcher.spec.ts`**

```ts
test('无 goal → 交互入口 main.ts，extraEnv 为空', ...)
test('有 goal（含空格与中文）→ batch.ts 且 AGENT_CHAT_GOAL 原样传递', ...)
test('headless=true → extraEnv.AGENT_CHAT_HEADLESS=1（与 goal 可叠加）', ...)
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/utils/chat-launcher.spec.ts --workers=1 --reporter=list`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 chat-launcher.ts + 改 cli.ts**

纯函数实现 `resolveChatSpawn`；cli.ts 的 chat 子命令 `.option('--goal <text>', ...)` `.option('--headless', ...)`，`runChat` 改调 `resolveChatSpawn` 决定 spawn `main.ts` 还是 `batch.ts` 并合并 extraEnv 进 `buildEnv`。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx playwright test agent/utils/chat-launcher.spec.ts --workers=1 --reporter=list`
Expected: PASS 3/3

- [ ] **Step 5: tsc + commit**

Run: `npx tsc --noEmit` → 0 错误
```bash
git add agent/utils/chat-launcher.ts agent/utils/chat-launcher.spec.ts agent/cli.ts
git commit -m "feat(agent-cli): chat 子命令支持 --goal 批量模式与 --headless，批量走 batch.ts 入口"
```

---

### Task 5: 插件契约与加载器（A+1）

**Files:**
- Create: `agent/plugins/types.ts`
- Create: `agent/plugins/loader.ts`
- Create: `agent/plugins/loader.spec.ts`

**Interfaces:**
- Consumes: LangChain `@langchain/core/tools` 的 `DynamicStructuredTool`；zod。
- Produces:
  ```ts
  // agent/plugins/types.ts —— 参考 OpenClaw definePluginEntry，见 spec §3.6
  export interface PwFlowsPluginEntry {
      id: string;
      description?: string;
      version?: string;
      configSchema?: z.ZodTypeAny;
      register(api: PwFlowsPluginApi): void;
  }
  export interface PwFlowsPluginApi {
      registerTool(tool: PluginToolFactory | DynamicStructuredTool, opts?: { name?: string }): void;
      readonly logger: AgentLogger;   // 复用 agent 现有日志类型
      readonly pluginConfig: unknown;
  }
  export type PluginToolFactory = (ctx: PluginToolContext) => DynamicStructuredTool | null | undefined;
  export interface PluginToolContext {
      browser: BrowserAccess;         // BrowserAccess 形状对齐 chat 现有 BrowserSession/gate（实现时确定最小接口：如 getPage()/ensureBrowser()）
      sessionId: string;
      runDir: string;
      config: unknown;
  }
  export function definePwFlowsPlugin(entry: PwFlowsPluginEntry): PwFlowsPluginEntry;
  // agent/plugins/loader.ts
  export interface PluginManifest { id: string; enabledByDefault?: boolean }   // pwflows.plugin.json 的 v1 形态
  export interface LoadPluginsOptions { rootDir?: string; enableEnv?: string[] }  // enableEnv 缺省读 process.env.AGENT_PLUGINS（逗号分隔）
  export async function loadPlugins(opts?: LoadPluginsOptions): Promise<LoadedPlugins>
  export interface LoadedPlugins { plugins: PwFlowsPluginEntry[]; warnings: string[] }
  export async function resolvePluginTools(loaded: LoadedPlugins, ctx: PluginToolContext, filter?: { allowlist?: string[]; denylist?: string[] }): Promise<DynamicStructuredTool[]>
  ```
  Task 6 消费全部上述导出。

- [ ] **Step 1: 写失败测试 `agent/plugins/loader.spec.ts`**

```ts
// 夹具：os.tmpdir() 下建临时插件目录（afterEach 清理）
// alpha/pwflows.plugin.json {id:'alpha'} + alpha/index.ts 默认导出 definePwFlowsPlugin({id:'alpha', register(api){ api.registerTool(() => toolA); api.registerTool(() => null); }})
// beta 同上（enabledByDefault: false，工具 toolB）；gamma 清单缺 id（非法）
test('loadPlugins：默认加载全部插件，register(api) 注册项被捕获，工厂返回 null 被跳过', ...)
test('loadPlugins：enabledByDefault=false 的插件被跳过；AGENT_PLUGINS 名单可强制启用/禁用', ...)
test('loadPlugins：清单非法的目录记 warning 跳过，不 crash', ...)
test('resolvePluginTools：调用工厂并注入 ctx，产出 DynamicStructuredTool 数组；allowlist/denylist 过滤', ...)
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/plugins/loader.spec.ts --workers=1 --reporter=list`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 types.ts + loader.ts**

loader 要点：读 `plugins/*/pwflows.plugin.json` → `id` + `enabledByDefault`（缺省 true）过滤，`AGENT_PLUGINS` env 名单最高优先级 → 动态 `await import(pathToFileURL(index.ts).href)` → `unwrapDefault` 取定义 → shape 校验（id 非空、register 为函数）→ 构造 api 捕获 registerTool → 收集工厂。`resolvePluginTools` 调工厂（捕获异常 → warning + 跳过），filter 按工具名过滤。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx playwright test agent/plugins/loader.spec.ts --workers=1 --reporter=list`
Expected: PASS 4/4

- [ ] **Step 5: tsc + commit**

Run: `npx tsc --noEmit` → 0 错误
```bash
git add agent/plugins/
git commit -m "feat(agent-plugins): definePwFlowsPlugin 契约与目录约定加载器——参考 OpenClaw 插件设计，工具产出 LangChain DynamicStructuredTool"
```

---

### Task 6: maf 业务闭包迁移 plugins/aisecgw（A+2）

**Files:**
- Create: `plugins/aisecgw/`（迁入 maf/modules/ 全部 5 个子目录、maf/data/ 闭包内 mock、maf/utils/send-traffic.ts）
- Move: `agent/tools/ops.tools.ts` + spec → `plugins/aisecgw/ops.tools.ts` + spec
- Create: `plugins/aisecgw/pwflows.plugin.json`、`plugins/aisecgw/index.ts`
- Modify: `agent/chat/ops-tools.ts`（去掉业务工具静态 import，改由装配注入）
- Modify: `agent/chat/main.ts`、`agent/chat/batch.ts`（装配时 loadPlugins + resolvePluginTools 合并进工具集）

**Interfaces:**
- Consumes: Task 5 全部导出。
- Produces: `plugins/aisecgw/index.ts` 默认导出 `definePwFlowsPlugin({ id: 'aisecgw-ops', register(api) { ... } })`，
  业务工具以工厂形式注册（工厂从 `PluginToolContext.browser` 取页面句柄）；`agent` 核心此后零 maf 依赖。

- [ ] **Step 1: RED——写接线失败测试**

`agent/chat/ops-tools.spec.ts` 增：
```ts
test('业务工具经插件注入：loadPlugins + resolvePluginTools 产出的建应用工具进入工具表', ...)
```
Run: `npx playwright test agent/chat/ops-tools.spec.ts --workers=1 --reporter=list -g "插件注入"`
Expected: FAIL（注入路径不存在）

- [ ] **Step 2: 迁移文件**

移动 maf/modules/{_shared,application,strategy-template,access-control,traffic}、maf/data/{strategy-template-access-control,basic-protection}.mock.ts（以 tsc 传递闭包报错为准补齐）、maf/utils/send-traffic.ts → `plugins/aisecgw/`；`agent/tools/ops.tools.ts`+spec → `plugins/aisecgw/`；全量改 import 路径。

- [ ] **Step 3: 插件注册 + 接线 GREEN**

`plugins/aisecgw/index.ts` 组装插件（业务工具改工厂形态，ctx.browser 取句柄）；`agent/chat/ops-tools.ts` 去静态 import；main.ts/batch.ts 装配处接线。

- [ ] **Step 4: 验证（含硬门）**

Run: `npx playwright test agent/chat/ops-tools.spec.ts plugins/aisecgw/ops.tools.spec.ts --workers=1 --reporter=list` → 全绿
Run: `npx tsc --noEmit` → 0 错误
Run: `grep -rn "maf/" agent/` → **零输出（硬门）**

- [ ] **Step 5: 窄域回归 + commit**

Run: `npx playwright test agent/chat --workers=1 --reporter=list` → 全绿
```bash
git add agent/chat plugins agent/tools
git commit -m "refactor(agent): maf 业务闭包迁入 plugins/aisecgw 插件——agent 核心零业务依赖"
```

---

### Task 7: A2 退役删除 + B1 状态收尾 + 架构文档更新

**Files:**
- Delete: `agent/graph.ts`、`agent/index.ts`、`agent/run.spec.ts`、`agent/graph.spec.ts`、`agent/nodes/supervisor.node.ts`、`agent/nodes/supervisor.node.spec.ts`、`agent/utils/run-options.ts`
- Modify: `agent/cli.ts`（删 `COMMANDS.run` 与 run 子命令 handler）
- Modify: `agent/state.ts`（头部注释：定位为领域状态唯一类型定义，无通道语义）
- Modify: `agent/chat/state.ts`（`DOMAIN_STATE_KEYS` 注释：缝合清单唯一来源）
- Modify: `docs/agent-architecture.md`（§1/§2/§5/§7 重写为 chat 唯一体系 + 批量入口 + plugins 层）

**Interfaces:**
- Consumes: Task 2（批量入口已可用，删除后 `run` 语义有着落）。
- Produces: 无新接口。删除后全仓 channel 定义唯一（`ChatStateAnnotation`）。

- [ ] **Step 1: 删除文件与 cli run 命令**

`git rm` 上述 7 个文件；cli.ts 删除 `COMMANDS.run`（:43 附近）与 run 子命令的 `addCommonOptions(program.command('run')...)` action 块（:285-297 附近）。

- [ ] **Step 2: tsc 验证零残留引用**

Run: `npx tsc --noEmit`
Expected: 0 错误。若有残留 import（如某 spec import 了 run-options 或 graph），一并清理后重跑。

- [ ] **Step 3: 全量 agent 测试回归**

Run: `npx playwright test agent --workers=1 --reporter=list`
Expected: 全绿（删除的 spec 不再存在；保留节点 spec 不受影响）。输出重定向到文件读尾部。

- [ ] **Step 4: B1 注释收尾**

`agent/state.ts` 头部加注释：本文件是领域状态**唯一类型定义**；channel 定义的唯一家在 `agent/chat/state.ts`（ChatStateAnnotation），本文件不含任何通道语义。
`agent/chat/state.ts` 的 `DOMAIN_STATE_KEYS` 处加注释：runner 闭包状态 ↔ 图通道缝合清单的唯一来源。
Run: `npx tsc --noEmit` → 0 错误

- [ ] **Step 5: 更新 `docs/agent-architecture.md`**

§1 总览去掉体系一目录行；§2 整节替换为「已退役：批量入口承接 run 语义」小节（含 batch.ts 流程图与 exit code 表）；新增 plugins 插件层小节（definePwFlowsPlugin + 清单 + 加载器）；§5 改为单一状态定义说明；§7 删除已解决的技术债 1、3 条（2 随 Task 9 解决、4/5 保留）。

- [ ] **Step 6: commit**

```bash
git add -A agent/graph.ts agent/index.ts agent/run.spec.ts agent/graph.spec.ts agent/nodes/supervisor.node.ts agent/nodes/supervisor.node.spec.ts agent/utils/run-options.ts agent/cli.ts agent/state.ts agent/chat/state.ts docs/agent-architecture.md
git commit -m "refactor(agent): 退役体系一 LangGraph 流水线——chat 成为唯一体系，批量入口承接 run 语义"
```

---

### Task 8: maf 删除 + .gitignore 清理（A+3）

**Files:**
- Delete: `maf/`（整个目录：Task 6 迁移后剩余的 routes/raw/config/data/utils 与全部 spec）
- Modify: `.gitignore`（移除 `maf/config/.prepared-state.json`、`maf/config/app-interfaces.json` 条目；discovered-interfaces 产物改落 `.agent-output/app-interfaces.json`）

**Interfaces:**
- Consumes: Task 6（业务闭包已迁出，`grep maf/ agent/` 归零已验证）。
- Produces: 无。仓库此后 = agent 核心 + plugins 业务插件。

- [ ] **Step 1: discovered-interfaces 产物路径改隐藏目录**

grep `app-interfaces` 找到读写方（agent/scan-ops 相关），路径改 `.agent-output/app-interfaces.json`；改相应 spec 断言（RED→GREEN）。

- [ ] **Step 2: 删除 maf 并验证**

`rm -rf maf`（用户要求不 commit；git 历史可随时找回）。
Run: `npx tsc --noEmit` → 0 错误
Run: `npx playwright test agent plugins --workers=1 --reporter=list` → 全绿
Run: `grep -rn "from '.*maf\|from \".*maf" agent/ plugins/ fixtures.ts` → 零输出

- [ ] **Step 3: .gitignore 清理 + commit**

```bash
git add .gitignore
git commit -m "chore(agent): 删除 maf 测试套件残余——仓库收敛为 agent 核心 + 业务插件层"
```

---

### Task 9: B2 事件收敛——chat AgentEvent → UiEvent

**Files:**
- Modify: `agent/chat/events.ts`、`agent/chat/view-state.ts`、`agent/chat/repl.ts`、`agent/chat/runner.ts`、`agent/chat/agents/supervisor.ts`、`agent/chat/agents/explore.agent.ts`、`agent/chat/tui/run-tui.ts`（+ 对应 spec：`events.spec.ts`、`view-state.spec.ts`、`runner.spec.ts` :1341 起段落、`agents/explore.spec.ts` :181 内联 import、`tui/run-tui.spec.ts`）

**Interfaces:**
- Consumes: 无。
- Produces: chat 侧事件类型唯一名 `UiEvent`（events.ts），`reduceUiEvent`（view-state.ts）；lc-core 的 `AgentEvent` 不动，全仓该名归其独占。

- [ ] **Step 1: RED——改定义侧，看编译器报错清单**

`events.ts`：`AgentEvent` → `UiEvent`（类型、EventBus emit/subscribe/snapshot 签名、summarize/formatRecentEvents 参数，约 :10-84）。
`view-state.ts`：import 改 `UiEvent`，`reduceAgentEvent` → `reduceUiEvent`。
两文件对应 spec 同步改 import 名。
Run: `npx tsc --noEmit`
Expected: 报错清单 = 其余 8 个文件的全部引用点（这就是 RED：改名未完成）

- [ ] **Step 2: GREEN——按依赖序改消费方**

`runner.ts` → `repl.ts` → `agents/supervisor.ts` → `agents/explore.agent.ts` → `tui/run-tui.ts`，剩余 spec（`runner.spec.ts`、`agents/explore.spec.ts`、`tui/run-tui.spec.ts`）同批改。
Run: `npx tsc --noEmit`
Expected: 0 错误

- [ ] **Step 3: 全量回归 + 改名完整性 grep**

Run: `npx playwright test agent/chat --workers=1 --reporter=list`
Expected: 全绿（断言内容不变，纯改名）
Run: `grep -rn "AgentEvent" agent/chat`
Expected: 无输出
Run: `grep -rn "reduceAgentEvent" agent/`
Expected: 无输出（Review Focus 5）

- [ ] **Step 4: commit**

```bash
git add agent/chat
git commit -m "refactor(agent-chat): AgentEvent 改名 UiEvent——消除与 lc-core 事件协议的同名冲突"
```

---

## 回滚

每任务独立 commit，任何一步 `git revert <commit>` 即回滚。Task 5（删除）排在 Task 2（批量入口）之后：即使 revert Task 5，`run` 语义仍由批量入口承接，中间态始终可用。Task 6 纯改名，revert 无副作用。
