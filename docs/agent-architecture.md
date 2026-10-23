# Agent 子系统架构说明

> 本文档梳理 `agent/` 目录的整体结构、chat 体系的组成与共享层分布，作为阅读和维护的地图。
> 最后更新：2026-10-23（体系一退役、插件化落地后）。历史版本见 git（2026-10-22 lc-core 复刻落地版）。

## 1. 总览

体系一（LangGraph 状态机流水线）已于 2026-10-23 退役（计划：docs/superpowers/plans/2026-10-23-unify-agent-systems.md），
`agent/` 内现在只有**一套 agent 体系**（chat）、一个**插件层**、一个**共享层**和一个**独立学习模块**：

```
agent/
├── cli.ts                     # 命令入口：init / record / generate / chat / pipeline 等（封装 playwright spec 的 spawn）
├── chat/                      # 【唯一体系】对话式 Agent：交互（REPL/TUI）与批量（batch.ts）双入口
├── plugins/                   # 插件契约与加载器（definePwFlowsPlugin / loadPlugins / resolvePluginTools）
├── llm/ prompt/ tools/        # 共享层：模型构造 / 系统提示词 / 工具注册表 + 页面目录
├── utils/ scout/ recorder/    # 共享基础设施
└── lc-core/                   # 【独立模块】OpenClaw 契约的 LangChain 复刻（零接线）
```

业务工具不再静态编译进 agent 核心：aisecgw 安全网关的业务操作以插件形式住在仓库根
`plugins/aisecgw/`，运行时经插件加载器注入（见 §3.5）。

## 2. 已退役：体系一流水线（2026-10-23）

原 `graph.ts` + `nodes/` 流水线（Supervisor 路由 → 探索 → 挖矿 → 规划 → 编码 → 跑测 → 调试）
已删除。`run` 语义由 chat 体系的**批量入口**承接：

```
agent/chat/batch.ts（npx tsx agent/chat/batch.ts，或由 cli chat --goal  spawn）
  播种 state.goal / state.targetUrl
    → gate.ensureBrowser()（登录失败 exit 3）
    → runner.turn(goal)（单轮执行整个工具循环）
    → buildFinalReport → <runDir>/final-report.md + stdout
    → 退出码
```

退出码契约（env：`AGENT_CHAT_GOAL` / `AGENT_TARGET` 必填，缺 → 2）：

| 退出码 | 语义 |
|---|---|
| 0 | 末条测试通过（早期失败残留但自愈翻绿也归此） |
| 1 | 回合异常、turn_finished failed、或末条测试缺失/未通过 |
| 2 | 参数缺失（goal/target） |
| 3 | 登录或浏览器准备失败（不写报告） |

保留的节点实现：`nodes/sitemap-explorer / scout-runner / page-miner / test-planner / route-coder`
仍服务于 chat 的 explore 子 Agent 与能力工具（以节点覆盖注入），不属于已退役的流水线组装。

## 3. chat 体系（唯一体系）

面向「人机多轮对话，指哪打哪」的交互式 agent，并提供无人值守批量入口。

```
main.ts（交互入口）/ batch.ts（批量入口）
  → runner.ts   ChatRunner：会话持有者
      ├── graph.ts → agents/supervisor.ts   顶层：createSupervisor 编排
      │     ├── explore.agent.ts    子 Agent：确定性 StateGraph（复用 nodes/ 节点）
      │     ├── plan.agent.ts       子 Agent：createReactAgent
      │     ├── plan/run/diagnose   三个 ReAct worker 共享全量工具
      │     └── run.agent.ts / diagnose.agent.ts
      ├── 工具五件套：capability / ops / browser / diagnose / system-tools
      ├── 横切面：tool-guard（破坏性确认门）、permissions（权限规则）、events（事件总线）
      └── tui/                      ink 终端 UI
```

要点：

- **顶层编排**：`@langchain/langgraph-supervisor` 的 `createSupervisor`，主管只负责「派发给谁」，
  子 Agent 间经框架 handoff 工具串行移交。
- **explore 子 Agent 是特例**：不是 ReAct，而是确定性 StateGraph——复用 `nodes/` 的
  `sitemap-explorer.node.ts`、`scout-runner.node.ts`、`page-miner.node.ts`（能力以节点覆盖形式注入）。
- **工具全局可见**：plan/run/diagnose 共享同一数组引用，路由只影响效率不影响能力；
  破坏性调用由 runner 层 `wrapWithConfirmGate` 统一套确认门，不会绕过审批。
- **状态**：图 state 只存 `messages`；领域状态（goal/env/sitemap/生成产物…）由 ChatRunner 持有，
  每轮经 `DOMAIN_STATE_KEYS` 播种进图、节点 patch 后回写。
- **interrupt/resume**：图内工具 interrupt() 暂停时，runner 用 `getState` 侦测，
  经 TUI confirm 回调取答复后 `Command(resume=)` 续跑（checkpointer 只在顶层传入）。

### 3.5 插件层（A+2，2026-10-23）

