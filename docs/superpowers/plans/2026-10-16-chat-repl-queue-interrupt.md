# 对话 REPL 待发送队列与打断 — 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让对话式 Agent 的 REPL 在回合进行中仍可接收输入（进入待发送队列，回合结束后自动 FIFO 执行），并支持用户主动打断正在运行的回合，且打断不破坏会话。

**Architecture:** 把 `repl.ts` 的 `busy: boolean` 升级为三态 `mode: 'idle' | 'running' | 'confirming'` 的状态机，封装进一个新的、可脱离 readline 单测的 `ReplController` 类；队列用 `pump()` 非递归 `while` 循环驱动。`runner.ts` 的 `turn` 增加可选 `TurnOptions { signal, confirm }`，`signal` 透传给 LangGraph 的 `config.signal` 实现协作式中断，中断后以 `controller.signal.aborted`（而非错误名）判定收束，并补写补偿 `ToolMessage` 封住悬空 `tool_calls`。破坏性工具的确认门改为复用 REPL 的 readline（stdin 单一属主）。

**Tech Stack:** TypeScript（严格模式，`target ES2022` / `module Node16`）、Node `readline`、`@langchain/langgraph@0.2.74`（`config.signal` 协作取消）、`@langchain/core@0.3.80`、Playwright Test（`fixtures.ts` 的 `test`/`expect`）、`MockChatModel` 测试替身。

**Spec:** `docs/superpowers/specs/2026-10-16-chat-repl-queue-interrupt-design.md`

## Global Constraints

- 提示词、代码注释、日志、`test.step` 名称一律**中文**（CLAUDE.md §1）。
- TypeScript 严格模式，`target: ES2022`，`module: Node16`；变量/函数/类名用英文，文件名 kebab-case。
- **不新增 npm 依赖。**
- **`agent/chat/main.ts` 不改**：保持 `await runRepl(runner)` 接线；`signal`/`confirm` 通过 `turn` 入参注入。
- 中断判定**以我们自己持有的 `controller.signal.aborted` 为准**，禁止匹配错误名/message（框架可能抛 `Error("Abort")`，也可能抛 `DOMException AbortError`，已实证）。
- 破坏性工具确认门**必须复用 REPL 的 readline**，禁止再 `readline.createInterface(process.stdin)`（stdin 单一属主）。
- 改完必须 `npx tsc --noEmit` 通过。
- 跑测试**精确指定 spec 文件**，不整跑 `npx playwright test agent`（含真实扫描/项目生成副作用）。

## Review Focus

以下为 spec 暗示、但任务测试可能未完全覆盖、最易踩坑的输入/失败模式。每条已在本计划对应任务中钉上测试，或注明人工验证：

1. **running 下空行提交**——不应产生空回合：`enqueue` 忽略纯空白（Task 2 测试）。
2. **confirm 未决时回合抛错**——控制器不得卡死在 `confirming`：`executeTurn` 的 `finally` 复位 `pendingConfirm`/`mode`（Task 2 测试）。
3. **队列容量边界**——第 `MAX_QUEUE` 条成功、第 `MAX_QUEUE+1` 条被拒（Task 2 测试）。
4. **abort 落在 agent→tools 边界**——封尾后不得残留悬空 `tool_calls`（Task 1 测试，已由探测 S2/S3 钉死构造）。
5. **无 `signal` 的既有调用方零影响**——`turn(input)` 单参调用行为与现状一致（Task 1 回归，既有用例）。
6. **idle 下 Ctrl-C 语义不变**（缓冲区非空放弃续行 / 空则退出）——由 Task 3 的 `runRepl` 保留，依赖真 readline，不做单测，人工验证。

---

## 已实证的框架事实（探测结论，实现以此为准）

探测脚本 `probe-abort.ts`（已跑，未提交）在 `@langchain/langgraph@0.2.74` 下实测：

| 场景 | 结果 |
|---|---|
| 传入**已 abort** 的 signal（无中断） | `graph.invoke` 抛 `Error`（`name="Error"`, `message="Abort"`），检查点为空 |
| 中断（确认门 interrupt）后 `confirm` 内 abort 再 resume | 抛 `DOMException`（`name="AbortError"`, `code=20`, `message="This operation was aborted"`），确认回调被调用 1 次，检查点尾为 `['human','ai']`，**悬空 tool_calls = true** |
| 上例之后用**不带 signal 的干净 config** 执行封尾（`getState` → `updateState` 补 `ToolMessage`） | 检查点变为 `['human','ai','tool']`，**悬空 tool_calls = false** |

**结论：**（a）中断的错误形态**不可靠**，必须判 `signal.aborted`；（b）封尾算法有效且 `getState`/`updateState` 不受 signal 影响；（c）`config` 顶层 `signal` 键会被 `graph.invoke(input, options)` 读取为 `options.signal`。

---

## 文件结构

| 文件 | 职责 | 本计划动作 |
|---|---|---|
| `agent/chat/runner.ts` | 会话持有者：跑图、HITL 确认、取消收束 | 修改：`TurnOptions`；`turn`/`buildConfig`/`runGraph` 透传 `signal`；abort 分支收束；`sealDanglingToolCalls`；confirm 覆盖 |
| `agent/chat/runner.spec.ts` | runner 单测 | 修改：新增 ⑥⑦⑧ 三个用例 |
| `agent/chat/repl.ts` | REPL 输入解析与交互循环 | 修改：`decideLine` 纯函数 + `ReplController` 状态机 + 命令/帮助；`runRepl` 接线 |
| `agent/chat/repl.spec.ts` | REPL 单测 | 修改：保留 `feedLine` 5 例；新增 `decideLine` 与 `ReplController` 用例 |

