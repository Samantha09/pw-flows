# 对话式 Agent 浏览器会话可重启 — 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 `agent/chat` 会话在 page 失效后能由模型显式调用 `restart_browser` 工具重建「浏览器 + 上下文 + 页面 + 登录」，并把 page 的传递方式从「启动时传值」改为「工具执行时读可变持有者 `PageHolder`」，使重建无需重装任何工具。

**Architecture:** 新增 `BrowserSession` 持有 browser/context/page 生命周期（`start` / `restart` / `close`），对外暴露一个跨重启不变的 `holder: PageHolder`（`{ current: Page }`）。能力工具与 ops 工具把 `ctx.page` 从裸 `Page` 换成 `PageHolder`，在**工具体内**读 `ctx.page.current`——因此 `holder.current` 一变，下一个工具调用即用新 page，零重装。新增 `restart_browser` 工具薄封装 `session.restart()`，并把它登记进 `isDestructiveTool` 的第三张白名单 `SCAFFOLD_TOOLS`，使其**不走确认门**（用户已决策）。

**Tech Stack:** TypeScript（strict / ES2022 / Node16）、`@langchain/core` StructuredTool、LangGraph（`createReactAgent` + `MemorySaver` + `interrupt`）、Playwright、`node:test` 风格的 Playwright Test 运行器（本仓约定：spec 文件用 `fixtures.ts` 的 `test` / `expect`）。

**Spec:** `docs/superpowers/specs/2026-10-16-chat-browser-session-design.md`

## Global Constraints

- **框架优先**：能用既有机制就不新造（全局约束）。本设计复用「工具在执行时读 `configurable.page`」这一既有事实，不新造热更新管线。
- **`restart_browser` 不走确认门**（用户已决策）。它重建的是测试脚手架、不改被测产品配置；再弹 y/n 只会添乱。
- **改动只到「page 的传递方式」**：不修改任何节点的业务逻辑、提示词或 `pendingFixes` / `errors` 等状态语义。
- **中文**：提示词、代码注释、日志、`test.step` 名称一律中文（CLAUDE.md §1）。变量/函数/类名用英文。
- **不自动 `git commit` 生成的文件**（CLAUDE.md §3）：本计划各 Task 末尾的提交步骤仅把**本计划的脚手架改动**入库，Agent 运行时生成的产物文件不在此列。
- **回滚基线**：`feature/langgraph-agent` 的 `HEAD`（提交 `5a1090f`）。
- 明确不改：`agent/utils/login.ts`（仅复用其导出）、`agent/nodes/*`、`agent/chat/tool-guard.ts`、`agent/chat/graph.ts`、`agent/chat/system.prompt.ts`、`agent/tools/registry.ts`（其 `ToolContext.page` 保持 `Page`，提取点只有 `ops-tools.ts` 一处）。

## Review Focus

以下五类输入/失效模式是 spec 隐含、但任务自带的测试**未**覆盖、且最可能咬到使用者的，逐条在归属 Task 的步骤中加了测试钉死：

1. **模型在 page 未挂时误调 `restart_browser`**（正常任务误触发）——使用者期望：多一次重建/登录，但会话继续、不崩溃、不报错中断本轮。→ 归属 Task 3。
2. **`restart()` 成功后旧 page 仍被某处构造期缓存引用**——使用者期望：下一个工具调用自动用新 page，无需重装图或工具。→ 归属 Task 2（核心回归）。
3. **`session.close()` 在浏览器已崩时抛错**——使用者期望：REPL 退出路径不应二次报错掩盖主流程。→ 归属 Task 1（幂等）与 Task 4（`finally` 走 `close()`）。
4. **`restart_browser` 被误当作破坏性工具而弹确认**——使用者期望：它不弹 y/n。→ 归属 Task 3。
5. **`SCAFFOLD_TOOLS` 白名单被放宽到真实破坏性工具**——使用者期望：`addApp` / `sendProxyRequest` 仍走确认门。→ 归属 Task 3。

---

## 文件结构

**新增：**

| 文件 | 职责 |
|---|---|
| `agent/chat/browser-session.ts` | `PageHolder` 接口 + `BrowserSession` 类（`start` / `restart` / `close`），持有 browser 生命周期 |
| `agent/chat/browser-tools.ts` | `buildRestartBrowserTool`：把 `restart()` 薄封装为 `restart_browser` StructuredTool |
| `agent/chat/browser-session.spec.ts` | Task 1 的会话生命周期测试（注入假 `launch` / 假 `login`，不拉真浏览器） |

**修改：**

