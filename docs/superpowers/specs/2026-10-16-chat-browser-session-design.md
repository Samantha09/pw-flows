# 对话式 Agent 浏览器会话可重启 — 设计说明（spec）

- 日期：2026-10-16
- 状态：待评审
- 相关：`agent/chat/`（`main.ts` / `runner.ts` / `capability-tools.ts` / `ops-tools.ts` / `tool-guard.ts`）、`agent/utils/login.ts`、`docs/superpowers/specs/2026-10-16-hierarchical-supervisor-agents-design.md`（姊妹 spec，二者触及同一批文件，见 §8.2 落地顺序）

---

## 1. 背景与目标

### 1.1 背景

`agent/chat` 只在**启动时**拉一次浏览器（`main.ts:72-77`）：

```ts
const browser = await chromium.launch({ headless: false });
const context = await browser.newContext({ ignoreHTTPSErrors: env.ignoreHttpsErrors });
const page = await context.newPage();
await page.goto(env.baseUrl, { waitUntil: 'domcontentloaded' });
await performLogin(page, env);
```

这个 `page` 随后以**值传递**的方式一次性交给 `ChatRunner`（`runner.ts:133`、`runner.ts:143`），再分发给能力工具（`capability-tools.ts:143`）与 ops 工具（`ops-tools.ts:38`）。

后果：**page 一旦失效（窗口被关、导航崩溃、浏览器进程退出），整条会话即报废**——没有任何对象持有 browser/context 的生命周期，也没有任何工具能重建它。REPL 会持续回「浏览器 page 已关闭，请重启环境」，用户只能整进程重启。

模型侧其实是**能感知**这次故障的：langgraph 的 `ToolNode` 默认 `handleToolErrors: true`，工具抛出的 `Target page, context or browser has been closed` 会被包成 `ToolMessage` 回喂，模型看得到失败。它缺的只是**一个能自救的工具**。

### 1.2 目标

1. **会话可自愈**：page 失效后，模型能自行调用一个工具重建「浏览器 + 上下文 + 页面 + 登录」，并继续本轮任务，无需用户重启进程。
2. **page 从「传值」改为「执行时读持有者」**：用一个可变持有者（`PageHolder`）替代裸 `Page` 参数，使重建后**无需重装任何工具**即可生效。
3. **零回归**：确认门、interrupt 闭环、`MemorySaver`、日志、`/status` 等既有行为不变。

### 1.3 非目标（YAGNI）

- ❌ 不做「page 挂了自动静默重建」——见 §3.3，本次**由模型显式触发**。
- ❌ 不做多 page / 多 context 池、不做标签页管理。
- ❌ 不做失败重试、不做重启次数上限（模型与 `maxHops` 自然兜底）。
- ❌ 不改被测产品配置，不碰 `maf/` 下稳定代码（CLAUDE.md §7）。
- ❌ 不做「重启后恢复中断中的图状态」——重启发生在两次工具调用之间，不跨越 interrupt。

### 1.4 范围

只动 `agent/chat/` 与 `agent/utils/login.ts` 的**复用**（不改其实现）。被测产品、`maf/`、主路线测试（`*.route.ts` / `*.spec.ts`）不在范围内。`agent/nodes/*` 内的节点因为一律经 `configurable.page` 拿 page，本次**不动**。

---

## 2. 术语与约束

| 术语 | 含义 |
|---|---|
| `PageHolder` | 一个 `{ current: Page }` 的可变盒子；工具在执行时读 `.current`，重启只换盒子内容，不换工具 |
| `BrowserSession` | 浏览器生命周期持有者：`start()` / `restart()` / `close()` |
| 脚手架工具 | 作用于**测试运行环境**（浏览器会话等）、不改被测产品配置的工具，无需确认门 |

### 2.1 硬约束

