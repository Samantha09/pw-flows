# 统一两套 Agent 体系：体系一退役 + 状态/事件收敛（Path A + Path B）

> 设计 spec，2026-10-23。输入：`docs/agent-architecture.md` §7 技术债清单、
> 「两套体系能统一吗」三路径分析（用户已拍板：**先做 A+B，之后另立 plan 做 C**）。
> 本文档经用户审核通过后，再按 `superpowers:writing-plans` 编写实施 plan。

## 1. 背景与动机

`agent/` 内并存两套体系：

- **体系一**（`graph.ts` + `index.ts` + `nodes/` 8 节点）：LangGraph 状态机流水线，
  固定链确定性路由，唯一生产入口是 CLI `run` 子命令（`agent/run.spec.ts` → `runAgent`）。
- **体系二**（`chat/`）：对话式 Agent，TUI/REPL 交互，**当前实际使用的主力体系**，
  explore 子 Agent 直接复用体系一的 3 个节点，capability-tools 复用 7 个。

经三路调查（调用面 / 批量就绪度 / 状态事件收敛面，证据见 §9），确认：

1. 体系一的生产活路只有 `run` 一条；其余 cli 命令（pipeline/generate/record/scan-ops/init）与体系一图零耦合。
2. chat runner 已完全可编程驱动（`runner.turn()` Promise 即结束信号、事件总线、装配函数与 UI 解耦），
   实现「无人值守批量模式」的缺口是明确、有限的 7 项。
3. 体系一图 channel 定义（`graph.ts:17-36`）已落后于 `AgentState` 接口（缺 `errors`、`targetUrl` 两通道），
   是两套状态定义的分叉点；事件侧两套同名 `AgentEvent` 仅类型名冲突，无文件同时 import 两者。

**统一后的目标形态**：chat 成为唯一体系；CLI `run` 语义由 chat 的批量模式承接；
状态定义单一（`AgentState` 类型 + `ChatStateAnnotation` 通道，无第二份 channel 定义）；
全仓只有一个 `AgentEvent`（lc-core，对齐 OpenClaw 契约原名）。

## 2. 目标 / 非目标 / 反目标

### 2.1 目标

- **A1** 新增 chat 批量入口：一条命令 + 一个 goal，无人值守跑完「规划 → 编码 → 测试」全链，
  产出与体系一 `run` 等价的终态报告，exit code 正确。
- **A2** 退役体系一：删除 `graph.ts`、`index.ts`、`run.spec.ts`、`graph.spec.ts`、
  `supervisor.node.ts`（+spec）、cli `run` 子命令与 `run-options.ts`；
  保留 `state.ts`（chat 类型源）与 7 个复用节点。
- **B1** 状态收敛：删除后唯一通道定义为 `ChatStateAnnotation`；`AgentState` 接口定位明确为
  「领域状态唯一类型定义」；`DOMAIN_STATE_KEYS` 成为缝合清单的唯一来源。
- **B2** 事件收敛：chat 侧 `AgentEvent` 改名 `UiEvent`（连同 `reduceAgentEvent` → `reduceUiEvent`），
  消除与 lc-core 的同名冲突。

### 2.2 非目标

- **不动 langgraph 循环本身**（createSupervisor 编排、createReactAgent worker、explore StateGraph）——那是 Path C。
- 不重构 `runner.ts`（787 行五职一身）——仅做批量入口必需的最小适配。
- 不改 TUI/REPL 交互形态（批量入口是纯新增旁路，不侵入现有交互路径）。
- 不动 lc-core 任何代码（仅消费其类型名「AgentEvent」的独占性）。

> 2026-10-23 用户追加（工作区清理时拍板）：**原 maf 的浏览器业务操作能力要插件化**——
> agent 核心与业务无关，业务能力以插件挂接。由此新增 Path A+（§3.6）。

### 2.3 反目标