| 文件 | 改动 |
|---|---|
| `agent/chat/capability-tools.ts` | `CapabilityToolContext.page: Page` → `PageHolder`；`configFor` 内取 `ctx.page.current`；新增 `SCAFFOLD_TOOLS` 并折入 `isDestructiveTool` |
| `agent/chat/ops-tools.ts` | `OpsToolsContext.page: Page` → `PageHolder`；工具体内取 `ctx.page.current` |
| `agent/chat/runner.ts` | `ChatRunnerOptions.page: Page` → `PageHolder`；新增可选 `restartBrowser?`；装配时按有无该回调挂 `restart_browser` |
| `agent/chat/main.ts` | 用 `BrowserSession` 持有生命周期；`buildRunnerOptions` 收 `PageHolder` 并透传 `restartBrowser`；`finally` 改 `session.close()` |
| `agent/chat/*.spec.ts` | 注入 `page: {} as never` → `page: { current: {} as never }`（5 个文件：`capability-tools` / `ops-tools` / `interrupt` / `runner` / `main`） |

**任务分解与 spec 的两处偏差（实现时以此为准，不回头改 spec）：**

1. spec §6.B 把能力工具的注入写成 `buildCapabilityTools({ …, overrides: { mine_page: stub } })`；真实签名把节点覆盖作为**第二个位置参数**（`capability-tools.ts:135-138`）。本计划一律用位置参数形式。
2. spec §7 把 `*.spec.ts` 的改动称为「纯机械」。**`main.spec.ts` 不是**：它的第 26 行是位置参数 `{} as never`，且第 30-31 行的 Playwright-1.61 注释与 `toEqual({})` 断言要一并改（改为断言 holder 引用同一性）。Task 4 单列此文件。

---

### Task 1: `BrowserSession` 与 `PageHolder`

新造一个持有 browser 生命周期的小类，并把「page 可热替换」这件事收敛到一个可变盒子里。这是后面所有任务的地基——单独可测，不依赖任何其它改动。

**Files:**
- Create: `agent/chat/browser-session.ts`
- Test: `agent/chat/browser-session.spec.ts`

**Interfaces:**
- Consumes: `LoginEnv`（`agent/state.ts:5-11`）、`AgentLogger`（`agent/utils/logger.ts:21`）、`performLogin(page, env)`（`agent/utils/login.ts:62`）、Playwright 的 `chromium` / `Browser` / `Page`。
- Produces:
  - `export interface PageHolder { current: Page }`
  - `export interface BrowserSessionOptions { env: LoginEnv; logger?: AgentLogger; headless?: boolean; launch?: (opts: { headless: boolean }) => Promise<Browser>; login?: (page: Page, env: LoginEnv) => Promise<void> }`
  - `export class BrowserSession`，含 `readonly holder: PageHolder`（跨 `restart()` 引用不变）、`start(): Promise<Page>`、`restart(): Promise<Page>`、`close(): Promise<void>`。

- [ ] **Step 1: 写失败的测试**

创建 `agent/chat/browser-session.spec.ts`：

```ts
import { test, expect } from '../../fixtures';
import type { Browser, Page } from '@playwright/test';
import type { LoginEnv } from '../state';
import { BrowserSession } from './browser-session';

// 本文件只用 fixtures 的 test/expect，不使用其 page fixture——
// 全程注入假 launcher，不拉真浏览器。
const ENV: LoginEnv = {
    baseUrl: 'http://example.test',
    testServiceUrl: 'http://example.test',
    username: 'u',
    password: 'p',
    ignoreHttpsErrors: true,
};

/** 假 launcher：每次 launch 造一份独立 Browser/Context/Page，并记录调用次数。 */
function setup() {
    const rec = { launches: 0, closes: 0, logins: 0, failClose: false, pages: [] as Page[] };
    const launch = async (_opts: { headless: boolean }): Promise<Browser> => {
        rec.launches += 1;
        const page = { goto: async () => null } as unknown as Page;
        rec.pages.push(page);
        return {
            newContext: async () => ({ newPage: async () => page }),
            close: async () => {
                rec.closes += 1;
                if (rec.failClose) throw new Error('Target page, context or browser has been closed');
            },
        } as never;
    };
    const session = new BrowserSession({
        env: ENV,
        launch,
        login: async () => {
            rec.logins += 1;
        },
    });
    return { rec, session };
}

test('start：新建 page 并登录，holder.current 指向该 page', async () => {
    const { rec, session } = setup();

    const page = await session.start();

    expect(rec.launches).toBe(1);
    expect(rec.logins).toBe(1);
    expect(session.holder.current).toBe(page);
    expect(session.holder.current).toBe(rec.pages[0]);
});

test('restart：关旧 browser + 重新 launch + 重新登录，holder.current 换成新 page', async () => {
    const { rec, session } = setup();
    const first = await session.start();

    const second = await session.restart();

    expect(rec.closes).toBe(1);
    expect(rec.launches).toBe(2);
    expect(rec.logins).toBe(2);
    expect(second).not.toBe(first);
    expect(session.holder.current).toBe(second);
});

test('restart：旧 browser.close() 抛错被吞，仍成功重建', async () => {
    const { rec, session } = setup();
    await session.start();
    rec.failClose = true; // 旧实例往往已死，close 会 reject

    const page = await session.restart();

    expect(rec.closes).toBe(1);
    expect(rec.launches).toBe(2);
    expect(session.holder.current).toBe(page);
});

test('close 幂等：连调两次不抛，browser 只关一次', async () => {
    const { rec, session } = setup();
    await session.start();

    await session.close();
    await session.close();

    expect(rec.closes).toBe(1);
});
```

