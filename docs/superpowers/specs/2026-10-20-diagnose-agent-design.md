# 问题排查 Agent（diagnoseAgent）设计

日期：2026-10-20
状态：待审核

## 1. 背景与目标

TUI 实际运行中回合失败（如 reasoning_content 400、浏览器断开、工具连错）时，目前只有一行
⛔ 错误透出，排查全靠人翻 agent-run.log。新增 diagnoseAgent：

- 读日志与状态，推理根因，输出中文诊断报告（现象/证据/根因/修复建议）；
- 经确认门执行修复动作（重启浏览器、清空对话、重跑上轮）；
- 双触发：回合失败自动调起；手动 `/doctor` 或自然语言「排查一下」调起。

非目标：不自动禅道提单；不改动被测产品；不做跨回合自动重试（重跑是用户确认后的单次动作）。

## 2. 架构

沿用层级 supervisor 既有模式（与 planAgent 同构，createReactAgent）：

```
supervisor ──transfer_to_diagnoseAgent──▶ diagnoseAgent（LLM 决策）
                                            ├─ 只读工具：read_agent_log / get_session_state
                                            └─ 修复工具（确认门）：restart_browser(复用) /
                                                reset_conversation / rerun_last_turn
```

- 新增 `agent/chat/agents/diagnose.agent.ts`：`buildDiagnoseAgent(deps)`，图名 `diagnoseAgent`。
- supervisor.ts `buildAgentGraph`：`agents: [exploreAgent, planAgent, runAgent, diagnoseAgent]`；
  `partitionTools` 增 diagnose 分组。
- 提示词放 `agent/prompt/` 目录：`agent/prompt/diagnose/diagnose.prompt.ts`
  （用户约定：prompt 模块统一 prompt 目录管理）——`DIAGNOSE_SYSTEM_PROMPT` + 主管
  `SUPERVISOR_SYSTEM_PROMPT` 增补一节「何时转 diagnoseAgent」。
- 工具：`agent/chat/diagnose-tools.ts`
  - `read_agent_log`（只读）：读 `agent-run.log` 最近 N 行或按关键字过滤，截断保护
    （单次最多 200 行）；
  - `get_session_state`（只读）：当前会话摘要（消息轮数、最近错误、站点地图规模、产物数），
    复用 `describeState` 的组装逻辑；
  - `reset_conversation`（破坏性，确认门）：调 `session.reset()` 同语义——经 runner 暴露的
    回调执行，工具内不直接持有 session；
  - `rerun_last_turn`（破坏性，确认门）：调 runner 记录的上一条用户输入，重新入队执行
    （TUI/REPL 层实现为把 lastUserInput 重新 submit）；
  - `restart_browser`：复用既有 `buildRestartBrowserTool`（SCAFFOLD_TOOLS，免确认）。
- 修复工具的副作用一律经 ChatRunner 构造时注入的回调（`diagnoseHooks`）执行，
  diagnoseAgent 只返回「已执行/已建议」结论，保持 runner 单测可 stub。

## 3. 触发链路

- 自动：runner 透出 ⛔（onTurnError）后，repl/tui 在错误行之后自动提交一条系统指令
  「（系统指令：上轮回合失败，错误如上。请调 diagnoseAgent 排查根因并给出修复建议。）」
  作为新回合输入——走正常 supervisor 路由，不改 runner 图逻辑。自动触发一次失败后不再
  连锁触发（诊断回合自身的 onTurnError 不再自动调起，防死循环）。
- 手动：repl/tui 新增 `/doctor` 命令，提交同一条指令；自然语言「排查一下/帮我排查」由
  supervisor 按提示词自行转派。

## 4. 接口

```ts
// agent/chat/diagnose-tools.ts
export interface DiagnoseHooks {
    resetConversation(): Promise<void> | void;
    rerunLastTurn(): Promise<void> | void;
    lastUserInput?: string;
}
export function buildDiagnoseTools(hooks: DiagnoseHooks, opts: { logPath?: string }): StructuredToolInterface[]

// agent/chat/agents/diagnose.agent.ts
export interface DiagnoseAgentDeps {
    model: BaseChatModel;
    tools: StructuredToolInterface[];
    stateSchema?: typeof ChatStateAnnotation;
}
export function buildDiagnoseAgent(deps: DiagnoseAgentDeps): CompiledStateGraph<...>
```

- `ChatRunnerOptions` 增 `diagnoseHooks?: DiagnoseHooks`；缺省时工具返回「当前会话不支持该操作」。
- `TurnHandlers` 增 `onLastUserInput?` 不需要——runner 在 `turn()` 入口记录 `lastUserInput`。

## 5. 错误处理

- 读日志文件不存在/不可读：工具返回中文错误说明，不抛。
- 修复钩子抛错：工具 catch 后把错误信息作为工具结果回喂 diagnoseAgent，由它向用户说明。
- diagnoseAgent 自身失败：走既有自愈/透出链路，自动触发标记保证不连锁。

## 6. 测试策略

- diagnose-tools.spec.ts：read_agent_log 过滤/截断/文件缺失；reset/rerun 钩子被调与缺省分支；
  敏感参数脱敏复用现有 safeArgsText（确认门已统一处理）。
- diagnose.agent.spec.ts：stub 模型钉死「读日志→分析→调修复工具」链路；报告含根因段落。
- supervisor.spec.ts：partitionTools 分组含 diagnose；transfer_to_diagnoseAgent 路由存在。
- repl.spec.ts / run-tui.spec.ts：`/doctor` 提交指令回合；失败后自动触发一次、不连锁
  （诊断回合失败不再自动）。
- 回归：全量 agent 套件绿 + tsc 干净。

## 7. 验收

- 实跑：制造一个子 Agent 400（或等它自然出现）→ TUI 自动调起 diagnoseAgent →
  输出含根因（如「历史 assistant 消息含 thinking 块未转 reasoning_content」）与修复建议的报告。
- `/doctor` 手动触发同效。

## 8. 回滚

revert diagnoseAgent 组装（supervisor agents 数组一项）、partitionTools 分组、触发链路
（repl/tui 自动提交与 /doctor）三处即恢复，诊断工具与提示词文件为纯新增。无状态迁移。

## 9. 开放问题（实现期按 ruling 处理）

- 自动触发是否默认开：倾向默认开，TUI 配置项可关（实现时若超范围则记已知限制）。
- 诊断报告格式：自由文本 + 固定小节标题（现象/证据/根因/修复建议），不做结构化 schema。