- 批量模式不得引入任何 stdin 交互（体系一语义：跑完自退，不以任何方式等待人工输入）。
- 不得削弱 chat 现有交互模式的行为（TUI/REPL 照常工作）。
- 不得在 Plan 未获审核前动 `maf/` 或任何稳定代码。

## 3. Path A 设计：体系一退役，chat 承接批量入口

### 3.1 批量入口形态

新增独立入口 **`agent/chat/batch.ts`**（`main()` 可直接 `npx tsx agent/chat/batch.ts --goal "..."`），
**不**在 `main.ts` 里加分支——理由：装配函数（`buildRunnerOptions` / `createBrowserGate` 等）
在 `main.ts:70-114` 已全部导出且与 UI 解耦，batch.ts 直接复用，两个入口互不干扰。

CLI 接线：`agent/cli.ts` 的 `chat` 子命令加 `--goal <text>` 选项（存在即批量模式，
spawn `agent/chat/batch.ts` 并透传 `AGENT_CHAT_GOAL`）；同时加 `--headless` → `AGENT_CHAT_HEADLESS`。

### 3.2 批量执行流程

```
parse env（goal 必填，缺即报错退出码 2；target 同理，见下）
→ loadChatEnv + createChatModel + BrowserSession(headless) + createBrowserGate + buildRunnerOptions
→ runner.state.goal = goal            # goal 播种（现状 chat 无人写，plan_tests 读到空串）
→ runner.state.targetUrl = target     # target 播种：来自 AGENT_TARGET（cli --target 通用选项已透传该 env）
→ autoApprove = true                  # 批量模式隐含，对齐体系一「无确认门」语义
→ await ensureBrowser()               # eager 登录，失败即退出码 3（对齐体系一「登录失败即中止」）
→ 订阅 runner.events（落运行日志到 <runDir>/batch-events.log）
→ await runner.turn(goal)             # Promise resolve 即一轮结束（含自愈/中断续跑）
→ assembleFinalReport(runner.state)   # 抽出体系一的 buildFinalReport 到公共处
→ 写 <runDir>/final-report.md + stdout 摘要
→ 按结果 exit code（判定谓词见 §5.1）
→ session.close()
```

**target 输入契约**（builder-check 阻塞项的裁决）：批量模式的站点 URL 唯一来源是
`AGENT_TARGET` env（cli 的 `--target` 通用选项已映射到它），batch.ts 播种进
`runner.state.targetUrl` 后再 eager 登录；缺失即 exit 2。goal 内的 URL 文本不做
正则预提取（YAGNI；需要时人工加 `--target`）。

**maxHops 默认值**：批量模式单 turn 跑全链，默认 25（`AGENT_CHAT_MAX_HOPS` 未设置时）不够。
批量入口缺省按 **100** 取值（环境变量仍优先）。单 turn 驱动，不做多 turn 编排（与体系一
「一轮跑到底」语义一致，YAGNI）。

**已接受的差异（自愈预算）**：体系一外层自修复循环上限 maxIterations=3；chat 的
`MAX_SELF_REPAIR=2` 是 per-turn 预算，批量单 turn 耗尽后 turn 正常 resolve（failed=false），
由 §5.1 的 exit 1 谓词兜底（末次测试失败 → exit 1）。即**不承接第三轮自修复**——D3 拍板
单 turn 的既定代价，失败由人工/上层重跑，不在本 plan 补多 turn 编排。

### 3.3 报告组装

体系一的 `buildFinalReport`（`agent/nodes/supervisor.node.ts:37`）抽到公共模块
**`agent/utils/final-report.ts`**（体系一退役后 supervisor.node.ts 即删，逻辑必须先行搬迁）。
注意：`buildFailureReport` 属于 `debugger.node.ts:23`，而该节点在保留名单内，**不搬迁**。
batch.ts 在 turn 结束后读 `runner.state`
（generatedRoutes/generatedSpecs/testResults/pendingFixes/errors）组装终态报告。
报告格式沿用体系一现有文本模板，不重新设计。