- [ ] **Step 2: 跑测试确认它失败**

Run: `npx playwright test agent/chat/browser-session.spec.ts --workers=1 --reporter=list`
Expected: FAIL —— 报错提到 `Cannot find module './browser-session'`（文件尚未创建）。

- [ ] **Step 3: 写最小实现**

创建 `agent/chat/browser-session.ts`：

```ts
/**
 * 浏览器会话生命周期持有者：start / restart / close。
 * 对外只暴露一个跨重启不变的 PageHolder（{ current }）——工具在执行时读 .current，
 * 因此重建页面无需重装任何工具（见 spec §3.4）。
 */
import { chromium } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import type { LoginEnv } from '../state';
import type { AgentLogger } from '../utils/logger';
import { performLogin } from '../utils/login';

/** 可热替换的 page 持有者；工具在执行时读 .current。 */
export interface PageHolder {
    current: Page;
}

export interface BrowserSessionOptions {
    env: LoginEnv;
    logger?: AgentLogger;
    /** 是否无头；缺省 false（对话式需人工观察） */
    headless?: boolean;
    /** 注入 launcher，便于单测；缺省 chromium.launch */
    launch?: (opts: { headless: boolean }) => Promise<Browser>;
    /** 注入登录函数，便于单测；缺省 performLogin */
    login?: (page: Page, env: LoginEnv) => Promise<void>;
}

export class BrowserSession {
    /** 工具执行时读 .current 取当前 page；restart 只改内容，不换引用。 */
    readonly holder: PageHolder = { current: undefined as unknown as Page };

    private readonly env: LoginEnv;
    private readonly logger?: AgentLogger;
    private readonly headless: boolean;
    private readonly launch: (opts: { headless: boolean }) => Promise<Browser>;
    private readonly login: (page: Page, env: LoginEnv) => Promise<void>;
    private browser: Browser | null = null;

    constructor(options: BrowserSessionOptions) {
        this.env = options.env;
        this.logger = options.logger;
        this.headless = options.headless ?? false;
        this.launch = options.launch ?? ((opts) => chromium.launch(opts));
        this.login = options.login ?? performLogin;
    }

    /** 首次启动：launch → newContext → newPage → goto → login；写 holder.current。 */
    async start(): Promise<Page> {
        const browser = await this.launch({ headless: this.headless });
        const context = await browser.newContext({ ignoreHTTPSErrors: this.env.ignoreHttpsErrors });
        const page = await context.newPage();
        await page.goto(this.env.baseUrl, { waitUntil: 'domcontentloaded' });
        await this.login(page, this.env);

        this.browser = browser;
        this.holder.current = page;
        this.logger?.log('浏览器会话已就绪并完成登录');
        return page;
    }

    /** 重建：关旧 browser（吞错）→ start()。 */
    async restart(): Promise<Page> {
        const previous = this.browser;
        this.browser = null;
        if (previous) {
            try {
                await previous.close();
            } catch (error) {
                // 旧实例往往已死，close 会 reject；吞掉才能保证重启不因「清理失败」而失败。
                this.logger?.warn(
                    `关闭旧浏览器失败（忽略并继续重建）：${error instanceof Error ? error.message : String(error)}`
                );
            }
        }
        const page = await this.start();
        this.logger?.log('浏览器会话已重建并重新登录');
        return page;
    }

    /** 关闭并释放；幂等，重复调用安全。 */
    async close(): Promise<void> {
        const browser = this.browser;
        this.browser = null;
        if (!browser) return;
        await browser.close();
    }
}
```

- [ ] **Step 4: 跑测试确认它通过**