1. **框架优先**：能用既有机制就不新造（全局约束）。本设计的核心正是**复用**「工具在执行时读 `configurable.page`」这一既有事实，而不是新造热更新管线。
2. **`restart_browser` 不走确认门**（用户已决策）。它会重新登录被测产品，但重建的是测试脚手架、不改产品配置；且它恰恰是 page 挂掉后的自救动作，再弹 y/n 反而添乱。
3. **改动只到「page 的传递方式」**：不修改任何节点的业务逻辑、提示词或 `pendingFixes` / `errors` 等状态语义。
4. **中文**：提示词、代码注释、日志、`test.step` 名称一律中文（CLAUDE.md §1）。
5. **不自动 `git commit`**（CLAUDE.md §3）。

### 2.2 已核实的代码事实（实现以此为准）

| 事实 | 结论 | 依据 |
|---|---|---|
| page 是否在**工具执行时**才被读取 | **是**。能力工具在工具体内调 `nodes[name](ctx.state, configFor(name))`，`configFor` 此时才把 `ctx.page` 写进 `configurable`；ops 工具同理在 body 内读 `ctx.page` | `capability-tools.ts:141-148,153`；`ops-tools.ts:38` |
| 确认门的判定位置 | `confirmDestructive` 内部 `if (!isDestructiveTool(name) \|\| opts.autoApprove) return null` —— **按名字判定**，与工具是否来自能力/ops 无关 | `tool-guard.ts:44-58`（判定在 `:49`） |
| 破坏性判定的数据源 | `isDestructiveTool` = `CAPABILITY_NAMES` 白名单（免确认）+ `READONLY_OPS` 白名单（免确认），其余 **fail-closed 视为破坏性** | `capability-tools.ts:76-92` |
| 工具集装配点 | `runner.ts:147` 把 `[...capabilityTools, ...opsTools]` 一起过 `wrapWithConfirmGate`；后者对**非破坏性工具原样返回** | `runner.ts:147,169-188` |
| 登录函数可复用 | `performLogin(page, env)` 已导出，纯 page 入参 | `agent/utils/login.ts:62` |
| 测试注入约定 | 能力/ops 工具测试以 `page: {} as never` 注入假 page，从不进真浏览器 | `capability-tools.spec.ts:8`、`ops-tools.spec.ts:23`、`runner.spec.ts:41` 等 |

---

## 3. 设计（组件）

### 3.1 新增 `agent/chat/browser-session.ts`

```ts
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
    /** 工具执行时读 .current 取当前 page */
    readonly holder: PageHolder;

    /** 首次启动：launch → newContext → newPage → goto → login；写 holder.current。返回新 page。 */
    async start(): Promise<Page>;

    /** 重建：关旧 browser（吞错）→ start()。返回新 page。 */
    async restart(): Promise<Page>;

    /** 关闭并释放；幂等，重复调用安全。 */
    async close(): Promise<void>;
}
```

要点：

- `restart()` 里关闭旧 browser **必须吞错**——旧实例往往已经死了，`close()` 会 reject；吞掉才能保证重启不因「清理失败」而失败（与 CLAUDE.md §6「还原段失败只记日志不抛错」同源）。
- `holder` 是**同一个对象引用**，`restart()` 只改 `holder.current`，不替换 holder 本身。这是「工具无需重装」的关键。
- `launch` / `login` 可注入：单测注入假实现，**不拉真浏览器、不跑真登录**。
- 重新登录复用 `performLogin(page, env)`，登录用的 `env` 由构造时传入，跨重启不变。

### 3.2 新增 `agent/chat/browser-tools.ts`

```ts
/** 构造 restart_browser 工具；session 提供重建能力，工具在执行时调用它。 */
export function buildRestartBrowserTool(restart: () => Promise<Page>): StructuredToolInterface;
```

- 工具名 `restart_browser`，无入参（`z.object({})`）。
- **描述须写明触发时机**（这是模型唯一的行为引导）：
  > 重建浏览器会话并重新登录被测站点。当其它工具报错提示浏览器/页面/上下文已关闭时，调用本工具恢复环境后重试。正常执行任务时不要调用。