不改：`main.ts`、`graph.ts`、`tool-guard.ts`、`capability-tools.ts`、`ops-tools.ts`、`browser-*.ts`。

---

## Task 1: runner.ts — signal 透传、abort 收束与检查点封尾

**Files:**
- Modify: `agent/chat/runner.ts`
- Test: `agent/chat/runner.spec.ts`

**Interfaces:**
- Produces（后续 Task 与 REPL 依赖）:
  - `export interface TurnOptions { signal?: AbortSignal; confirm?: (request: ConfirmRequest) => Promise<boolean>; }`
  - `async turn(input: string, opts?: TurnOptions): Promise<void>` —— 打断时**正常返回，不抛错**。
- Consumes: `ConfirmRequest`（`./tool-guard`，已存在）、`ToolMessage`/`AIMessage`（`@langchain/core/messages`）。

- [ ] **Step 1: 写失败测试**

在 `agent/chat/runner.spec.ts` 末尾追加（文件顶部现有 import 已含 `zod`、`tool`、`MemorySaver`、`AIMessage`/`ToolMessage` 类型、`MockChatModel`、`ChatRunner`；需在 `import type { AIMessage, ToolMessage } from '@langchain/core/messages';` 保持不变，`ToolMessage` 值导入按下方新增）：

```ts
import { ToolMessage } from '@langchain/core/messages';

test('⑥ 打断：signal 透传 → turn 正常收束、图被截断、无悬空 tool_calls', async () => {
    const sideEffects: string[] = [];
    const del: StructuredToolInterface = tool(
        async () => {
            sideEffects.push('ran');
            return '已删除';
        },
        { name: 'deleteAllDrawerRulesExceptBuiltin', description: '删除', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 't1', name: 'deleteAllDrawerRulesExceptBuiltin', args: {} }] },
        { text: '好的' },
    ]);
    const controller = new AbortController();
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [del],
    });

    await expect(
        runner.turn('删除规则', {
            signal: controller.signal,
            confirm: async () => {
                controller.abort();
                return false;
            },
        })
    ).resolves.toBeUndefined();

    // 图被截断：确认后 resume 即被打断，第二轮模型调用从未发生
    expect(model.calls.length).toBe(1);
    // 被打断的工具未执行，无副作用
    expect(sideEffects).toEqual([]);
    // 封尾：悬空 tool_calls 已被补偿 ToolMessage 应答
    const answered = new Set(
        runner.messages.filter((m) => m.getType() === 'tool').map((m) => (m as ToolMessage).tool_call_id)
    );
    const dangling = runner.messages.some(
        (m) => m.getType() === 'ai' && ((m as AIMessage).tool_calls ?? []).some((c) => !answered.has(c.id ?? ''))
    );
    expect(dangling).toBe(false);
    expect(runner.messages.some((m) => m.getType() === 'tool' && String(m.content).includes('已打断'))).toBe(true);
});

test('⑦ 打断后可续跑：下一轮不抛、尾部无 dangling', async () => {
    let modelCalls = 0;
    const model = new MockChatModel(() => {
        modelCalls += 1;
        if (modelCalls === 1) {
            return { toolCalls: [{ id: 't1', name: 'deleteAllDrawerRulesExceptBuiltin', args: {} }] };
        }
        return { text: '好的' };
    });
    const del: StructuredToolInterface = tool(async () => '已删除', {
        name: 'deleteAllDrawerRulesExceptBuiltin',
        description: '删除',
        schema: z.object({}),
    });
    const controller = new AbortController();
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [del],
    });

    await runner.turn('删除规则', {
        signal: controller.signal,
        confirm: async () => {
            controller.abort();
            return false;
        },
    });

    // 被封尾后的会话可继续使用，且真实模型不会因悬空 tool_use 报 400
    await expect(runner.turn('再来一句')).resolves.toBeUndefined();
    const answered = new Set(
        runner.messages.filter((m) => m.getType() === 'tool').map((m) => (m as ToolMessage).tool_call_id)
    );
    const dangling = runner.messages.some(
        (m) => m.getType() === 'ai' && ((m as AIMessage).tool_calls ?? []).some((c) => !answered.has(c.id ?? ''))
    );
    expect(dangling).toBe(false);
});

test('⑧ turn 传入的 confirm 覆盖构造时的 confirm', async () => {
    let constructed = 0;
    let passed = 0;
    const del: StructuredToolInterface = tool(async () => '已删除', {
        name: 'deleteAllDrawerRulesExceptBuiltin',
        description: '删除',
        schema: z.object({}),
    });
    const model = new MockChatModel([
        { toolCalls: [{ id: 't1', name: 'deleteAllDrawerRulesExceptBuiltin', args: {} }] },
        { text: '好的' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: { current: {} as never },
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [del],
        confirm: async () => {
            constructed += 1;
            return true;
        },
    });

    await runner.turn('删除规则', {
        confirm: async () => {
            passed += 1;
            return false;
        },
    });

    expect(passed).toBe(1);
    expect(constructed).toBe(0);
});
```