Run: `npx playwright test agent/chat/browser-session.spec.ts --workers=1 --reporter=list`
Expected: PASS，4 passed。

- [ ] **Step 5: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无输出（退出码 0）。

- [ ] **Step 6: 提交**

```bash
git add agent/chat/browser-session.ts agent/chat/browser-session.spec.ts
git commit -m "feat(chat): 新增 BrowserSession 与 PageHolder，持有浏览器生命周期"
```

---

### Task 2: page 传递方式改为 `PageHolder`

纯接口替换：三个类型声明与一处读取点。不改任何业务逻辑，因此既有 spec 只需机械地把注入值从 `{} as never` 换成 `{ current: {} as never }`。本任务的核心是那条回归测试——它钉死「工具在**执行时**读 page 而非构造时」。

**Files:**
- Modify: `agent/chat/capability-tools.ts:12`（import）、`:95-106`（`CapabilityToolContext`）、`:141-148`（`configFor`）
- Modify: `agent/chat/ops-tools.ts:8`（import）、`:15-22`（`OpsToolsContext`）、`:38`（handler 调用）
- Modify: `agent/chat/runner.ts:37-59`（`ChatRunnerOptions.page`）
- Test: `agent/chat/capability-tools.spec.ts`、`agent/chat/ops-tools.spec.ts`、`agent/chat/interrupt.spec.ts`、`agent/chat/runner.spec.ts`

**Interfaces:**
- Consumes: Task 1 的 `PageHolder`（`./browser-session`）。
- Produces:
  - `CapabilityToolContext.page: PageHolder`
  - `OpsToolsContext.page: PageHolder`
  - `ChatRunnerOptions.page: PageHolder`
  - 不变量：`agent/tools/registry.ts` 的 `ToolContext.page` **仍是** `Page`（`ops-tools.ts:38` 负责 `ctx.page.current`）。

- [ ] **Step 1: 写失败的测试（核心回归 + 机械替换）**

**1a. 在 `agent/chat/capability-tools.spec.ts` 顶部补 import**（在第 5 行后加一行）：

```ts
import type { PageHolder } from './browser-session';
```

**1b. 在 `agent/chat/capability-tools.spec.ts` 末尾追加：**

```ts
test('能力工具在执行时读 page 持有者：改 holder.current 后下一次调用即用新 page', async () => {
    const seen: unknown[] = [];
    const p1 = { tag: 'p1' } as never;
    const p2 = { tag: 'p2' } as never;
    const holder: PageHolder = { current: p1 };
    const tools = buildCapabilityTools(
        { state: {} as AgentState, page: holder, model: new MockChatModel('') },
        {
            mine_page: async (_state, config) => {
                seen.push((config?.configurable as { page?: unknown } | undefined)?.page);
                return {};
            },
        }
    );
    const mine = tools.find((t) => t.name === 'mine_page')!;

    await mine.invoke({});
    holder.current = p2; // 模拟 restart：只换盒子内容，不重装工具
    await mine.invoke({});

    // 若 page 在构造期被捕获，两次记录会相同，本断言即失败
    expect(seen).toEqual([p1, p2]);
});
```

**1c. 把 `agent/chat/capability-tools.spec.ts` 里 3 处 `page: {} as never`（第 8、50、71 行）改成 `page: { current: {} as never }`。**

**1d. 在 `agent/chat/ops-tools.spec.ts` 顶部补 import**（该文件已 import `z` / `AgentState` / `Tool as OpsTool` / `buildOpsTools`，只缺这一个）：

```ts
import type { PageHolder } from './browser-session';
```

**1e. 在 `agent/chat/ops-tools.spec.ts` 末尾追加：**

```ts
test('ops 工具在执行时读 page 持有者：改 holder.current 后下一次调用即用新 page', async () => {
    const seen: unknown[] = [];
    const p1 = { tag: 'p1' } as never;
    const p2 = { tag: 'p2' } as never;
    const holder: PageHolder = { current: p1 };
    const ops: OpsTool[] = [
        {
            name: 'appCardExists',
            description: '查询应用卡片是否存在',
            inputSchema: z.object({}),
            handler: async (ctx) => {
                seen.push(ctx.page);
                return 'ok';
            },
        },
    ];
    const tools = buildOpsTools({ state: {} as AgentState, page: holder, opsTools: ops });
    const target = tools.find((t) => t.name === 'appCardExists')!;

    await target.invoke({});
    holder.current = p2;
    await target.invoke({});

    expect(seen).toEqual([p1, p2]);
});
```

