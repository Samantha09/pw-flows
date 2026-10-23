# 对话式 Agent 浏览器懒连接设计

> 日期：2026-10-19
> 状态：待审核
> 背景：用户在 chat 启动时被强制拉起浏览器并登录 login.env 的 BASE_URL，纯规划类问题（不碰页面）也被迫走一遍登录；站点不可达时 REPL 直接起不来。

## 1. 目标

对话式 Agent（`agent/chat/`）启动时**不连接浏览器、不登录**；首个需要页面的工具调用时再启动浏览器会话并完成登录；同时提供 REPL `/login` 命令支持手动触发与排障。纯 LLM/文件类能力（plan_tests、generate_code、repair_failures、run_tests）全程无需浏览器。

## 2. 现状与问题

- `agent/chat/main.ts` 的 `main()` 启动即 `session.start()`（launch → goto(BASE_URL) → 登录），之后才进 REPL。
- 后果：
  1. 只想聊测试规划也必须等浏览器登录成功，BASE_URL 配错/站点挂 → REPL 起不来；
  2. 会话绑定单站点，无手动重连入口（只能靠 restart_browser 工具）。

## 3. 方案（懒连接）

### 3.1 启动装配

`main()` 不再调用 `session.start()`；改为把 `ensureBrowser` 回调注入 ChatRunner：

```ts
let started = false;
const ensureBrowser = async (): Promise<Page> => {
    if (!started) {
        started = true;
        return session.start(); // 首次：launch → goto → 登录
    }
    return session.holder.current; // 已启动：直接复用（restart_browser 换页后拿到最新 page）
};
```

`session.start()` 失败（站点不可达/登录失败）时不吞错：异常带中文原因向上抛，由工具层回喂模型或由 REPL 打印。

### 3.2 接口改动

**`ChatRunnerOptions` / `ChatRunner`** 新增可选入参：

```ts
/** 懒连接回调：首个需要页面的工具调用时拉起浏览器并登录；缺省表示无懒连接（保持现状行为） */
ensureBrowser?: () => Promise<Page>;
```

构造时透传：
- `buildCapabilityTools({ ..., ensureBrowser })`
- `buildOpsTools({ ..., ensureBrowser })`

**`CapabilityToolContext`**（capability-tools.ts）与 **`OpsToolsContext`**（ops-tools.ts）各新增 `ensureBrowser?: () => Promise<Page>`。

### 3.3 触发规则

工具执行前判定页面是否可用：`!ctx.page.current || ctx.page.current.isClosed()`。

- **需要页面的能力节点**：`explore_sitemap`、`scout`、`mine_page`——不可用时先 `await ctx.ensureBrowser?.()`；`ensureBrowser` 缺省（单测注入裸工具）或抛错 → 抛出带中文提示的 Error（「浏览器未连接」或原始登录失败原因），由 ToolNode 回喂为 error ToolMessage，模型如实向用户说明。
- **纯 LLM/文件类节点**：`plan_tests`、`generate_code`、`run_tests`、`repair_failures`——不触发 ensure，无浏览器也可用。
- **ops 工具**：全部依赖页面，handler 调用前统一 ensure（规则同上）。

### 3.4 REPL `/login` 命令

- `ReplSession` 接口新增可选 `connect?(): Promise<void>`。
- 新增 `/login` 命令：调用 `session.connect?.()`；成功输出「浏览器已连接并完成登录」，失败输出错误信息（不中断 REPL）。
- `main.ts` 注入：`connect = async () => { await ensureBrowser(); }`。
- `/help` 文本补充该命令。

### 3.5 就绪提示

启动提示语改为说明懒连接状态，例如：
`对话式 Agent 已就绪（maxHops=25, autoApprove=false，浏览器未连接，需要时会自动登录）。`

## 4. 错误处理

| 场景 | 行为 |
|---|---|
| ensureBrowser 抛错（站点不可达/登录失败） | 工具抛 Error（中文原因）→ error ToolMessage 回喂 → 模型如实说明，回合不崩 |
| 无 ensureBrowser 注入且页面不可用 | 抛「浏览器未连接」中文 Error，同上回喂 |
| `/login` 手动触发失败 | REPL 打印错误，会话继续可用 |
| restart_browser 之后 | holder.current 已更新，ensure 短路复用，不重复启动 |

## 5. 非目标

- 多站点/换站点支持（`/login <url>` 覆盖 BASE_URL）：本期不做，后续需要单开任务。
- 录制类子命令（record/pipeline）的懒连接：不涉及，保持原样。

## 6. 测试策略

全部 MockChatModel + stub，不进真浏览器、不登真站：

1. **capability-tools.spec**：注入 `ensureBrowser` spy + `page.current = null`：
   - 调 `explore_sitemap` → ensure 被调用一次，随后节点拿到页面；
   - 调 `plan_tests` → ensure 不被调用；
   - ensure 抛 `new Error('登录失败：密码错误')` → 工具 reject，message 含「登录失败」；
   - 未注入 ensureBrowser → 工具 reject，message 含「浏览器未连接」。
2. **ops-tools.spec**：`page.current = null` + ensureBrowser spy → 调任意 ops → ensure 被调用。
3. **runner.spec**：`ensureBrowser` 从 options 透传到能力/ops 工具（构造 listTools 后调工具验证触发）。
4. **main.spec**：`buildRunnerOptions` 透传 `ensureBrowser`。
5. **repl.spec**：`/login` → session.connect 被调用；connect resolve/reject 的输出文案。