业务工具插件化：agent 核心零业务依赖（硬门 `grep -rn "maf/" agent/` 归零）。

- **契约**（`agent/plugins/types.ts`）：`definePwFlowsPlugin({ id, register(api) })`；
  `api.registerTool(工厂 | DynamicStructuredTool)`——工厂收到受信上下文
  `PluginToolContext { browser, state, sessionId, runDir, config }`，产出 LangChain 工具零转换入工具表。
- **目录约定**：`plugins/<dir>/pwflows.plugin.json`（清单 v1：`{ id, enabledByDefault? }`）+
  `index.ts` 默认导出插件定义；启停优先级 `AGENT_PLUGINS` 名单 > enabledByDefault。
- **加载器**（`agent/plugins/loader.ts`）：`loadPlugins()` 逐目录容错（坏插件记 warning 跳过），
  `resolvePluginTools()` 执行工厂产出工具，支持 allowlist/denylist 过滤。
- **装配**：`agent/chat/main.ts` 的 `assemblePluginTools()` 是唯一装配点，
  main.ts（交互）与 batch.ts（批量）共用；`runDir` 与 runner 同一解析规则（`resolveRunDir`），
  `ctx.state` 占位回填（工具 invoke 时才读取）。

## 4. 共享层

| 目录 | 内容 | 消费方 |
|---|---|---|
| `llm/` | `chat-model.ts` 三 provider 模型构造（claude / kimi / deepseek_company，含 top_p/top_k 剥离）；`deepseek-diag.model.ts` 封尾诊断模型 | chat + lc-core 冒烟 |
| `prompt/` | 全部系统提示词（chat 各 agent、recorder、scan-ops） | chat |
| `tools/` | `registry.ts` 工具注册表（zod schema + handler）；`page-catalog.ts` 页面目录 | chat（业务 ops 已迁插件） |
| `utils/` | env 加载、login、scaffolder、action-plan、scan-ops 规则引擎、final-report 等 | chat |
| `scout/` | 站点探索脚本（菜单/接口扫描） | explore 子 Agent |
| `recorder/` | 手动录制目标配置 | cli record 流程 |
| `plugins/` | 插件契约（types）与目录加载器（loader） | chat 装配 |

## 5. 状态定义（唯一）

A2 退役后只剩一套领域状态定义 + 一处通道定义：

- `agent/state.ts`：**领域状态唯一类型定义**（`AgentState` 接口：goal/env/sitemap/生成产物…），
  不含任何通道语义。
- `agent/chat/state.ts`：`ChatStateAnnotation`（`MessagesAnnotation.spec` + 领域通道 + 定制 reducer：
  `mergePagesByUrl`、`concatReducer`、`concatUniqueBy`、`mergeRecordReducer`——为 explore 扇出并发写设计），
  是通道定义的唯一家。

`DOMAIN_STATE_KEYS`（chat/state.ts）是 runner 闭包状态 ↔ 图通道缝合清单的唯一来源：
ChatRunner 以闭包持有 `AgentState`，每轮按此清单播种图通道、回合末按此同步回来。

## 6. lc-core：独立复刻模块

`agent/lc-core/` 是以学习为目的、用 LangChain 零件复刻 OpenClaw agent-core 的独立模块（详见
`docs/superpowers/specs/2026-10-22-langchain-replica-openclaw-design.md`）：

| 目录 | 内容 |
|---|---|
| `llm/` | 消息类型、AssistantMessageEvent + EventStream、LangChain→StreamFn 适配器、deepseek 封尾纯函数、MockChatModel |
| `loop/` | 9 种 AgentEvent、8 类 hook 配置、双层 agent-loop（steering / follow-up / abort 收束 / parallel 执行 / terminate 语义） |
| `tools/` | zod 参数校验 + zod→JSON Schema |

**验证状态**：58 项 mock 测试全绿；deepseek-company 真实冒烟通过（`smoke-real-llm.ts`，claude 因 key 过期阻塞）。

**与现有体系的接缝**（将来接线时的自然切入点）：
- 模型构造复用 `llm/chat-model.ts` 的 `createChatModel`（冒烟脚本已验证此路径）；
- 循环内核可替换 chat 三个 ReAct worker 的 `createReactAgent`（supervisor 编排与 TUI 可不动）。

## 7. 已知张力（技术债清单）

1. ~~两套 AgentEvent 同名不同义~~——已随 A2 退役关闭（chat 事件是唯一存活定义）。
2. ~~体系一的老 AgentState 通道定义~~——已随 graph.ts 删除关闭。
3. **runner ↔ 图通道手工缝合**：`DOMAIN_STATE_KEYS` 键增减需与节点 patch 双侧同步（单处缝合，已加注释警示）。
4. **lc-core 零接线**——价值尚未回流到生产路径；若长期不接，应考虑降级为纯参考代码。
5. **chat/runner.ts 体量**——会话持有、确认门、权限、事件、状态播种多职于一身，是体系最重的文件。