**1f. 把 `agent/chat/ops-tools.spec.ts` 里 2 处 `page: {} as never`（第 23、50 行）改成 `page: { current: {} as never }`。**

**1g. 把 `agent/chat/interrupt.spec.ts:28` 的 `page: {} as never` 改成 `page: { current: {} as never }`。**

**1h. 把 `agent/chat/runner.spec.ts` 里 6 处 `page: {} as never`（第 41、72、102、130、164、202 行）改成 `page: { current: {} as never }`。**

- [ ] **Step 2: 跑测试确认它失败**

Run: `npx tsc --noEmit`
Expected: FAIL —— 大量错误集中在 `page: { current: {} as never }` 不能赋给 `Page`（`CapabilityToolContext.page` 等仍是 `Page`），以及 `holder` 不能赋给 `Page`。这正是「替换尚未落地」的信号。

- [ ] **Step 3: 写最小实现**

**3a. `agent/chat/capability-tools.ts` —— 第 12 行把 `import type { Page } from '@playwright/test';` 换成：**

```ts
import type { PageHolder } from './browser-session';
```

**3b. `agent/chat/capability-tools.ts` 第 97 行，`CapabilityToolContext` 内：**

```ts
    /** 当前页面持有者；工具体执行时读 .current，故重建页面无需重装工具 */
    page: PageHolder;
```

**3c. `agent/chat/capability-tools.ts` 的 `configFor` 内，把 `page: ctx.page,` 改为：**

```ts
            page: ctx.page.current,
```

**3d. `agent/chat/ops-tools.ts` —— 第 8 行把 `import type { Page } from '@playwright/test';` 换成：**

```ts
import type { PageHolder } from './browser-session';
```

**3e. `agent/chat/ops-tools.ts` 第 17 行：**

```ts
    /** 当前页面持有者；工具体执行时读 .current */
    page: PageHolder;
```

**3f. `agent/chat/ops-tools.ts` 第 38 行：**

```ts
                const result = await op.handler({ page: ctx.page.current, state: ctx.state }, args);
```

**3g. `agent/chat/runner.ts` —— 把第 37-45 行的 `ChatRunnerOptions` 头部改为（`Page` import 仍需保留，Task 3 的 `restartBrowser` 回调用到）：**

```ts
export interface ChatRunnerOptions {
    env: LoginEnv;
    /** 页面持有者；工具执行时读 .current，重启浏览器无需重装工具 */
    page: PageHolder;
    model: BaseChatModel;
```

并在文件顶部的 chat 内部 import 区加：

```ts
import type { PageHolder } from './browser-session';
```

- [ ] **Step 4: 跑测试确认它通过**

Run: `npx tsc --noEmit`
Expected: 无输出（退出码 0）。

Run: `npx playwright test agent/chat/capability-tools.spec.ts agent/chat/ops-tools.spec.ts agent/chat/interrupt.spec.ts agent/chat/runner.spec.ts --workers=1 --reporter=list`
Expected: PASS —— 全部通过，含新增的两条「执行时读持有者」回归。

- [ ] **Step 5: 提交**

```bash
git add agent/chat/capability-tools.ts agent/chat/capability-tools.spec.ts agent/chat/ops-tools.ts agent/chat/ops-tools.spec.ts agent/chat/interrupt.spec.ts agent/chat/runner.ts agent/chat/runner.spec.ts
git commit -m "refactor(chat): page 传递改为 PageHolder，工具在执行时读 .current"
```

---

### Task 3: `restart_browser` 工具、白名单登记与 runner 装配

把 `restart()` 暴露给模型，并让它**不走确认门**——靠新增第三张白名单 `SCAFFOLD_TOOLS` 实现（不污染 `READONLY_OPS` 的「无副作用」语义）。

**Files:**
- Create: `agent/chat/browser-tools.ts`
- Modify: `agent/chat/capability-tools.ts:87-92`（`READONLY_OPS` 之后、`isDestructiveTool` 之前插入 `SCAFFOLD_TOOLS`）
- Modify: `agent/chat/runner.ts`（`ChatRunnerOptions` 新增 `restartBrowser?`；装配处挂工具）
- Test: `agent/chat/capability-tools.spec.ts`、`agent/chat/runner.spec.ts`

**Interfaces:**
- Consumes: Task 1 的 `PageHolder`；Task 2 的 `isDestructiveTool` 所在文件；`runner.ts` 的 `wrapWithConfirmGate` / `listTools` / `turn(input: string)`。
- Produces:
  - `buildRestartBrowserTool(restart: () => Promise<Page>): StructuredToolInterface`，工具名 `restart_browser`，无入参。
  - `isDestructiveTool('restart_browser') === false`
  - `ChatRunnerOptions.restartBrowser?: () => Promise<Page>`