> 说明：`ToolMessage` 已在文件顶部以 `import type` 引入（仅类型）；上面新增的**值导入**用于封尾断言对象构造前的类型守卫——若与顶部 `import type` 冲突，改为合并到顶部 `import { ToolMessage } from '@langchain/core/messages';`（值导入），并保留 `import type { AIMessage } from '@langchain/core/messages';`。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/runner.spec.ts --workers=1 --reporter=list`
Expected: 新增 3 例 FAIL —— 报错含 `opts`/`signal` 相关类型或运行时错误（当前 `turn` 只接受 1 个参数，`signal` 未透传，`sealDanglingToolCalls` 不存在）。既有用例仍应 PASS。

- [ ] **Step 3: 实现最小改动**

修改 `agent/chat/runner.ts`：

1) 顶部 import 追加 `ToolMessage`、`AIMessage` 值/类型：

```ts
import { HumanMessage, ToolMessage } from '@langchain/core/messages';
import type { AIMessage, BaseMessage } from '@langchain/core/messages';
```

2) 在 `recursionLimitFor` 之后新增 `TurnOptions`：

```ts
/** 单轮可选参数：打断信号与确认回调覆盖。 */
export interface TurnOptions {
    /** 打断信号；透传给 LangGraph 作为 config.signal */
    signal?: AbortSignal;
    /** 确认回调覆盖；缺省用构造时的 confirm */
    confirm?: (request: ConfirmRequest) => Promise<boolean>;
}
```

3) `turn` 改为接受 `opts`，透传 `signal` 与覆盖 `confirm`：

```ts
    /** 处理一句用户输入，跑完整个工具循环（含中断/续跑）。 */
    async turn(input: string, opts?: TurnOptions): Promise<void> {
        const config = this.buildConfig(opts?.signal);
        await this.runGraph(
            { messages: [new HumanMessage(input)] },
            config,
            { signal: opts?.signal, confirm: opts?.confirm ?? this.confirm }
        );
        this.syncMessages(await this.graph.getState(config));
        const lastAi = [...this.messages].reverse().find((m) => m.getType() === 'ai');
        if (lastAi && String(lastAi.content).trim()) {
            this.logger.log(`助手：${String(lastAi.content).trim()}`);
        }
    }
```

4) `runGraph` 增加第三参 `opts`，`catch` 增加 `signal.aborted` 分支，resume 用 `opts.confirm`：

```ts
    private async runGraph(
        payload: unknown,
        config: ReturnType<ChatRunner['buildConfig']>,
        opts: { signal?: AbortSignal; confirm: (request: ConfirmRequest) => Promise<boolean> }
    ): Promise<void> {
        let next = payload;
        for (;;) {
            try {
                await this.graph.invoke(next as never, config as never);
            } catch (err) {
                if (err instanceof GraphRecursionError) {
                    const warning = `（系统提示：已达单轮工具调用上限 ${this.maxHopsPerTurn}，本轮中止，请告知用户并等待下一步指示。）`;
                    this.logger.warn(warning);
                    await this.graph.updateState(config as never, { messages: [new HumanMessage(warning)] } as never);
                    return;
                }
                // 以我们自己持有的 signal 判定打断，不匹配错误名（框架可能抛 Error("Abort") 或 DOMException）
                if (opts.signal?.aborted) {
                    this.logger.warn('（本轮已被用户打断）');
                    await this.sealDanglingToolCalls();
                    return; // 打断是正常收束，不抛
                }
                throw err;
            }
            const snapshot = (await this.graph.getState(config as never)) as unknown as {
                next?: string[];
                tasks?: { interrupts?: { value?: unknown }[] }[];
            };
            const request = extractInterrupt(snapshot);
            if (!request) return;
            const accept = await opts.confirm(request);
            next = new Command({ resume: { accept } });
        }
    }
```

5) 新增 `sealDanglingToolCalls`（用**不带 signal 的干净 config**，探测 S3 已证其对 `getState`/`updateState` 有效）：

```ts
    /**
     * abort 可能停在「agent 节点产出带 tool_calls 的 AIMessage、tools 节点尚未应答」的边界，
     * 使检查点尾部悬空 tool_calls——下一轮真实模型 API 会因 tool_use 缺 tool_result 直接 400
     * （与 recursionLimitFor 注释所述同一类问题）。此处补写补偿 ToolMessage 封尾。
     */
    private async sealDanglingToolCalls(): Promise<void> {
        const config = this.buildConfig();
        const snapshot = (await this.graph.getState(config as never)) as unknown as {
            values?: { messages?: BaseMessage[] };
        };
        const messages = snapshot.values?.messages ?? [];
        const answered = new Set(
            messages.filter((m) => m.getType() === 'tool').map((m) => (m as ToolMessage).tool_call_id)
        );
        const sealed: ToolMessage[] = [];
        for (const m of messages) {
            if (m.getType() !== 'ai') continue;
            for (const call of (m as AIMessage).tool_calls ?? []) {
                if (call.id && !answered.has(call.id)) {
                    sealed.push(new ToolMessage({ tool_call_id: call.id, content: '（用户已打断本轮）' }));
                }
            }
        }
        if (sealed.length > 0) {
            await this.graph.updateState(config as never, { messages: sealed } as never);
        }
    }
```

6) `buildConfig` 增加可选 `signal`：

```ts
    private buildConfig(signal?: AbortSignal) {
        return {
            configurable: { thread_id: this.threadId },
            recursionLimit: recursionLimitFor(this.maxHopsPerTurn),
            ...(signal ? { signal } : {}),
        };
    }
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx playwright test agent/chat/runner.spec.ts --workers=1 --reporter=list`
Expected: 全部 PASS（既有 ①②③④⑤②b 与 restart_browser 用例 + 新增 ⑥⑦⑧）。

- [ ] **Step 5: 提交**

```bash
git add agent/chat/runner.ts agent/chat/runner.spec.ts
git commit -m "feat(chat): runner 支持 signal 打断与检查点封尾

