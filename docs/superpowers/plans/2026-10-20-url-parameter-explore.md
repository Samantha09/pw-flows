# 会话级目标站点实施 plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** chat Agent 与 login.env 解耦——目标站点为会话级运行时状态
（`state.targetUrl`），凭据平移到 agent.env；未设目标时明确报错。

**Architecture:** 三个设置入口（turn 入口 URL 解析 / `/target` 命令 / 工具
args.url）收敛写 `AgentState.targetUrl`；浏览器连接与探索节点消费它；
`loadChatEnv()` 从 agent.env 读凭据。

**Tech Stack:** 既有 state/runner/repl/browser-session/capability-tools 链路。

**Spec:** docs/superpowers/specs/2026-10-20-url-parameter-explore-design.md（v2）

## Global Constraints

- 提示词/注释/日志/报错/test.step 中文（CLAUDE.md §1）。
- maf 主路线与 login.env 零改动；旧入口 agent/index.ts 不动。
- agent.env 含真实凭据：测试与日志禁止打印其值。
- 验收：`npx tsc --noEmit` 0 错（demo-apps/default-demo 存量除外）；
  `npx playwright test agent --workers=1 --reporter=list` 全绿（recorder 实环境
  失败为存量）。

## Review Focus

1. lazy connect 时序：URL 必须早于 ensureBrowser 生效（测试钉死）。
2. 未设目标时页面工具的中文报错路径（测试钉死）。
3. 外站跳过 performLogin 且对产品站零行为漂移（测试钉死）。
4. 凭据切换后 maf 链路 LoginEnv 消费不炸（tsc + 既有测试回归）。

---

### Task 1: loadChatEnv + /target 命令 + setTarget

**Files:**
- Modify: `agent/utils/env.ts`（loadChatEnv）
- Modify: `agent/chat/runner.ts`（setTarget + turn 入口 URL 解析）
- Modify: `agent/chat/repl.ts`（/target 命令 + HELP 文案；ReplSession 增 setTarget）
- Test: `agent/chat/runner.spec.ts`、`agent/chat/repl.spec.ts`

**Interfaces:**
- Produces:
  - `export function loadChatEnv(env: NodeJS.ProcessEnv): LoginEnv`（env.ts；baseUrl 恒空串）
  - `ChatRunner.setTarget(url: string): void`（剥尾斜杠 + http(s) 校验，写 state.targetUrl）
  - `AgentState` 增 `targetUrl?: string`（state.ts）
  - `ReplSession.setTarget?(url: string): void`

- [ ] **Step 1: 写失败测试**
  - runner.spec：`turn 入口解析输入 URL 写入 state.targetUrl`；`setTarget 合法 URL 写入、非法 URL 抛中文错`；
  - repl.spec：`/target http://x 调用 session.setTarget`；`/target 非 URL 报错且不调用`；`/status 显示当前目标`。

- [ ] **Step 2: 跑测试确认失败**

  Run: `npx playwright test agent/chat/runner.spec.ts agent/chat/repl.spec.ts --workers=1 --reporter=list`
  Expected: 新用例 FAIL

- [ ] **Step 3: 实现**（spec §3.2/§3.4）

- [ ] **Step 4: 验证**

  Run: 同 Step 2，Expected: 全绿；`npx tsc --noEmit`（grep -v demo-apps/default-demo）
  `git commit -m "feat(chat): 会话级目标站点——loadChatEnv 凭据迁移 + /target 命令 + turn 入口 URL 解析"`

---

### Task 2: 消费改造——浏览器连接与探索节点

**Files:**
- Modify: `agent/chat/main.ts`（ensureBrowser/restart 传 target；loadChatEnv 接线）
- Modify: `agent/chat/browser-session.ts`（start/restart 接收 targetUrl 参数，未设抛中文错）
- Modify: `agent/nodes/sitemap-explorer.node.ts`（target 取值链 + 外站免登录 + finally 导航回）
- Modify: `agent/nodes/scout-runner.node.ts`（targetUrl 基准）
- Modify: `agent/chat/capability-tools.ts`（explore_sitemap schema 增 url + 写回 state.targetUrl）
- Modify: `agent/chat/system.prompt.ts`（exploreAgent 描述 + 欢迎横幅 /target）
- Test: `agent/chat/browser-session.spec.ts`、`agent/nodes/sitemap-explorer.node.spec.ts`、`agent/chat/capability-tools.spec.ts`

**Interfaces:**
- Consumes: Task 1 的 `state.targetUrl` / `setTarget` / loadChatEnv。

- [ ] **Step 1: 写失败测试**
  - browser-session.spec：`start 带 targetUrl 时 goto 该地址`；`未传目标抛中文指引错`；
  - sitemap-explorer.node.spec：`config.target > state.targetUrl` 取值链；外站跳过 performLogin；同 origin 回归；
  - capability-tools.spec：explore_sitemap 带 url → 工具执行前 state.targetUrl 已写。

- [ ] **Step 2: 跑测试确认失败**

  Run: `npx playwright test agent/chat/browser-session.spec.ts agent/nodes/sitemap-explorer.node.spec.ts agent/chat/capability-tools.spec.ts --workers=1 --reporter=list`
  Expected: 新用例 FAIL

- [ ] **Step 3: 实现**（spec §3.3/§3.5）

- [ ] **Step 4: 全量验证 + 提交**

  Run: `npx tsc --noEmit`（grep -v demo-apps/default-demo）；
  `npx playwright test agent --workers=1 --reporter=list`
  Expected: 全绿（recorder 存量失败除外）
  `git commit -m "feat(chat): 目标站点消费改造——浏览器连接/探索节点读 state.targetUrl，外站免登录"`

---

### Task 3: 验收实跑

- [ ] 用户手工验收 spec §5 三条（删 login.env 可用 / 8000 探索 / 未设目标报错）。
- [ ] 回写 lessons（如有新坑）。

---

## 回滚

两个功能 commit 可分别 revert；login.env/maf 零改动，回滚无外部影响。
