# 对话式 Agent 浏览器懒连接实施 Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** chat 启动不再强制拉起浏览器登录；首个需要页面的工具调用时自动连接，REPL 提供 `/login` 手动触发。

**Architecture:** `ensureBrowser` 回调自 `main.ts` 注入 ChatRunner，透传到能力/ops 工具上下文；工具执行前检测 `page.current` 空/已关闭则 await 连接；纯 LLM 类节点不触发。错误带中文原因回喂模型。

**Tech Stack:** TypeScript 严格模式 / LangChain StructuredTool / 既有 ChatRunner 装配链

**Spec:** docs/superpowers/specs/2026-10-19-chat-lazy-browser-session-design.md

## Global Constraints

- 提示词/注释/日志/提交信息中文；变量函数名英文（CLAUDE.md §1）。
- 不自动 commit Agent 生成产物之外的文件；每任务结束跑 `npx tsc --noEmit`。
- 测试精确点名 spec 文件，不整跑 `npx playwright test agent`。
- `ensureBrowser` 为可选入参：缺省时所有既有行为不变（单测注入裸工具零影响）。

## Review Focus

1. ensure 抛错时模型收到的回喂是否含原始中文原因（而不是笼统「失败」）。
2. restart_browser 重建会话后，ensure 不重复启动、拿到的是新 page（holder.current 读最新）。
3. 纯 LLM 节点（plan_tests/generate_code/run_tests/repair_failures）在浏览器未连接时可用、且不触发 ensure。
4. `/login` 失败后 REPL 不崩、不卡确认模式。

---

### Task 1: capability-tools 与 ops-tools 接入 ensureBrowser

**Files:**
- Modify: `agent/chat/capability-tools.ts`（CapabilityToolContext 加 `ensureBrowser?: () => Promise<Page>`；make() 内页面依赖节点触发）
- Modify: `agent/chat/ops-tools.ts`（OpsToolsContext 同上；handler 调用前 ensure）
- Test: `agent/chat/capability-tools.spec.ts`、`agent/chat/ops-tools.spec.ts`

**Interfaces:**
- Consumes: 无（自包含）
- Produces:
  - `CapabilityToolContext.ensureBrowser?: () => Promise<Page>`、`OpsToolsContext.ensureBrowser?: () => Promise<Page>`
  - 页面可用判定辅助：`const pageUnavailable = (p?: Page) => !p || p.isClosed()`
  - 行为：explore_sitemap/scout/mine_page 与全部 ops 在页面不可用时 `await ctx.ensureBrowser?.()`；ensure 缺省 → 抛 `Error('浏览器未连接：本会话未注入懒连接回调')`；ensure 抛错 → 原样上抛（ToolNode 回喂）。

- [ ] **Step 1: 写失败测试（capability-tools.spec）**

```ts
test('explore_sitemap 在页面未连接时触发 ensureBrowser 并继续执行', async () => {...}); // ensure spy 被调一次，节点收到 page
test('plan_tests 不触发 ensureBrowser（纯 LLM 节点）', async () => {...}); // ensure 零调用
test('ensureBrowser 抛错时工具 reject 且 message 带原始原因', async () => {...});
test('未注入 ensureBrowser 且页面不可用时 reject「浏览器未连接」', async () => {...});
```

注入方式：`buildCapabilityTools(ctx, overrides)` 的 ctx 加 ensureBrowser spy；`overrides` 注入 NodeFn stub 记录 config.configurable.page。

- [ ] **Step 2: 跑测试确认 RED**

Run: `npx playwright test agent/chat/capability-tools.spec.ts -g "ensureBrowser|浏览器未连接" --workers=1 --reporter=list`
Expected: FAIL（ensureBrowser 未被调用 / 未 reject）

- [ ] **Step 3: 实现 capability-tools 改动**

`CapabilityToolContext` 加字段；make() 内：

```ts
const NEEDS_PAGE = new Set(['explore_sitemap', 'scout', 'mine_page']);
// 节点调用前：
if (NEEDS_PAGE.has(name)) {
    const page = ctx.page.current;
    if (!page || page.isClosed()) {
        if (!ctx.ensureBrowser) throw new Error('浏览器未连接：本会话未注入懒连接回调');
        await ctx.ensureBrowser();
    }
}
```

configFor 内 `page: ctx.page.current` 保持读最新值（ensure 后重读）。

- [ ] **Step 4: 跑测试确认 GREEN**

Run: `npx playwright test agent/chat/capability-tools.spec.ts --workers=1 --reporter=list`
Expected: PASS

- [ ] **Step 5: 写失败测试（ops-tools.spec）并 RED→GREEN**

```ts
test('ops 工具在页面未连接时触发 ensureBrowser', async () => {...});
test('ops 工具 ensureBrowser 抛错时 reject 带原始原因', async () => {...});
```

ops-tools handler 调用前统一 ensure（ops 全依赖页面）。Run 同上路径，Expected 先 FAIL 后 PASS。

- [ ] **Step 6: 类型检查与提交**

Run: `npx tsc --noEmit`（Expected: 退出码 0）

```bash
git add agent/chat/capability-tools.ts agent/chat/capability-tools.spec.ts agent/chat/ops-tools.ts agent/chat/ops-tools.spec.ts
git commit -m "feat(chat): 能力/ops 工具支持 ensureBrowser 懒连接，页面缺失时自动拉起浏览器"
```

---

### Task 2: ChatRunner 透传 ensureBrowser