**顺带修复**：`capability-tools.ts` 的 `plan_tests` 工具收 `goal` 参数但 make() 静默丢弃
（`test-planner.node.ts:30-31` 读的是 `state.goal`）——batch 播种 goal 后即天然修复，
无需改 capability-tools（节点读 state.goal）。**决定**：不修 capability-tools 的 args.goal 丢弃
（该参数本就冗余，state.goal 是唯一来源），仅在 schema 中移除该参数避免误导。
——这条有争议，列为 §8 决策点 D6。

### 3.4 headless 与登录

- `BrowserSession`（`browser-session.ts:42` 默认 `headless: false`）构造参数已支持 headless；
  `batch.ts` 读 `AGENT_CHAT_HEADLESS`（默认 true）。交互入口（main.ts）**不**加此开关
  （YAGNI：唯一消费者是批量入口），避免无测试覆盖的配置胶水温出 main.ts。
- eager 登录：`batch.ts` 在 turn 前 `await ensureBrowser()`，失败 exit code 3。
  交互入口维持现状（懒连接），不受影响。

### 3.5 退役清单（A2）

| 删除 | 说明 |
|---|---|
| `agent/graph.ts` | 体系一 StateGraph + 18 通道定义（分叉点本身） |
| `agent/index.ts` | `runAgent()` 唯一生产调用方是 run.spec.ts |
| `agent/run.spec.ts` | 体系一唯一 e2e 入口 spec |
| `agent/graph.spec.ts` | 体系一图路由 spec |
| `agent/nodes/supervisor.node.ts` + spec | 唯一体系一独占节点；`buildFinalReport` 先搬迁（§3.3） |
| `agent/cli.ts` 的 `run` 子命令 + `agent/utils/run-options.ts` | CLI 层清理 |

**同步更新 `docs/agent-architecture.md`**（§1 总览、§2 体系一整节、§5 状态关系、§7 技术债
1/3 条）：体系一退役后该文档对两套体系的描述会过期，随 A2 同一 commit 重写为
「chat 唯一体系 + 批量入口」的新结构。

**保留确认**：`agent/state.ts`（chat 的 9 个领域类型来源）、其余 7 个节点
（chat capability-tools / explore.agent 在用）、`resolve-node-model`。
注意：`buildAgentGraph` / `runAgent` 在 chat 体系有同名符号（`chat/agents/supervisor.ts:73`），
全局搜索按文件路径区分。

**删除顺序**：先落 A1（批量入口可用、报告等价）→ 再删 A2。中间态始终可用。

### 3.6 Path A+：业务操作插件化与 maf 处置（2026-10-23 用户追加）

**动机**：agent 核心应与业务无关。现状唯一耦合点：`agent/tools/ops.tools.ts` 静态 import
`maf/modules/{application,strategy-template,access-control,traffic,_shared}` 等 81 个文件的
传递闭包（建应用/建模板/访问控制/流量等业务操作工具）。用户要求：maf 目录删除，
其浏览器业务能力**插件化**——可启用、可缺席、可替换。