turn 增加可选 TurnOptions{signal,confirm}，signal 透传 LangGraph config.signal；
中断以 signal.aborted 判定并正常收束（不抛），封尾补写补偿 ToolMessage 防悬空 tool_calls；
confirm 可由 turn 入参覆盖。"
```

---

## Task 2: repl.ts — decideLine 纯函数与 ReplController 状态机

**Files:**
- Modify: `agent/chat/repl.ts`
- Test: `agent/chat/repl.spec.ts`

**Interfaces:**
- Consumes: `TurnOptions`（Task 1 的 `./runner`）、`ConfirmRequest`（`./tool-guard`，已存在）。
- Produces（Task 3 依赖）:
  - `export type ReplMode = 'idle' | 'running' | 'confirming';`
  - `export type LineAction = { kind:'control'; command:'stop'|'clear' } | { kind:'confirm'; accept:boolean } | { kind:'enqueue'; text:string } | { kind:'feed' };`
  - `export function decideLine(mode: ReplMode, line: string): LineAction;`
  - `export const RUNNING_PROMPT: string;`
  - `export const MAX_QUEUE: number;`
  - `export interface ReplControllerOptions { session: ReplSession; out: (t:string)=>void; onPrompt: (p:string)=>void; onExit?: ()=>void; }`
  - `export class ReplController`，public 成员：`mode: ReplMode`、`buffer: string`、`queueLength: number`（getter）、`handleLine(line): void`、`interrupt(): void`、`abandonBuffer(): void`、`syncPrompt(): void`。
  - `export interface ReplSession { …; turn(input: string, opts?: TurnOptions): Promise<void>; }`（`turn` 增第二参）。

- [ ] **Step 1: 写失败测试**

在 `agent/chat/repl.spec.ts`：把首行 import 改为携带新符号，并**保留**现有 5 个 `feedLine` 用例不动，末尾追加：

```ts
import { test, expect } from '../../fixtures';
import { feedLine, decideLine, ReplController, MAX_QUEUE } from './repl';
import type { ReplSession } from './repl';
```

```ts
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** 可控假会话：turn 返回可手动 resolve 的 promise，并记录 input / signal。 */
function makeControlledSession() {
    const started: { input: string; signal?: AbortSignal; resolve: () => void }[] = [];
    const session: ReplSession = {
        state: {} as never,
        messages: { length: 0 },
        reset() {},
        listTools() {
            return [];
        },
        turn(input, opts) {
            return new Promise<void>((resolve) => {
                started.push({ input, signal: opts?.signal, resolve });
            });
        },
    };
    return { session, started };
}

function makeController(session: ReplSession) {
    const lines: string[] = [];
    const controller = new ReplController({
        session,
        out: (t) => lines.push(t),
        onPrompt: () => {},
        onExit: () => {},
    });
    return { controller, lines };
}

test('decideLine：running 下只识别 /stop /interrupt /clear，其余原样入队', () => {
    expect(decideLine('running', '随便说点什么')).toEqual({ kind: 'enqueue', text: '随便说点什么' });
    expect(decideLine('running', '/stop')).toEqual({ kind: 'control', command: 'stop' });
    expect(decideLine('running', '  /stop  ')).toEqual({ kind: 'control', command: 'stop' });
    expect(decideLine('running', '/interrupt')).toEqual({ kind: 'control', command: 'stop' });
    expect(decideLine('running', '/clear')).toEqual({ kind: 'control', command: 'clear' });
    expect(decideLine('running', '/status')).toEqual({ kind: 'enqueue', text: '/status' });
});

test('decideLine：confirming 下 y/yes 接受，其余拒绝', () => {
    expect(decideLine('confirming', 'y')).toEqual({ kind: 'confirm', accept: true });
    expect(decideLine('confirming', 'YES')).toEqual({ kind: 'confirm', accept: true });
    expect(decideLine('confirming', 'n')).toEqual({ kind: 'confirm', accept: false });
    expect(decideLine('confirming', '')).toEqual({ kind: 'confirm', accept: false });
});

test('decideLine：idle 一律交给 feedLine', () => {
    expect(decideLine('idle', '你好')).toEqual({ kind: 'feed' });
    expect(decideLine('idle', '/status')).toEqual({ kind: 'feed' });
});

test('队列 FIFO：running 中提交入队，回合结束后自动逐条执行', async () => {
    const { session, started } = makeControlledSession();
    const { controller } = makeController(session);

    controller.handleLine('A');
    await tick();
    expect(started.map((s) => s.input)).toEqual(['A']);
    expect(controller.mode).toBe('running');

    controller.handleLine('B');
    controller.handleLine('C');
    await tick();
    expect(started.map((s) => s.input)).toEqual(['A']); // B/C 未启动
    expect(controller.queueLength).toBe(2);

    started[0].resolve();
    await tick();
    expect(started.map((s) => s.input)).toEqual(['A', 'B']);

    started[1].resolve();
    await tick();
    expect(started.map((s) => s.input)).toEqual(['A', 'B', 'C']);

    started[2].resolve();
    await tick();
    expect(controller.mode).toBe('idle');
});

test('打断：/stop 令当前回合 signal.aborted，队列保留并继续执行', async () => {
    const { session, started } = makeControlledSession();
    const { controller } = makeController(session);

    controller.handleLine('A');
    await tick();
    controller.handleLine('B');
    await tick();
    expect(started[0].signal?.aborted).toBe(false);

    controller.handleLine('/stop');
    expect(started[0].signal?.aborted).toBe(true);
    expect(controller.queueLength).toBe(1); // 队列保留

    started[0].resolve();
    await tick();
    expect(started.map((s) => s.input)).toEqual(['A', 'B']); // 打断后下一条仍被执行
});

