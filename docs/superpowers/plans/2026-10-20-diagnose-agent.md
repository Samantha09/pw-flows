# 问题排查 Agent（diagnoseAgent）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增 diagnoseAgent 子 Agent：读日志/状态、推理根因、出诊断报告，经确认门执行修复动作；回合失败自动调起 + `/doctor` 手动触发。

**Architecture:** 与 planAgent 同构的 createReactAgent 子图，经 supervisor 的 transfer_to_diagnoseAgent 路由；修复副作用经 ChatRunner 注入的 DiagnoseHooks 回调出图执行；提示词按用户约定放 agent/prompt/ 目录。

**Tech Stack:** TypeScript 严格模式、@langchain/langgraph-supervisor、既有 repl/tui 测试链。

**Spec:** docs/superpowers/specs/2026-10-20-diagnose-agent-design.md

## Global Constraints

- 注释/日志中文；变量函数名英文（CLAUDE.md §1）。
- prompt 模块统一放 agent/prompt/ 目录管理（用户约定）。
- 修复工具（reset/rerun）必须过确认门；restart_browser 复用既有脚手架工具免确认。
- 自动触发不连锁：诊断回合自身的 onTurnError 不再自动调起。
- Agent 测试精确到 spec 文件；TUI e2e 不加 --reporter=list 之外的改动。

## Review Focus

1. 诊断回合失败不得再触发自动诊断（死循环防护，测试钉死）。
2. 缺 diagnoseHooks 时修复工具返回中文说明而非抛错（测试钉死）。
3. read_agent_log 截断与文件缺失分支（测试钉死）。
4. supervisor 分组：diagnose 工具不得混入 plan/run 组（测试钉死）。
5. 敏感参数脱敏走既有 safeArgsText（确认门统一处理）。

---

### Task 1: DiagnoseHooks 与诊断工具

**Files:**
- Create: `agent/chat/diagnose-tools.ts`
- Create: `agent/chat/diagnose-tools.spec.ts`
- Modify: `agent/chat/runner.ts`（DiagnoseHooks 选项透传 + lastUserInput 记录）

**Interfaces:**
- Produces:
  - `export interface DiagnoseHooks { resetConversation(): Promise<void> | void; rerunLastTurn(): Promise<void> | void; lastUserInput?: string }`
  - `export function buildDiagnoseTools(hooks: DiagnoseHooks | undefined, opts: { logPath?: string }): StructuredToolInterface[]`
    返回 read_agent_log / get_session_state / reset_conversation / rerun_last_turn。

- [ ] **Step 1: 写失败测试**

diagnose-tools.spec.ts：
- read_agent_log：按关键字过滤、tail N、文件不存在返回中文说明。
- reset_conversation/rerun_last_turn：hooks 被调一次；hooks 为 undefined 时返回「当前会话不支持该操作」。
- runner.spec：turn() 后 hooks.lastUserInput 被写入（构造时传入 hooks 对象，断言其字段）。

- [ ] **Step 2: 跑测试确认失败**（模块不存在）

- [ ] **Step 3: 实现 diagnose-tools.ts 与 runner 两处小改**

- [ ] **Step 4: 跑测试确认通过**

- [ ] **Step 5: 提交**

`git commit -m "feat(chat): 诊断工具组——读日志/会话状态 + 经 hooks 的修复动作"`

### Task 2: diagnoseAgent 子图 + 主管接线

**Files:**
- Create: `agent/chat/agents/diagnose.agent.ts`
- Create: `agent/prompt/diagnose/diagnose.prompt.ts`（DIAGNOSE_SYSTEM_PROMPT）
- Modify: `agent/chat/system.prompt.ts`（主管提示词增补「何时转 diagnoseAgent」一节）
- Modify: `agent/chat/agents/supervisor.ts`（agents 数组 + partitionTools diagnose 分组）
- Modify: `agent/chat/capability-tools.ts`（CAPABILITY_NAMES 无需动——诊断工具名加入 diagnose 分组名单）

**Interfaces:**
- Consumes: Task 1 的 buildDiagnoseTools。
- Produces: `export function buildDiagnoseAgent(deps: DiagnoseAgentDeps)`（同 buildPlanAgent 签名形态）。

- [ ] **Step 1: 写失败测试**

- agents/diagnose.spec.ts：stub 模型钉死「read_agent_log → 正文含根因结论 → 调 reset_conversation」链路。
- supervisor.spec.ts：partitionTools 把诊断工具分到 diagnose 组；buildAgentGraph 含 transfer_to_diagnoseAgent 路由（graph 结构断言参照既有 supervisor 测试）。

- [ ] **Step 2: 跑测试确认失败**

- [ ] **Step 3: 实现**（agent/prompt 按用户约定放 prompt 目录）

- [ ] **Step 4: 跑测试确认通过 + tsc + 全量 agent 套件**

- [ ] **Step 5: 提交**

`git commit -m "feat(chat): diagnoseAgent 子图与主管接线——诊断工具分组与转派路由"`

### Task 3: 触发链路——自动调起 + /doctor

**Files:**
- Modify: `agent/chat/repl.ts`（/doctor 命令、失败后自动提交诊断指令、防连锁标记）
- Modify: `agent/chat/repl.spec.ts`
- Modify: `agent/chat/tui/`（TUI 侧同等接线，按现有 tui 结构对齐）
- Modify: `agent/chat/tui/run-tui.spec.ts`

**Interfaces:**
- Consumes: TurnHandlers.onTurnError（既有）。
- Produces: ReplController 内部标记 `autoDiagnosePending`；`/doctor` 提交固定指令文本：
  `（系统指令：请调 diagnoseAgent 排查当前问题：读运行日志与会话状态，给出根因分析与修复建议。）`

- [ ] **Step 1: 写失败测试**

- repl.spec.ts：`/doctor` 提交指令回合（started[0].input 含「diagnoseAgent」）；普通回合失败后自动提交诊断指令；诊断指令回合失败不再连锁。
- run-tui.spec.ts：帧级断言 /doctor 后进入回合。

- [ ] **Step 2: 跑测试确认失败**

- [ ] **Step 3: 实现 repl 与 tui 接线**

- [ ] **Step 4: 全量验证 + 提交**

Run: `npx tsc --noEmit`；`npx playwright test agent --workers=1 --reporter=list`
`git commit -m "feat(chat): 诊断双触发——回合失败自动调起 diagnoseAgent + /doctor 手动入口"`

---

## 回滚

三个 Task 相互独立可分别 revert；spec §8 有细目。