- 成功返回中文摘要：`已重建浏览器会话并重新登录`。
- 失败（重建仍失败）时，把底层英文错误包成中文再抛（`浏览器重建失败：…`），交由 `ToolNode` 回喂模型；**不吞掉**，否则模型会以为环境已恢复而反复重试。

### 3.3 触发方式：模型显式调用（已决策）

不在 runner 里做 `page.isClosed()` 探测式自动恢复。理由：

- 自动恢复是**隐式**行为，破坏性 ops 场景下自动重登会在用户不知情时产生一次真实登录流量；
- 显式工具与现有 7 个能力工具同构，行为可预测、可单测、可 `--auto-approve` 语义一致；
- 模型**已经能感知** page 故障（§1.1），只是缺工具；补上工具即可闭环，不必再叠一层自动逻辑。

### 3.4 page 传递方式的改造

| 位置 | 现状 | 改为 |
|---|---|---|
| `CapabilityToolContext.page` | `Page` | `PageHolder`；`configFor` 内取 `ctx.page.current` |
| `OpsToolsContext.page` | `Page` | `PageHolder`；工具体内取 `ctx.page.current` |
| `ChatRunnerOptions.page` | `Page` | `PageHolder` |
| `ChatRunnerOptions` | — | 新增可选 `restartBrowser?: () => Promise<Page>` |

因为读取点在**工具体内**（事实 §2.2 第 1 条），且 body 每次执行都重新取值，所以 `holder.current` 一变，**下一个**工具调用即用新 page，无需重装图或工具。

### 3.5 免确认门的登记

`restart_browser` 必须落进 `isDestructiveTool` 的**免确认**分支。现有结构是两张白名单：

- `CAPABILITY_NAMES`（7 个能力节点）——语义是「只生成产物/跑测，不改产品」；
- `READONLY_OPS`——语义是「仅查询/发现，**无副作用**」。

`restart_browser` 两者都不严格属于：它改的不是产品配置（不合 `CAPABILITY_NAMES` 的表述），但**有副作用**（不合 `READONLY_OPS` 的表述）。故**新增第三张白名单**，命名如实：

```ts
/** 本地脚手架工具：作用于测试运行环境（浏览器会话等），不改被测产品配置，无需确认。 */
const SCAFFOLD_TOOLS = new Set<string>(['restart_browser']);

export function isDestructiveTool(name: string): boolean {
    if (CAPABILITY_NAMES.has(name) || SCAFFOLD_TOOLS.has(name)) return false;
    return !READONLY_OPS.has(name);
}
```

不把 `restart_browser` 塞进 `READONLY_OPS`——那会让白名单的文档语义变成谎话，后续对着它判断「哪些 ops 是只读的」会踩坑。

---

## 4. 数据流

```
main()
  ├─ new BrowserSession({ env, logger })
  ├─ await session.start()                    → holder.current = page₀（已登录）
  ├─ new ChatRunner({ page: session.holder, restartBrowser: () => session.restart(), … })
  │     └─ 装配工具时把 buildRestartBrowserTool(restartBrowser) 一并挂上图
  └─ await runRepl(runner)

某一轮，page₀ 被关闭：
  模型调用 mine_page
    → 工具体读 holder.current === page₀
    → 节点抛「Target page… has been closed」
    → ToolNode 包成 ToolMessage 回喂（模型看到失败）

模型调用 restart_browser
    → 工具体执行 session.restart()
        → 关旧 browser（吞错）
        → launch → newContext → newPage → goto → performLogin
        → holder.current = page₁          ← 仅改盒子内容
    → 返回「已重建浏览器会话并重新登录」

模型重试 mine_page
    → 工具体读 holder.current === page₁   ← 零重装，自动生效
```

---

## 5. 错误处理

