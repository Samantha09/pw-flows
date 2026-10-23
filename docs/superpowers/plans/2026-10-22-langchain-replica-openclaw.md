# langchain 复刻 OpenClaw agent 内核——plan

日期：2026-10-22
状态：待用户审核
spec：`docs/superpowers/specs/2026-10-22-langchain-replica-openclaw-design.md`

## 1. 目标

在 pw-flows 仓库 `agent/lc-core/` 目录，用 @langchain/core 零件复刻 OpenClaw agent-core 契约（事件流 / 8 类 hook / 双层循环 / 工具执行），命名镜像标杆，测试对齐其 20 例核心路径。

## 2. 范围

仅 `agent/lc-core/` 新增文件 + 本 plan/spec 文档。不修改任何现有文件（`package.json` 已有 @langchain/core、@langchain/anthropic、zod 依赖，零新增依赖）。

## 3. 文件结构

```
agent/lc-core/
├── llm/
│   ├── message.ts          # AgentMessage/内容块/usage/stopReason（对齐标杆 types）
│   ├── stream.ts           # AssistantMessageEvent + EventStream（AsyncIterable + result()）
│   ├── adapter.ts          # BaseChatModel → StreamFn 包装；provider env 解析；deepseek 兼容
│   ├── mock-chat-model.ts  # MockChatModel（extends BaseChatModel，脚本化产出 chunk 流）
│   ├── message.spec.ts     # 消息/事件流单测
│   └── adapter.spec.ts     # 适配器映射与错误编码单测（用 MockChatModel）
├── loop/
│   ├── config.ts           # AgentLoopConfig（8 类 hook）+ 相关 context 类型
│   ├── events.ts           # AgentEvent 9 种判别联合
│   ├── agent-loop.ts       # runAgentLoop / runAgentLoopContinue / runLoop / executeToolCalls
│   ├── agent-loop.spec.ts  # 核心路径测试（场景对齐标杆 agent-loop.test.ts）
│   └── tool-execution.spec.ts  # 校验失败/阻断/改写/terminate/parallel 测试
└── tools/
    ├── tool.ts             # AgentToolLike 定义 + zod → JSON Schema 转换
    └── tool.spec.ts        # 工具契约单测
```

## 4. 任务分解

| # | 任务 | 产出 | 验收 |
|---|---|---|---|
| T1 | 消息与事件流类型 | `llm/message.ts`、`llm/stream.ts` + spec | tsc 绿；EventStream result/迭代协议测试过 |
| T2 | MockChatModel | `llm/mock-chat-model.ts` | 可脚本化产出文本/toolCall/抛错三种流 |
| T3 | LangChain 适配器 | `llm/adapter.ts` | chunk 流→事件协议映射正确；异常编码进流不抛出；spec 覆盖 |
| T4 | deepseek 兼容 | `adapter.ts` 内子模块（normalizeAssistantThinking / sealRequestTail） | 转换逻辑单测（输入输出消息结构断言），注释注明思路来源 |
| T5 | loop 配置与事件 | `loop/config.ts`、`loop/events.ts` | tsc 绿 |
| T6 | agent-loop 核心 | `loop/agent-loop.ts` | 双层循环/steering/abort 收束/parallel 降级与标杆逐条对照 |
| T7 | 工具契约 | `tools/tool.ts` | zod 校验失败→error toolResult；JSON Schema 转换正确 |
| T8 | 全路径测试 | 各 spec.ts | 对齐标杆 10 组场景全绿 + `npx tsc --noEmit` 绿 |

依赖顺序：T1→T2→T3∥T4→T5→T6→T7→T8。T1–T5 为纯逻辑无外部副作用，T8 汇总。

单任务粒度控制在「一个文件 + 对应 spec」，每个任务完成跑 `npx playwright test agent/lc-core --workers=1 --reporter=list` 验证（按 memory 教训：精确指定目录，不整跑 agent）。

## 5. 验收标准

1. `npx tsc --noEmit` 零错误；
2. `npx playwright test agent/lc-core --workers=1 --reporter=list` 全部通过；
3. spec §6 的 10 组场景均有对应测试且断言到事件序列级别；
4. 手动冒烟：`tsx` 脚本以 anthropic、deepseek-company 各跑一次单轮对话（人工执行，记录结果到本文档附录）。

## 6. 回滚方案

纯新增目录：删除 `agent/lc-core/` 与两份文档即完全回滚，无任何现有文件被改动。

## 7. 风险与对策

| 风险 | 对策 |
|---|---|
| AIMessageChunk 增量结构（tool_call_chunks 部分 name/args）与标杆事件协议映射不齐 | T3 先写映射表注释再实现；spec 用合成 chunk 固定增量序列断言 |
| ChatAnthropic 请求变换挂钩对 buildRequest 的类型耦合（版本 0.3.34） | 适配层隔离：变换函数纯函数化单测，挂钩处做防御性 try/catch 降级（变换失败则发原始请求并记警告） |
| deepseek 网关行为与标杆假设不符 | 兼容逻辑全部集中在 adapter 纯函数，不触网可测；真实冒烟仅手动验证 |

## 附录：真实 LLM 冒烟记录（2026-10-22）

脚本：`npx tsx agent/lc-core/smoke-real-llm.ts`（单轮「用一句话介绍你自己」，走 runAgentLoop → streamWithLangChain → 生产模型构造全链路）。

| Provider | 结果 | 说明 |
|---|---|---|
| deepseek-company | ✅ 通过 | 35 个事件，序列 agent_start→…→agent_end 恰一次；定稿回复正常；stopReason=stop；usage output=25（该网关不回传 input 计数） |
| claude | ❌ 环境阻塞 | agent.env 的 ANTHROPIC_API_KEY 已过期（401 invalid_authentication_error，绕开 lc-core 直接调模型同样 401）；lc-core 错误路径表现正确：error 编码为 stopReason=error 定稿消息，事件序列完整收束 |

结论：lc-core 全链路经真实 LLM 验证可用（deepseek-company）；claude 待换新 key 后重跑 `npx tsx agent/lc-core/smoke-real-llm.ts claude`。