**Files:**
- Modify: `agent/chat/runner.ts`（ChatRunnerOptions 加 ensureBrowser，透传到 buildCapabilityTools/buildOpsTools）
- Test: `agent/chat/runner.spec.ts`

**Interfaces:**
- Consumes: Task 1 的 `ensureBrowser` 字段。
- Produces:
  - `ChatRunnerOptions.ensureBrowser?: () => Promise<Page>`；构造时传入两个 build 调用的 ctx。

- [ ] **Step 1: 写失败测试**

```ts
test('ensureBrowser 从 runner options 透传到能力工具', async () => {
    // 注入 ensureBrowser spy + capabilityTools 缺省（走 buildCapabilityTools）
    // page.current = null，调 explore_sitemap → spy 被触发
});
```

注意：走 buildCapabilityTools 默认路径需要 page holder current 为 null：`page: { current: null }`。模型脚本走 supervisor handoff 形态。

- [ ] **Step 2: RED → Step 3: 实现 → Step 4: GREEN**

实现：runner.ts options 存 `this.ensureBrowser = options.ensureBrowser`，两个 build 调用点加 `ensureBrowser: options.ensureBrowser`。

Run: `npx playwright test agent/chat/runner.spec.ts -g "ensureBrowser" --workers=1 --reporter=list`

- [ ] **Step 5: 类型检查与提交**

Run: `npx tsc --noEmit`（Expected: 退出码 0）

```bash
git add agent/chat/runner.ts agent/chat/runner.spec.ts
git commit -m "feat(chat): ChatRunner 透传 ensureBrowser 到能力/ops 工具装配"
```

---

### Task 3: main.ts 懒装配 + REPL /login

**Files:**
- Modify: `agent/chat/main.ts`（不启动即 start；注入 ensureBrowser 与 connect）
- Modify: `agent/chat/repl.ts`（ReplSession 加 `connect?`；`/login` 命令 + /help 文案）
- Test: `agent/chat/main.spec.ts`、`agent/chat/repl.spec.ts`

**Interfaces:**
- Consumes: Task 2 的 `ensureBrowser`。
- Produces:
  - `ReplSession.connect?: () => Promise<void>`
  - 就绪提示语含「浏览器未连接，需要时会自动登录」。

- [ ] **Step 1: 写失败测试（repl.spec）**

```ts
test('/login 调用 session.connect 并输出成功文案', async () => {...});
test('/login 失败时输出错误且 REPL 继续可用', async () => {...});
```

repl.spec 现有 fake session 模式扩展 connect spy。

- [ ] **Step 2: RED → Step 3: repl.ts 实现 → GREEN**

handleCommand 加 `case 'login'`：调 `session.connect?.()`，try/catch 输出；HELP_TEXT 补一行。

- [ ] **Step 4: 写失败测试（main.spec）**

```ts
test('buildRunnerOptions 透传 ensureBrowser 到 ChatRunnerOptions', async () => {...});
test('就绪提示语说明懒连接状态', async () => {...}); // 若提示语由 main 打印，改为断言纯函数产出的提示文本
```

- [ ] **Step 5: RED → Step 6: main.ts 实现 → GREEN**

`main()`：删去 `await session.start()`；构造 ensureBrowser（带 started 短路）；connect 注入；就绪提示更新。`finally` 的 `session.close()` 已幂等（browser 为 null 直接返回），未启动会话无需额外守卫。

Run: `npx playwright test agent/chat/repl.spec.ts agent/chat/main.spec.ts --workers=1 --reporter=list`

- [ ] **Step 7: 类型检查与提交**

Run: `npx tsc --noEmit`（Expected: 退出码 0）

```bash
git add agent/chat/main.ts agent/chat/main.spec.ts agent/chat/repl.ts agent/chat/repl.spec.ts
git commit -m "feat(chat): REPL 懒连接——启动不登录，/login 手动触发，工具调用自动连接"
```

---

### Task 4: 全量回归

**Files:** 无新增/修改，只跑验证。

- [ ] **Step 1: 类型检查**

Run: `npx tsc --noEmit`（Expected: 退出码 0）

- [ ] **Step 2: 精确回归**

Run: `npx playwright test agent/chat/capability-tools.spec.ts agent/chat/ops-tools.spec.ts agent/chat/runner.spec.ts agent/chat/repl.spec.ts agent/chat/main.spec.ts agent/chat/interrupt.spec.ts agent/chat/graph.spec.ts agent/chat/agents/supervisor.spec.ts agent/chat/agents/explore.spec.ts agent/chat/state.spec.ts --workers=1 --reporter=list`
Expected: PASS 全绿。

---

## 回滚方案

每 Task 一个 commit，`git revert` 逐段回退；ensureBrowser 全链路为可选入参，revert 后回到「启动即登录」现状无任何残留。

## 自审记录

- 规格覆盖：§3.1→T3、§3.2→T1/T2、§3.3→T1、§3.4→T3、§4 错误处理→T1 测试；§5 非目标明确排除。无缺口。
- 类型一致性：`ensureBrowser` 签名 `() => Promise<Page>` 三处一致；ReplSession.connect 可选。
- Review Focus 归属：1→T1 ensure 抛错测试；2→T3 main ensureBrowser 短路逻辑（代码审查点，无独立测试——holder.current 读最新由 Task 2 透传结构保证）；3→T1 plan_tests 测试；4→T3 repl /login 失败测试。
- 比例：plan 约为 spec 的 1.5 倍，步骤均可「只写一种合理实现」。