| 场景 | 行为 |
|---|---|
| 旧的 `browser.close()` 抛错 | 吞掉并记日志；重启继续（§3.1） |
| `start()` 内部（launch/goto/login）抛错 | 向上抛；`restart_browser` 包成中文错误再抛，交 `ToolNode` 回喂模型 |
| 模型未获知 page 已挂就调了工具 | 工具自身抛错 → `ToolNode` 回喂 → 模型据工具描述选择 `restart_browser` |
| `restart_browser` 被反复调用 | 不加计数器；由 `maxHopsPerTurn`（默认 25）与 REPL 现有兜底（`repl.ts:151`）自然收敛 |
| 会话结束 | `main()` 的 `finally` 改调 `session.close()`（幂等） |

**明确不做**：重启与 interrupt 的交互。重启发生在两次工具调用之间，不跨越 `interrupt()` 暂停点；若未来出现「中断挂起时 page 失效」的组合，另开任务。

---

## 6. 测试策略

沿用现有测试栈（`MockChatModel` + stub 节点 + `MemorySaver` + 真 `graph.invoke`；`page: {} as never`）。**新增测试全部不拉真浏览器、不跑真登录。**

### A. `browser-session.spec.ts`（注入假 launcher / 假 login）

| 要钉死的行为 | 怎么测 |
|---|---|
| `start()` 建页并登录 | 假 launcher 返回假 Browser→Context→Page；断言 `launch` 调用 1 次、`login` 调用 1 次、`holder.current` 是新 page |
| `restart()` 关旧、拉新、重登 | 断言旧 browser 的 `close` 被调用、`launch` 累计 2 次、`holder.current` **是新 page**（与旧 page 引用不等） |
| `restart()` 在旧 `close()` reject 时仍成功 | 假 browser 的 `close` 返回 reject；断言 `restart()` 正常 resolve 且 `holder.current` 已更新 |
| `close()` 幂等 | 连调两次不抛 |

### B. 「执行时读持有者」——本设计的核心回归

| 要钉死的行为 | 怎么测 | 对应设计 |
|---|---|---|
| 工具在**执行时**而非构造时读 page | `buildCapabilityTools({ page: holder, … , overrides: { mine_page: stub } })`，stub 记录 `config.configurable.page`；执行一次 → 改 `holder.current` → 再执行一次；断言两次记录到的 page **不同**（若在构造期捕获，两次会相同，测试即失败） | §3.4 |
| ops 工具同样即时读 page | 同上，用 `buildOpsTools` + stub ops | §3.4 |

### C. 工具登记与确认门

| 要钉死的行为 | 怎么测 |
|---|---|
| `restart_browser` 免确认 | `isDestructiveTool('restart_browser') === false` |
| 第三张白名单没有放宽其它工具 | `isDestructiveTool('addApp') === true`、`isDestructiveTool('sendProxyRequest') === true`（沿用现有断言，回归） |
| runner 挂上重启工具 | 传 `restartBrowser` 时 `listTools()` 含 `restart_browser`；不传时**不含** |
| 重启工具**不被** confirm 门包裹 | 传 `restartBrowser` + 一个「会 reject 的 confirm」，调用 `restart_browser` → 断言 **未**触发 confirm（`wrapWithConfirmGate` 对非破坏性工具原样返回） |

### D. 回归

- 现有 `agent/chat/*.spec.ts` 全绿（`main` / `repl` / `runner` / `graph` / `interrupt` / `capability-tools` / `ops-tools` / `tool-guard`）。
- `npx tsc --noEmit` 通过（CLAUDE.md §5）。
- **精确跑**指定 spec 文件——不整跑 `npx playwright test agent`（含真实扫描/项目生成的副作用，是既有教训）。

### E. 明确不测

真浏览器下的「关掉窗口再让它自愈」端到端。这属于真端到端验收，需人工介入（手动关窗口），成本高且脆——如需，单开 task。

---

## 7. 影响面（文件清单）

新增：