test('Ctrl-C（interrupt）在 running 下等价 /stop', async () => {
    const { session, started } = makeControlledSession();
    const { controller } = makeController(session);

    controller.handleLine('A');
    await tick();
    controller.interrupt();
    expect(started[0].signal?.aborted).toBe(true);
});

test('/clear 清空待发送队列，已排队项永不启动', async () => {
    const { session, started } = makeControlledSession();
    const { controller } = makeController(session);

    controller.handleLine('A');
    await tick();
    controller.handleLine('B');
    controller.handleLine('C');
    await tick();

    controller.handleLine('/clear');
    expect(controller.queueLength).toBe(0);

    started[0].resolve();
    await tick();
    expect(started.map((s) => s.input)).toEqual(['A']); // B/C 永不启动
    expect(controller.mode).toBe('idle');
});

test('队列上限：第 MAX_QUEUE 条成功、第 MAX_QUEUE+1 条被拒', async () => {
    const { session } = makeControlledSession();
    const { controller, lines } = makeController(session);

    controller.handleLine('A');
    await tick();
    for (let i = 0; i < MAX_QUEUE; i++) controller.handleLine(`第${i}条`);
    expect(controller.queueLength).toBe(MAX_QUEUE);

    controller.handleLine('溢出');
    expect(controller.queueLength).toBe(MAX_QUEUE);
    expect(lines.some((l) => l.includes('已满'))).toBe(true);
});

test('running 下空行不入队', async () => {
    const { session } = makeControlledSession();
    const { controller } = makeController(session);

    controller.handleLine('A');
    await tick();
    controller.handleLine('');
    controller.handleLine('   ');
    expect(controller.queueLength).toBe(0);
});

test('确认门并入 readline：y 接受、空行拒绝', async () => {
    const results: boolean[] = [];
    const session: ReplSession = {
        state: {} as never,
        messages: { length: 0 },
        reset() {},
        listTools() {
            return [];
        },
        async turn(_input, opts) {
            results.push(await opts!.confirm!({ tool: 'x', argsText: '{}', question: '是否继续？[y/N] ' }));
        },
    };

    const c1 = makeController(session).controller;
    c1.handleLine('删除');
    await tick();
    expect(c1.mode).toBe('confirming');
    c1.handleLine('y');
    await tick();
    expect(results).toEqual([true]);

    const c2 = makeController(session).controller;
    c2.handleLine('删除');
    await tick();
    c2.handleLine('');
    await tick();
    expect(results).toEqual([true, false]);
});

test('confirming 下 Ctrl-C = 拒绝该确认，不强杀回合', async () => {
    const results: boolean[] = [];
    const session: ReplSession = {
        state: {} as never,
        messages: { length: 0 },
        reset() {},
        listTools() {
            return [];
        },
        async turn(_input, opts) {
            results.push(await opts!.confirm!({ tool: 'x', argsText: '{}', question: '是否继续？[y/N] ' }));
        },
    };
    const { controller } = makeController(session);
    controller.handleLine('删除');
    await tick();
    expect(controller.mode).toBe('confirming');

    controller.interrupt();
    await tick();
    expect(results).toEqual([false]);
});