**插件契约**（`agent/plugins/types.ts`，参考 OpenClaw `definePluginEntry` + 注入式注册面，
调研证据见本节末）：
```ts
/** 插件入口定义：插件默认导出 definePwFlowsPlugin(entry) 的结果（镜像 OpenClaw definePluginEntry） */
export interface PwFlowsPluginEntry {
    id: string;                        // 唯一标识，如 'aisecgw-ops'
    description?: string;
    version?: string;
    /** 插件配置 schema（zod）；宿主据此校验插件级配置 */
    configSchema?: z.ZodTypeAny;
    /** 主注册钩子：宿主注入 api，插件通过 api.registerTool(...) 声明贡献 */
    register(api: PwFlowsPluginApi): void;
}

/** 宿主注入的注册面（极简版 OpenClawPluginApi：只保留 registerTool/logger/pluginConfig） */
export interface PwFlowsPluginApi {
    registerTool(tool: PluginToolFactory | DynamicStructuredTool, opts?: { name?: string }): void;
    readonly logger: AgentLogger;
    readonly pluginConfig: unknown;    // 按 configSchema 校验后的插件配置
}

/** 工具工厂：每次构建 agent 工具列表时由宿主调用，ctx 注入受信运行时上下文
 *  （浏览器句柄/会话身份/插件配置/runDir）——浏览器类业务工具的运行时依赖
 *  不序列化进 LLM 参数，由工厂注入（借鉴 OpenClawPluginToolFactory，D9） */
export type PluginToolFactory = (ctx: PluginToolContext) => DynamicStructuredTool | null | undefined;

export interface PluginToolContext {
    /** 浏览器会话访问（插件工具执行 Playwright 操作的入口，形状对齐 chat 现有 BrowserSession/gate） */
    browser: BrowserAccess;
    sessionId: string;
    runDir: string;
    config: unknown;
}
```