| 文件 | 职责 |
|---|---|
| `agent/chat/browser-session.ts` | `PageHolder` + `BrowserSession`（`start` / `restart` / `close`） |
| `agent/chat/browser-tools.ts` | `buildRestartBrowserTool` |
| `agent/chat/browser-session.spec.ts` | §6 A 组测试 |

修改：

| 文件 | 改动 |
|---|---|
| `agent/chat/main.ts` | 用 `BrowserSession` 持有生命周期；`buildRunnerOptions` 收 `PageHolder`；`finally` 改 `session.close()`；把 `session.restart` 传给 runner |
| `agent/chat/runner.ts` | `page: Page` → `page: PageHolder`；新增 `restartBrowser?`；装配时按有无该回调挂 `restart_browser` |
| `agent/chat/capability-tools.ts` | `ctx.page` → `ctx.page.current`；新增 `SCAFFOLD_TOOLS` 并折入 `isDestructiveTool` |
| `agent/chat/ops-tools.ts` | `ctx.page` → `ctx.page.current` |
| `agent/chat/*.spec.ts` | `page: {} as never` → `page: { current: {} as never }`（5 个文件：`capability-tools` / `ops-tools` / `interrupt` / `runner` / `main`，纯机械） |

**不改**：`agent/utils/login.ts`（仅复用其导出）、`agent/nodes/*`、`agent/chat/tool-guard.ts`（判定函数在 `capability-tools.ts`，白名单在那里扩）、`graph.ts`、`system.prompt.ts`。

---

## 8. 落地顺序与姊妹 spec 的关系

### 8.1 测试策略摘要

见 §6：A（会话生命周期）+ B（核心回归：执行时读持有者）+ C（登记与确认门）+ D（既有回归）。全部不依赖真浏览器。

### 8.2 与 `2026-10-16-hierarchical-supervisor-agents-design.md` 的关系

两份 spec 触及**同一批文件**（`runner.ts`、`capability-tools.ts`、`ops-tools.ts`）。顺序：

1. **本 spec 先落地**——它体量小、能立刻解除「page 挂了只能重启进程」的阻塞；且它是纯接口替换，不改变任何行为语义。
2. 层级重构 spec **后实现**，其 §8 文件清单已补记「page 参数为 `PageHolder`」这一前置事实，不必二次返工。

理由：层级重构若先做，本改动就要在**新结构**（子 Agent）上再改一遍 page 传递；反过来则只改一次，且层级重构从一开始就按持有者写法落笔。

---

## 9. 风险与回滚

| 风险 | 影响 | 缓解 |
|---|---|---|
| 漏改某个 `ctx.page` 读取点，重启后仍用旧 page | 自愈失效 | `tsc --noEmit` 会因类型不符直接报错（`Page` 与 `PageHolder` 不兼容），编译期兜底 |
| 测试里 `page: {} as never` 未同步改为 `{ current: … }` | 单测崩 | 类型检查 + §6 D 组回归捕获 |
| `restart_browser` 被模型误当作常规工具频繁调用 | 反复重建、无谓登录流量 | 工具描述显式写「正常执行任务时不要调用」；`maxHopsPerTurn` 兜底 |
| `SCAFFOLD_TOOLS` 白名单被后续误扩，放过真实破坏性工具 | 确认门形同虚设 | 白名单命名与注释写明「仅本地脚手架、不改被测产品」；§6 C 组断言它没放宽 `addApp`/`sendProxyRequest` |
| 重启时旧 browser 残留（close 被吞错） | 僵尸进程堆积 | 吞错仅记日志；真端到端人工观察，严重则后续加 `browser.process()?.kill()` |

**回滚方案**：`git revert` 本 spec 对应的提交即可——改动集中在 `agent/chat/` 的接口替换与两个新增文件，无 schema / 数据迁移，回滚无残留。上一个已知可用状态是 `feature/langgraph-agent` 的 `HEAD`（提交 `5a1090f`）。