test('confirm 未决时回合抛错：控制器不卡在 confirming，队列继续', async () => {
    const session: ReplSession = {
        state: {} as never,
        messages: { length: 0 },
        reset() {},
        listTools() {
            return [];
        },
        async turn(_input, opts) {
            await opts!.confirm!({ tool: 'x', argsText: '{}', question: 'q [y/N] ' });
            throw new Error('回合炸了');
        },
    };
    const { controller, lines } = makeController(session);
    controller.handleLine('删除');
    await tick();
    expect(controller.mode).toBe('confirming');

    controller.handleLine('y'); // 放行后回合抛错
    await tick();
    expect(controller.mode).toBe('idle'); // finally 复位，未卡死
    expect(lines.some((l) => l.includes('执行出错'))).toBe(true);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx playwright test agent/chat/repl.spec.ts --workers=1 --reporter=list`
Expected: 既有 5 个 `feedLine` 用例 PASS；新增用例 FAIL —— 报错含 `decideLine`/`ReplController`/`MAX_QUEUE` 未导出。

- [ ] **Step 3: 实现最小改动**

修改 `agent/chat/repl.ts`：

1) 顶部 import 与既有导出（`MAIN_PROMPT`/`CONT_PROMPT`/`feedLine`）保持不变，追加：

```ts
import type { ConfirmRequest } from './tool-guard';
import type { TurnOptions } from './runner';
```

2) `ReplSession.turn` 增第二参：

```ts
/** REPL 依赖的会话接口（结构化匹配 ChatRunner）。 */
export interface ReplSession {
    readonly state: AgentState;
    readonly messages: { length: number };
    reset(): void;
    listTools(): { name: string; description: string }[];
    turn(input: string, opts?: TurnOptions): Promise<void>;
}
```

3) 在 `feedLine` 之后新增常量与纯函数：

```ts
/** 回合进行中的提示符 */
export const RUNNING_PROMPT = '⏳ pw-flows> ';

/** 待发送队列上限 */
export const MAX_QUEUE = 50;

export type ReplMode = 'idle' | 'running' | 'confirming';

export type LineAction =
    | { kind: 'control'; command: 'stop' | 'clear' }
    | { kind: 'confirm'; accept: boolean }
    | { kind: 'enqueue'; text: string }
    | { kind: 'feed' }; // idle：交给 feedLine 处理

/** 依据 mode 决定一行输入的动作（纯函数，便于单测）。 */
export function decideLine(mode: ReplMode, line: string): LineAction {
    if (mode === 'running') {
        const t = line.trim();
        if (t === '/stop' || t === '/interrupt') return { kind: 'control', command: 'stop' };
        if (t === '/clear') return { kind: 'control', command: 'clear' };
        return { kind: 'enqueue', text: line };
    }
    if (mode === 'confirming') {
        return { kind: 'confirm', accept: /^y(es)?$/i.test(line.trim()) };
    }
    return { kind: 'feed' };
}
```

4) 更新 `HELP_TEXT`（新增 `/stop`、`/clear` 与队列提示）：

```ts
const HELP_TEXT = `可用命令：
  /help        显示本帮助
  /status      查看当前会话状态摘要（站点地图、产物、测试结果）
  /tools       列出当前可用工具
  /reset       清空对话历史（保留页面与环境）
  /stop        打断正在运行的回合（别名 /interrupt）
  /clear       清空待发送队列
  /exit        退出（别名 /quit）
提示：回合进行中仍可继续输入，提交的行会排队等待本轮结束后自动执行；以 \\ 结尾可续行；多行粘贴会整体作为一条输入。`;
```

5) 在 `describeState` 之后新增 `ReplController`（保留 `describeState`/`ReplIo` 不动）：

```ts
const QUEUE_PREVIEW_LEN = 40;

/** 队列回显用的单行预览（截断到 40 字符）。 */
function preview(text: string): string {
    const oneLine = text.replace(/\n/g, ' ');
    return oneLine.length > QUEUE_PREVIEW_LEN ? `${oneLine.slice(0, QUEUE_PREVIEW_LEN)}…` : oneLine;
}

export interface ReplControllerOptions {
    session: ReplSession;
    /** 回显一行文本 */
    out: (text: string) => void;
    /** 设置并重绘提示符 */
    onPrompt: (prompt: string) => void;
    /** /exit 触发 */
    onExit?: () => void;
}

/**
 * REPL 交互状态机：三态 mode + 待发送队列 + 打断 + 确认门并入 readline。
 * 不依赖 readline/IO，out 与 onPrompt 由调用方注入，便于单测。
 */
export class ReplController {
    mode: ReplMode = 'idle';
    /** idle 续行缓冲区 */
    buffer = '';

    private readonly session: ReplSession;
    private readonly out: (text: string) => void;
    private readonly onPrompt: (prompt: string) => void;
    private readonly onExit?: () => void;
    private queue: string[] = [];
    private currentAbort: AbortController | null = null;
    private pendingConfirm: ((accept: boolean) => void) | null = null;
    private pumping = false;
    private closed = false;

    constructor(options: ReplControllerOptions) {
        this.session = options.session;
        this.out = options.out;
        this.onPrompt = options.onPrompt;
        this.onExit = options.onExit;
    }

    get queueLength(): number {
        return this.queue.length;
    }

    /** 处理一行输入（readline 'line' 事件）。 */
    handleLine(line: string): void {
        if (this.closed) return;
        const action = decideLine(this.mode, line);
        switch (action.kind) {
            case 'confirm':
                this.resolveConfirm(action.accept);
                return;
            case 'control':
                if (action.command === 'stop') this.interrupt();
                else this.clearQueue();
                return;
            case 'enqueue':
                this.enqueue(action.text);
                return;
            case 'feed':
                this.feedIdle(line);
                return;
        }
    }

    /** 打断当前回合（Ctrl-C / /stop）。idle 语义由 runRepl 处理。 */
    interrupt(): void {
        if (this.mode === 'confirming') {
            // 拒绝该确认（不强杀回合），语义单一
            this.out('（已拒绝，本轮继续收尾）');
            this.resolveConfirm(false);
            return;
        }
        if (this.mode === 'running') {
            this.out('（正在打断本轮…）');
            this.currentAbort?.abort();
            return;
        }
        this.out('当前没有正在运行的回合。');
    }

    /** 放弃 idle 续行缓冲区（Ctrl-C）。 */
    abandonBuffer(): void {
        this.buffer = '';
    }

    /** 按当前 mode 设置提示符并重绘。 */
    syncPrompt(): void {
        if (this.mode === 'running') {
            this.onPrompt(RUNNING_PROMPT);
        } else if (this.mode === 'confirming') {
            // confirming 的提示符由 confirmHandler 发起时设置，这里不覆盖
        } else {
            this.onPrompt(this.buffer ? CONT_PROMPT : MAIN_PROMPT);
        }
    }

    private feedIdle(line: string): void {
        const parsed = feedLine(this.buffer, line);
        this.buffer = parsed.nextBuffer;
        if (parsed.command) {
            this.handleCommand(parsed.command);
            return;
        }
        if (parsed.submit === undefined) {
            this.syncPrompt();
            return;
        }
        this.enqueue(parsed.submit);
    }

    private enqueue(text: string): void {
        if (this.mode === 'confirming') return;
        if (text.trim() === '') return;
        if (this.queue.length >= MAX_QUEUE) {
            this.out(`待发送队列已满（${MAX_QUEUE} 条），本条未入队`);
            return;
        }
        this.queue.push(text);
        if (this.mode === 'running') {
            this.out(`已排队（第 ${this.queue.length} 条）：${preview(text)}`);
        }
        this.syncPrompt();
        void this.pump();
    }

    private clearQueue(): void {
        const n = this.queue.length;
        this.queue = [];
        this.out(`已清空待发送队列（丢弃 ${n} 条）`);
        this.syncPrompt();
    }

    private async pump(): Promise<void> {
        if (this.pumping) return;
        this.pumping = true;
        while (!this.closed && this.queue.length > 0) {
            const input = this.queue.shift() as string;
            if (this.queue.length > 0) {
                this.out(`接下来执行队列中的第 1 条：${preview(input)}`);
            }
            await this.executeTurn(input);
        }
        this.pumping = false;
        if (!this.closed) {
            this.mode = 'idle';
            this.syncPrompt();
        }
    }

    private async executeTurn(input: string): Promise<void> {
        this.mode = 'running';
        this.syncPrompt();
        const controller = new AbortController();
        this.currentAbort = controller;
        try {
            await this.session.turn(input, { signal: controller.signal, confirm: this.confirmHandler });
        } catch (err) {
            this.out(`执行出错：${err instanceof Error ? err.message : String(err)}`);
        } finally {
            this.currentAbort = null;
            // 回合异常结束（含 confirm 未决时抛错）也要复位，避免卡在 confirming
            this.pendingConfirm = null;
            if (this.mode === 'confirming') this.mode = 'running';
        }
    }

    private readonly confirmHandler = (request: ConfirmRequest): Promise<boolean> =>
        new Promise<boolean>((resolve) => {
            this.mode = 'confirming';
            this.pendingConfirm = resolve;
            this.onPrompt(request.question);
        });

    private resolveConfirm(accept: boolean): void {
        const resolve = this.pendingConfirm;
        this.pendingConfirm = null;
        this.mode = 'running';
        this.syncPrompt();
        resolve?.(accept);
    }

    private handleCommand(name: string): void {
        switch (name) {
            case 'help':
                this.out(HELP_TEXT);
                break;
            case 'status':
                this.out(describeState(this.session));
                break;
            case 'tools':
                this.out(this.session.listTools().map((t) => `  ${t.name} — ${t.description}`).join('\n'));
                break;
            case 'reset':
                this.session.reset();
                this.out('已清空对话历史。');
                break;
            case 'stop':
            case 'interrupt':
                this.interrupt();
                return;
            case 'clear':
                this.clearQueue();
                return;
            case 'exit':
            case 'quit':
                this.close();
                return;
            default:
                this.out(`未知命令 /${name}，输入 /help 查看可用命令。`);
                break;
        }
        this.syncPrompt();
    }

    private close(): void {
        this.closed = true;
        this.onExit?.();
    }
}
```

> 注：`HELP_TEXT`、`describeState` 目前在文件下半部分定义。若把 `ReplController` 放在 `describeState` 之前会导致 `HELP_TEXT`/`describeState` 引用过早——二者为模块级 `const`/`function` 声明的**提升引用**，类方法体在运行期才求值，故无 TDZ 问题；但为可读性，建议把 `ReplController` 定义在 `describeState` **之后**、`runRepl` **之前**。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx playwright test agent/chat/repl.spec.ts --workers=1 --reporter=list`
Expected: 全部 PASS（5 个既有 `feedLine` 用例 + 新增 12 个用例）。

- [ ] **Step 5: 提交**

```bash
git add agent/chat/repl.ts agent/chat/repl.spec.ts
git commit -m "feat(chat): REPL 三态状态机 ReplController（队列/打断/确认门）

新增 decideLine 纯函数与 ReplController：running 下输入入待发送队列（FIFO，上限 50），
回合结束自动逐条执行；/stop（别名 /interrupt）与 Ctrl-C 打断当前回合，队列保留；
/clear 清空队列；confirm 并入 readline 消除 stdin 争用。"
```

---

## Task 3: runRepl 接线改造与回归

**Files:**
- Modify: `agent/chat/repl.ts`（仅 `runRepl` 函数体）

**Interfaces:**
- Consumes: Task 2 的 `ReplController`、`ReplMode`、`syncPrompt`/`interrupt`/`abandonBuffer`/`handleLine`。
- Produces: `runRepl` 外部签名不变（`(session: ReplSession, io?: ReplIo) => Promise<void>`），`main.ts` 无需改动。

- [ ] **Step 1: 改造 `runRepl`**

把 `agent/chat/repl.ts` 的 `runRepl` 函数体替换为（`ReplIo` 定义不在改动范围）：

```ts
/** 启动交互式 REPL，直至 /exit、Ctrl-C 或输入流结束。 */
export async function runRepl(
    session: ReplSession,
    io: ReplIo = { input: process.stdin, output: process.stdout }
): Promise<void> {
    const rl = readline.createInterface({ input: io.input, output: io.output, terminal: true });
    const out = (text: string) => io.output.write(`${text}\n`);
    const controller = new ReplController({
        session,
        out,
        onPrompt: (prompt) => {
            rl.setPrompt(prompt);
            rl.prompt(true); // preserveCursor：重绘当前输入行
        },
        onExit: () => rl.close(),
    });

    rl.on('line', (rawLine) => controller.handleLine(rawLine));

    rl.on('SIGINT', () => {
        if (controller.mode !== 'idle') {
            controller.interrupt();
            return;
        }
        // idle 语义保持现状：缓冲区非空则放弃续行，否则退出
        if (controller.buffer) {
            controller.abandonBuffer();
            out('（已放弃当前续行）');
            controller.syncPrompt();
            return;
        }
        out('');
        rl.close();
    });

    controller.syncPrompt();
    await new Promise<void>((resolve) => rl.on('close', resolve));
}
```

> 删除 `runRepl` 内原有的 `busy`/`buffer`/`handleCommand`/`syncPrompt`/`out` 局部实现（其职责已迁入 `ReplController`）。`repl.ts` 顶部对 `readline` 的 import 保留。

- [ ] **Step 2: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无输出（通过）。若报 `runRepl` 中未使用变量，删除残留的局部变量。

- [ ] **Step 3: 跑 chat 相关 spec 回归**

Run: `npx playwright test agent/chat/runner.spec.ts agent/chat/repl.spec.ts agent/chat/main.spec.ts agent/chat/graph.spec.ts agent/chat/interrupt.spec.ts --workers=1 --reporter=list`
Expected: 全部 PASS。

- [ ] **Step 4: 人工验证 idle Ctrl-C 语义（Review Focus #6）**

在非生产站点起一次真实会话（`chat` 子命令），确认：
1. 回合进行中敲入一行 → 回显「已排队（第 1 条）…」，回合结束后自动执行该行；
2. 回合进行中按 Ctrl-C → 回显「（正在打断本轮…）」，回合收尾后队列继续；
3. 破坏性工具确认时敲 `y` 放行、`n` 拒绝；
4. idle 下：缓冲区非空按 Ctrl-C 放弃续行；缓冲区空按 Ctrl-C 退出。

（此项需真实浏览器/模型，属端到端人工验收；本计划仅要求其余自动化步骤全绿。）

- [ ] **Step 5: 删除临时探测脚本并提交**

```bash
rm -f probe-abort.ts
git add agent/chat/repl.ts
git commit -m "refactor(chat): runRepl 改用 ReplController 接线

readline 'line'/'SIGINT' 事件委派给 ReplController，提示符重绘走 rl.prompt(true)；
idle 下 Ctrl-C 语义（放弃续行/退出）保持不变。"
```

---

## Self-Review

**1. Spec coverage：**

| spec 章节 | 落地任务 |
|---|---|
| §3.1 三态状态机（`mode` 替换 `busy`，readline 不 pause） | Task 2（`ReplController.mode`）、Task 3（不再 `rl.pause()`） |
| §3.1 running 下只识别 `/stop` `/clear`，其余入队；confirming 下 y/n | Task 2（`decideLine`） |
| §3.2 队列与 `pump`（非递归 while、空则回 idle） | Task 2（`pump`） |
| §3.3 队列规则（回显、上限 50、`/clear`） | Task 2（`enqueue`/`clearQueue`/`preview`/`MAX_QUEUE`） |
| §3.4 打断（双入口、幂等、confirming=拒绝、队列保留） | Task 2（`interrupt`/`resolveConfirm`）、Task 3（SIGINT 接线） |
| §3.5 输出交错 v1 缓解（`rl.prompt(true)` 重绘） | Task 3（`onPrompt` 用 `rl.prompt(true)`） |
| §3.6 确认门并入 readline（stdin 单一属主） | Task 2（`confirmHandler` 经 `turn` 入参注入）、Task 3 |
| §4.1 repl.ts 接口（`ReplMode`/`TurnOptions`/`decideLine`/`RUNNING_PROMPT`/`HELP_TEXT`） | Task 2 |
| §4.2 runner.ts（`TurnOptions`/`turn`/`buildConfig`/`runGraph`/`sealDanglingToolCalls`/confirm 覆盖） | Task 1 |
| §4.3 main.ts 不改 | 本计划全程未改 `main.ts` |
| §5 检查点封尾算法 | Task 1（`sealDanglingToolCalls`） |
| §6 A 组（repl） | Task 2 全部用例 |
| §6 B 组（runner） | Task 1 ⑥⑦⑧ |
| §6 C 组（回归 + tsc） | Task 3 Step 2/3 |
| §7 已知问题（同步工具、输出交错、不撤销副作用） | 已在 spec 记录，本计划不做改造 |

> ℹ️ **有意偏离 spec 的两处（DRY / 探测钉死），实现时以此为准：**
> - `TurnOptions` **只定义一次**于 `runner.ts` 并 `export`，`repl.ts` 以 `import type` 复用（spec §4.1/§4.2 为清晰起见在两处各列了一次形状）。理由：结构相同的接口重复声明是隐患。
> - `sealDanglingToolCalls()` **无参**，内部用 `this.buildConfig()`（不带 signal）自建干净 config（spec §4.2 签名写作 `sealDanglingToolCalls(config)`）。理由：探测 S3 已证干净 config 对 `getState`/`updateState` 有效且更安全。

**2. Placeholder scan：** 无 TBD/TODO；每个代码步骤均为可直接落地的完整代码。

**3. Type consistency：**
- `TurnOptions` 单一来源 `runner.ts`，`repl.ts` 复用 —— Task 1 定义、Task 2 消费，名称/形状一致。
- `ReplSession.turn(input, opts?: TurnOptions)` 在 Task 2 定义、Task 3 由 `ReplController` 调用，签名一致。
- `ReplController` public 成员（`mode`/`buffer`/`queueLength`/`handleLine`/`interrupt`/`abandonBuffer`/`syncPrompt`）在 Task 2 定义、Task 3 与测试使用，名称一致。
- `MAX_QUEUE`/`RUNNING_PROMPT`/`decideLine`/`LineAction` 命名在 Task 2 内自洽、被测试引用一致。
- `sealDanglingToolCalls` 在 Task 1 定义并被 `runGraph` 的无参调用一致。

**4. Review Focus 覆盖：** 六条均已在「Review Focus」小节标注归属；其中 1/2/3/4/5 有自动化用例，6 为人工验收步骤（Task 3 Step 4）。