- [ ] **Step 1: 写失败的测试**

**1a. 在 `agent/chat/capability-tools.spec.ts` 的 `isDestructiveTool` 用例里加断言。** 在第一个用例（第 19-25 行）末尾追加：

```ts
    expect(isDestructiveTool('restart_browser')).toBe(false);
```

**1b. 在 `agent/chat/runner.spec.ts` 顶部 import 区加：**

```ts
import { buildRestartBrowserTool } from './browser-tools';
```

**1c. 在 `agent/chat/runner.spec.ts` 末尾追加三条用例：**

```ts
test('restart_browser 是可用结构化工具：无入参、描述写明触发时机', () => {
    const tool = buildRestartBrowserTool(async () => ({}) as never);

    expect(tool.name).toBe('restart_browser');
    expect(tool.description).toContain('已关闭');
    expect(tool.description).toContain('不要调用');
});

test('runner 仅在传入 restartBrowser 时挂上 restart_browser', () => {
    const withRestart = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model: new MockChatModel(''),
        restartBrowser: async () => ({}) as never,
        logger: silentLogger,
    });
    expect(withRestart.listTools().map((t) => t.name)).toContain('restart_browser');

    const withoutRestart = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model: new MockChatModel(''),
        logger: silentLogger,
    });
    expect(withoutRestart.listTools().map((t) => t.name)).not.toContain('restart_browser');
});

test('restart_browser 不走确认门：模型调用时直接执行，不触发 confirm', async () => {
    let restarts = 0;
    let confirms = 0;
    const model = new MockChatModel([
        { toolCalls: [{ id: 'r1', name: 'restart_browser', args: {} }] },
        { text: '环境已恢复' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        restartBrowser: async () => {
            restarts += 1;
            return {} as never;
        },
        confirm: async () => {
            confirms += 1;
            return true;
        },
        logger: silentLogger,
        checkpointer: new MemorySaver(),
    });

    await runner.turn('页面已关闭，请恢复环境');

    expect(restarts).toBe(1);
    expect(confirms).toBe(0); // 未走 interrupt，故 confirm 一次都没被调用
});
```

- [ ] **Step 2: 跑测试确认它失败**

Run: `npx playwright test agent/chat/capability-tools.spec.ts agent/chat/runner.spec.ts --workers=1 --reporter=list`
Expected: FAIL —— `Cannot find module './browser-tools'`；且 `isDestructiveTool('restart_browser')` 现返回 `true`（断言失败）。

- [ ] **Step 3: 写最小实现**

**3a. 创建 `agent/chat/browser-tools.ts`：**

```ts
/**
 * 浏览器脚手架工具：把 BrowserSession.restart() 暴露给模型。
 * 当其它工具报错提示页面/浏览器/上下文已关闭时，模型据此自救；
 * 正常任务不应调用它（见工具描述）。已登记为 SCAFFOLD_TOOLS，不走确认门。
 */
import { tool } from '@langchain/core/tools';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { z } from 'zod';
import type { Page } from '@playwright/test';

/** 构造 restart_browser 工具；工具在执行时调用传入的 restart。 */
export function buildRestartBrowserTool(restart: () => Promise<Page>): StructuredToolInterface {
    return tool(
        async () => {
            try {
                await restart();
            } catch (error) {
                // 不吞错：否则模型会以为环境已恢复而反复重试。
                throw new Error(
                    `浏览器重建失败：${error instanceof Error ? error.message : String(error)}`
                );
            }
            return '已重建浏览器会话并重新登录';
        },
        {
            name: 'restart_browser',
            description:
                '重建浏览器会话并重新登录被测站点。当其它工具报错提示浏览器/页面/上下文已关闭时，调用本工具恢复环境后重试。正常执行任务时不要调用。',
            schema: z.object({}),
        }
    );
}
```

**3b. `agent/chat/capability-tools.ts` —— 在 `READONLY_OPS`（第 87 行）与 `isDestructiveTool`（第 89 行）之间插入 `SCAFFOLD_TOOLS`，并把 `isDestructiveTool` 改为：**

```ts
/** 本地脚手架工具：作用于测试运行环境（浏览器会话等），不改被测产品配置，无需确认。 */
const SCAFFOLD_TOOLS = new Set<string>(['restart_browser']);

export function isDestructiveTool(name: string): boolean {
    if (CAPABILITY_NAMES.has(name) || SCAFFOLD_TOOLS.has(name)) return false;
    return !READONLY_OPS.has(name);
}
```