**工具形态 = LangChain 原生**（用户明确要求用 LangChain 框架能力完成设计）：插件工厂产出
[`DynamicStructuredTool`](https://js.langchain.com)（zod schema + func），与 capability/system
工具合并后**直接**进 supervisor/createReactAgent 的 tools 数组，零转换层。参数 schema 选
**zod**（全仓现状；与 agent-core 移植仓库 design.md 的 ToolDescriptor 方向一致。记录分歧：
OpenClaw 原版用 TypeBox，本仓库不引第二套 schema 库）。

**清单与运行时分离**（借鉴 OpenClaw `openclaw.plugin.json`，收窄实现）：每个插件目录含
`pwflows.plugin.json`（v1 仅 `id` + `enabledByDefault` 两个字段）。宿主启动时**只读清单**
决定加载哪些插件（关掉的插件不执行其代码）；`AGENT_PLUGINS` env（逗号分隔）为最高优先级
开关（D7）。注册模式（OpenClaw 的 PluginRegistrationMode full/discovery/...）v1 不实现多模式，
只跑 full 等价路径——tools 收集在装配时完成，浏览器重资源延迟到工具首次执行（YAGNI）。

**加载器**（`agent/plugins/loader.ts`）：
- 扫描 `plugins/` 一级子目录的 `pwflows.plugin.json` → 按清单 enabledByDefault / `AGENT_PLUGINS`
  过滤 → 动态 import 其 `index.ts` → `register(api)` 捕获注册项 → 收集工厂与工具；
- `rootDir` 可注入（测试用临时夹具插件目录）；清单缺失/非法、entry shape 不合法 → 记日志跳过，不 crash；
- `resolvePluginTools(ctx, { allowlist?, denylist? })` 在装配时调用工厂产出最终 `DynamicStructuredTool[]`。

**调研证据（OpenClaw，2026-10-23）**：`src/plugins/types.ts:2367`（OpenClawPluginDefinition，
register/activate 钩子）；`src/plugin-sdk/plugin-entry.ts:255`（definePluginEntry）；
`src/plugins/manifest.ts:297`（PluginManifest 清单）；`tool-types.ts:15-59`（工具工厂 +
受信 ctx：config/workspaceDir/sessionId/fsPolicy…）；`tools.ts:1064`（resolvePluginTools +
allowlist/denylist）；`enable.ts:24`（enabledByDefault/allow/deny 开关）；加载用 jiti 动态 import +
LRU（本仓库用原生 `import()` + `pathToFileURL` 即可，不引 jiti）。agent-core 移植仓库
`docs/design.md:182` 规划「模块 6 plugin 层把 pw-flows 业务功能封装为插件」——本方案即该
规划的落地，且落在 LangChain 工具形态上。

**迁移**：`maf/modules/`（全部 5 个）、`maf/data/`（ops.tools 传递闭包用到的 mock，及其实际传递依赖）、`maf/utils/send-traffic.ts` 迁入 **`plugins/aisecgw/`**（文件内容不变，仅改 import 路径）；`agent/tools/ops.tools.ts` 整体改造为 `plugins/aisecgw/ops.tools.ts`（插件注册模块）。
接线：`agent/chat/ops-tools.ts` 去掉对业务工具的静态 import，改由 main.ts/batch.ts 装配时
`loadPlugins()` 注入合并；capability/system/browser 工具保持核心不动。
验收硬门：**`grep -rn "maf/" agent/` 归零**（agent 核心零业务依赖）。

**删除**：maf 其余全部（`routes/` 测试用例本体、`raw/`、spec、`data/` 与 `utils/` 剩余、
`config/` 运行时产物改落 `.agent-output/`）。`.gitignore` 同步清理 maf 条目。
CLAUDE.md §8 的路线设计规范保留（仍约束 agent 生成测试的设计），其中对 maf 路径的
引用视为历史叙述。

## 4. Path B 设计：状态与事件收敛

### 4.1 B1 状态收敛

A2 删完 `graph.ts` 后，全仓 channel 定义只剩 `ChatStateAnnotation`（`chat/state.ts`），
「两套状态定义」的核心矛盾自然消解。剩余收尾：

1. `AgentState` 接口（`agent/state.ts`）定位明确为**领域状态唯一类型定义**，注释说明
   「channel 定义的唯一家在 chat/state.ts；本文件只定义类型，不再有任何通道语义」。
2. `DOMAIN_STATE_KEYS`（`chat/state.ts:89-110`，20 键）保持现状，注释明确其为
   「runner 闭包状态 ↔ 图通道」缝合清单的唯一来源。
3. `finalReport` 通道在 chat 无写入者的问题随 §3.3 解决：batch.ts 在 turn 结束后显式
   `runner.state.finalReport = report`（runner 的 syncDomain 会把它播种回图，下轮 supervisor 可见）。
   交互模式下 finalReport 通道继续闲置（无害）。

**不做**：从 annotation 自动生成 DOMAIN_STATE_KEYS（YAGNI，20 键手工列表足够稳定）。

### 4.2 B2 事件收敛：chat `AgentEvent` → `UiEvent`

- 改名：`agent/chat/events.ts` 的 `AgentEvent` → `UiEvent`；`reduceAgentEvent` → `reduceUiEvent`。
- 理由：chat 事件是 UI 通知词汇表（9 种 kind），`UiEvent` 名实相符；
  lc-core 的 `AgentEvent` 是 OpenClaw agent-core 契约的 9 种事件协议（type 判别），
  复刻保真要求保留原名。**决定：改 chat 侧，lc-core 零改动**——列为 §8 决策点 D5。
- 影响面（调查证据）：10 个源文件（events/view-state/repl/runner/supervisor/explore.agent/tui 等）
  + 5 个 spec。纯改名，`kind` 判别字段与事件结构不变，逐文件编译器驱动替换。

## 5. 接口与输入输出

### 5.1 batch.ts 入口

```
npx tsx agent/chat/batch.ts --goal "<目标描述>" [--headless]
环境变量：AGENT_CHAT_GOAL / AGENT_TARGET（必填）/ AGENT_CHAT_HEADLESS / AGENT_CHAT_MAX_HOPS / AGENT_RUN_DIR / 既有 chat 全部变量
退出码：0 成功；1 失败（判定谓词见下）；2 参数/env 缺失（goal 或 target）；3 eager 登录失败
产物：<runDir>/final-report.md、<runDir>/batch-events.log（runDir 可用 AGENT_RUN_DIR 钉死）

**exit 1 判定谓词**（精确语义，与搬迁的 buildFinalReport 一致——按**末次**结果判定）：
`turnFinishedFailed === true`（turn 抛错/显式失败）**或** `const last = state.testResults.at(-1)`
不存在**或** `last.success === false`。自愈后翻绿的历史失败不计（chat 的 testResults 通道
是无界 concat，早期失败会残留数组里，判定只看末条）。testResults 为空视为未通过 → exit 1。
```

### 5.2 final-report.ts 公共模块

```ts
export function buildFinalReport(state: AgentState): string;
```
从 supervisor.node.ts 原样搬迁（含三态测试覆盖：全通过 / 有失败 / 跳数超限），无行为变更。

### 5.3 cli.ts 变更

`chat` 子命令新增 `--goal <text>`、`--headless` 选项 → 透传环境变量；
删除 `run` 子命令（`COMMANDS.run` 及其 handler）。

## 6. 错误处理

- goal 缺失 / env 不完整：启动前 fail-fast（exit 2），对齐体系一 run.spec.ts 的行为。
- eager 登录失败：exit 3，打印登录错误详情；不做软失败（体系一语义）。
- turn 内工具失败：沿用 chat 现有自愈（MAX_SELF_REPAIR / MAX_TRANSIENT_RETRY），
  batch.ts 只消费最终 `turn_finished { failed }`，不介入中间过程。
- turn reject（未捕获异常）：catch 后 exit 1，日志落 runDir。

## 7. 测试策略

全部 TDD（RED → GREEN）；Playwright runner 不做类型检查，每任务跑 `npx tsc --noEmit` 兜底。

| 任务 | 测试 |
|---|---|
| A1a 批量入口骨架 | `batch.spec.ts`：mock runner/gate，断言流程顺序（goal 播种 → eager 登录 → turn → 报告 → exit code） |
| A1b final-report 搬迁 | `agent/utils/final-report.spec.ts` 新建：全通过 / 有失败（含末次失败行）/ 跳数超限三态 |
| A1c goal 播种 + maxHops 默认 | batch.spec.ts 增补：state.goal 被写入；MAX_HOPS 缺省 100 |
| A1d headless + eager 登录 | browser-session 构造参数用例；ensureBrowser 失败 → exit 3 |
| A1e cli 接线 | `agent/utils/chat-launcher.spec.ts` 新建：--goal/--headless 的 spawn 目标与 env 映射（cli.ts 自执行 main() 不可 import，纯函数抽到 utils）；`run` 子命令移除 |
| A1f plan_tests schema 清理 | `capability-tools.spec.ts`：schema 不再声明 goal 参数（D6） |
| A+1 插件契约与加载器 | `agent/plugins/loader.spec.ts`：临时夹具插件目录——definePluginEntry 注册捕获、工具工厂 ctx 注入、清单 enabledByDefault + `AGENT_PLUGINS` 过滤、工厂返回 null 跳过、shape 非法记日志跳过、rootDir 注入（D7/D9） |
| A+2 maf 闭包迁移插件化 | 硬门：`grep -rn "maf/" agent/` 归零；插件产出的工具为 `DynamicStructuredTool` 实例（instanceof 断言）并可并入 supervisor tools；`agent/chat` 全量 spec 绿 |
| A+3 maf 删除 | tsc 0 错误 + agent 全量 spec 绿 + .gitignore 无 maf 残留条目 |
| A2 退役 | 删除文件后 `tsc --noEmit` 0 错误 + 全量 spec 绿（窄域：`npx playwright test agent --workers=1 --reporter=list`） |
| B1 状态收尾 | state.ts / chat/state.ts 注释与契约；不新增行为测试 |
| B2 事件改名 | 编译器 + 现有 5 个 spec 全绿即证；不改断言内容 |

**验收标准**：
1. `npx tsx agent/chat/batch.ts --goal "<真实目标>"`（或 cli `chat --goal`）无人值守跑完，
   产出非空 `final-report.md`，exit code 符合 §5.1。
2. 体系一文件全部删除，`tsc --noEmit` 0 错误，agent 相关 spec 全绿。
3. 全仓 grep `AgentEvent` 仅剩 lc-core 一处定义与其消费方；chat 侧为 `UiEvent`。
4. `DOMAIN_STATE_KEYS` 是唯一缝合清单；`agent/state.ts` 无任何通道语义残留。
5. TUI/REPL 交互模式回归：手动起一次 TUI 确认无恙（或 runner.spec/tui spec 全绿）。

## 8. 决策点（实施中按此执行，异议在实施前提出）

| # | 决策 | 理由 |
|---|---|---|
| D1 | 批量入口独立成 `agent/chat/batch.ts`，不在 main.ts 加分支 | 装配函数已导出且与 UI 解耦；两入口零干扰 |
| D2 | 批量模式 autoApprove 恒 true | 对齐体系一「无确认门」语义；批量语义不允许 stdin |
| D3 | MAX_HOPS 批量缺省 100，单 turn 驱动 | 全链 hops 远超 25；不做多 turn 编排（YAGNI） |
| D4 | eager 登录 + exit 3 | 对齐体系一「登录失败即中止」，不做软失败 |
| D5 | 改 chat 侧名为 UiEvent，lc-core 保留 AgentEvent | chat 事件实为 UI 通知；lc-core 对齐 OpenClaw 契约原名 |
| D6 | 不移栽 plan_tests 的 args.goal，仅从 schema 移除该冗余参数 | state.goal 是唯一来源（batch 播种后），参数本就无人消费 |
| D7 | 插件 = `definePwFlowsPlugin` 入口 + `pwflows.plugin.json` 清单（v1 仅 id/enabledByDefault）；`AGENT_PLUGINS` env 最高优先级开关，缺省按清单 | 镜像 OpenClaw definePluginEntry/manifest；清单免执行代码即可开关；不引 jiti/TypeBox（D8 记录） |
| D8 | 插件工具产出 LangChain `DynamicStructuredTool`（zod），直接并入 supervisor tools，零转换层；schema 库坚持 zod 不引 TypeBox | 用户要求基于 LangChain 框架能力设计；全仓与 agent-core design.md 均 zod；OpenClaw 的 TypeBox 分歧记录在案 |
| D9 | 工具用**工厂 + 受信 ctx**（browser/sessionId/runDir/config 注入）而非静态实例 | 借鉴 OpenClawPluginToolFactory：浏览器句柄等运行时依赖不序列化进 LLM 参数 |

## 9. 调查证据摘要

- **调用面**：`runAgent` 唯一调用点 `agent/run.spec.ts:17`；仅 `run` 命令进体系一图；
  仅 `supervisor.node.ts` 为体系一独占节点；`state.ts` 被 chat 9 处 import（类型源不可删）。
- **批量就绪度**：autoApprove 下 `interrupt()` 不执行（tool-guard.ts:61-67），确认门消失；
  `runner.turn()` Promise 即结束信号；REPL/TUI 是唯一 headless 阻塞点，且 runner 层不知 TUI 存在；
  缺口 7 项：非交互入口 / state.goal 无人写 / chat 无 finalReport 生产者 / 登录软失败 /
  无 headless 开关 / cli 无 --goal / plan_tests 丢 goal。
- **状态/事件**：graph.ts channel 定义缺 errors/targetUrl 两通道（已落后于 AgentState 接口）；
  reducer 语义两侧不同（体系一全 LWW，chat 有 merge/concat/unique 五种）；
  两套 AgentEvent 无文件同时 import，纯命名冲突。

## 10. 回滚方案

- A/B/A+ 各自按任务独立 commit；任何一步翻车 `git revert` 对应 commit 即回滚。
- A2（删文件）独立成 commit 且排在 A1 之后：即使 A2 回滚，批量入口仍可用。
- A+2 迁移 commit 在前、A+3 删除 maf 在后：迁移有问题时 revert A+3 即恢复（maf 文件仍在 git 历史）。
- B2 改名独立 commit：纯改名，revert 无副作用。
- 不做 git 历史重写。