**3c. `agent/chat/runner.ts` —— 在 `ChatRunnerOptions` 内 `page` 之后新增：**

```ts
    /** 重建浏览器会话的回调；缺省不挂 restart_browser 工具 */
    restartBrowser?: () => Promise<Page>;
```

**3d. `agent/chat/runner.ts` —— 在 import 区加：**

```ts
import { buildRestartBrowserTool } from './browser-tools';
```

**3e. `agent/chat/runner.ts` —— 把装配那一行（现第 147 行）改为：**

```ts
        const restartTools = options.restartBrowser
            ? [buildRestartBrowserTool(options.restartBrowser)]
            : [];
        this.tools = this.wrapWithConfirmGate([...capabilityTools, ...opsTools, ...restartTools]);
```

（`wrapWithConfirmGate` 对非破坏性工具原样返回，`restart_browser` 已在 `SCAFFOLD_TOOLS` 中，故不会被包裹——无需改该方法。）

- [ ] **Step 4: 跑测试确认它通过**

Run: `npx playwright test agent/chat/capability-tools.spec.ts agent/chat/runner.spec.ts --workers=1 --reporter=list`
Expected: PASS —— 含新增三条用例与 `isDestructiveTool` 白名单回归（`addApp` / `sendProxyRequest` 仍为 `true`）。

Run: `npx tsc --noEmit`
Expected: 无输出（退出码 0）。

- [ ] **Step 5: 提交**

```bash
git add agent/chat/browser-tools.ts agent/chat/capability-tools.ts agent/chat/capability-tools.spec.ts agent/chat/runner.ts agent/chat/runner.spec.ts
git commit -m "feat(chat): 新增 restart_browser 工具并登记 SCAFFOLD_TOOLS 免确认"
```

---

### Task 4: `main.ts` 接 `BrowserSession`

把入口从「手拉浏览器 + 传裸 page」换成「`BrowserSession` 持有生命周期 + 传 holder」，并透传 `restartBrowser`。

**Files:**
- Modify: `agent/chat/main.ts:6-7`（import）、`:46-60`（`buildRunnerOptions`）、`:63-87`（`main()`）
- Test: `agent/chat/main.spec.ts:24-34`（**非机械改动**：位置参数与断言形态都变）

**Interfaces:**
- Consumes: Task 1 的 `BrowserSession` / `PageHolder`；Task 3 的 `ChatRunnerOptions.restartBrowser`。
- Produces: `buildRunnerOptions(env: LoginEnv, page: PageHolder, model: BaseChatModel, opts?: BuildSessionOptionsInput & { restartBrowser?: () => Promise<Page> }): ChatRunnerOptions`

- [ ] **Step 1: 写失败的测试**

把 `agent/chat/main.spec.ts` 第 24-34 行整段用例替换为：

```ts
test('buildRunnerOptions 组装 env/page/model + 会话参数，并透传 restartBrowser', () => {
    const model = new MockChatModel('');
    const holder = { current: {} as never };
    const restart = async () => ({}) as never;

    const opts = buildRunnerOptions(ENV, holder, model, { maxHopsPerTurn: 7, autoApprove: true, restartBrowser: restart });

    expect(opts.env).toBe(ENV);
    expect(opts.model).toBe(model);
    // page 现为持有者：断言引用同一性（不再需要 Playwright 1.61 的 Page 特判绕行）
    expect(opts.page).toBe(holder);
    expect(opts.maxHopsPerTurn).toBe(7);
    expect(opts.autoApprove).toBe(true);
    expect(opts.restartBrowser).toBe(restart);
});
```

- [ ] **Step 2: 跑测试确认它失败**

Run: `npx playwright test agent/chat/main.spec.ts --workers=1 --reporter=list`
Expected: FAIL —— `buildRunnerOptions` 第三处参数（`page`）类型不符、`restartBrowser` 未被透传。

- [ ] **Step 3: 写最小实现**

**3a. `agent/chat/main.ts` 第 6-7 行：** 删掉 `import { chromium } from '@playwright/test';`，保留 `import type { Page } from '@playwright/test';`（供 `restartBrowser` 的返回类型）。

**3b. `agent/chat/main.ts` 第 13 行：** 删掉 `import { performLogin } from '../utils/login';`。

**3c. `agent/chat/main.ts` 在 import 区加：**

```ts
import { BrowserSession } from './browser-session';
import type { PageHolder } from './browser-session';
```

**3d. `agent/chat/main.ts` 的 `BuildSessionOptionsInput` 与 `buildRunnerOptions`（第 39-60 行）改为：**

```ts
export interface BuildSessionOptionsInput {
    maxHopsPerTurn?: number;
    autoApprove?: boolean;
    outputRoot?: string;
    /** 重建浏览器会话的回调；透传给 ChatRunner 以挂 restart_browser */
    restartBrowser?: () => Promise<Page>;
}

/** 组装 ChatRunner 选项（不触发真实副作用，便于单测）。 */
export function buildRunnerOptions(
    env: LoginEnv,
    page: PageHolder,
    model: BaseChatModel,
    opts: BuildSessionOptionsInput = {}
): ChatRunnerOptions {
    return {
        env,
        page,
        model,
        maxHopsPerTurn: opts.maxHopsPerTurn,
        autoApprove: opts.autoApprove ?? false,
        outputRoot: opts.outputRoot,
        restartBrowser: opts.restartBrowser,
    };
}
```

**3e. `agent/chat/main.ts` 的 `main()`（第 63-87 行）改为：**

```ts
/** 启动对话式 Agent：拉起浏览器、登录、进入 REPL。 */
export async function main(): Promise<void> {
    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    const env = loadLoginEnv(process.env.ENV_FILE ?? 'login.env');
    const model = createChatModel();
    const { maxHops, autoApprove } = parseChatEnv(process.env);

    clearTools();
    registerOpsTools();

    const session = new BrowserSession({ env });
    try {
        await session.start();

        const runner = new ChatRunner(
            buildRunnerOptions(env, session.holder, model, {
                maxHopsPerTurn: maxHops,
                autoApprove,
                restartBrowser: () => session.restart(),
            })
        );
        console.log(
            `对话式 Agent 已就绪（maxHops=${maxHops}, autoApprove=${autoApprove}）。输入 /help 查看命令，/exit 退出。`
        );
        await runRepl(runner);
    } finally {
        // 幂等：浏览器已崩时 close() 不会二次抛错掩盖主流程
        await session.close();
    }
}
```

- [ ] **Step 4: 跑测试确认它通过**

Run: `npx playwright test agent/chat/main.spec.ts --workers=1 --reporter=list`
Expected: PASS，2 passed。

Run: `npx tsc --noEmit`
Expected: 无输出（退出码 0）。

- [ ] **Step 5: 提交**

```bash
git add agent/chat/main.ts agent/chat/main.spec.ts
git commit -m "refactor(chat): 入口改用 BrowserSession，透传 restartBrowser"
```

---

### Task 5: 全量回归

把 spec §6.D 的回归面跑一遍，确认接口替换没伤到既有行为。

**Files:**
- 无新增/修改；只跑验证。

**Interfaces:**
- Consumes: Task 1-4 的全部产物。
- Produces: 一份绿的回归结果（进入最终评审的前置）。

- [ ] **Step 1: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无输出（退出码 0）。若有任何 `Page` / `PageHolder` 不匹配报错，回到对应 Task 补齐——这正是 spec §9 风险表第 1 行的编译期兜底。

- [ ] **Step 2: 精确跑本仓 chat 相关 spec**

Run: `npx playwright test agent/chat/browser-session.spec.ts agent/chat/capability-tools.spec.ts agent/chat/ops-tools.spec.ts agent/chat/interrupt.spec.ts agent/chat/runner.spec.ts agent/chat/main.spec.ts --workers=1 --reporter=list`
Expected: PASS —— 全绿。

> ⚠️ **不要**整跑 `npx playwright test agent`（含真实扫描/项目生成副作用，是既有教训）。如需补跑 `graph` / `repl` / `tool-guard` 等 spec，逐个点名。

- [ ] **Step 3: 人工核对确认门未被放宽**

Run: `git diff 5a1090f -- agent/chat/capability-tools.ts`
Expected: 唯一的行为性改动是 `isDestructiveTool` 新增 `SCAFFOLD_TOOLS` 分支与 `configFor` 的 `.current`；`READONLY_OPS` 与 `CAPABILITY_NAMES` 内容**未变**。

- [ ] **Step 4: 提交（若有残留改动）**

```bash
git status --short
# 若无改动则跳过；如有 spec 补跑中发现的必要修补，单独提交：
git add -A agent/chat
git commit -m "test(chat): 浏览器会话可重启回归补齐"
```

---

## 完成后

- 本计划的四个提交（Task 1 / 2 / 3 / 4）即为 spec §9「回滚方案」的回滚单元；`git revert` 任一或全部可回到 `5a1090f`。
- 姊妹 spec `2026-10-16-hierarchical-supervisor-agents-design.md` **在本计划落地后**才开工——其 §8 的「page 参数说明（前置事实）」即指本次改动。
