# 对话式 Agent 迁移到 LangGraph 框架 — 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `agent/chat/` 的手写 ReAct 循环重建在 LangGraph 预制 `createReactAgent` 之上，LLM 全量迁移到 LangChain `ChatAnthropic`，破坏性工具的确认门改用原生 `interrupt()` / `Command({ resume })`。

**Architecture:** 领域状态（`sitemap` / `generatedPages` / `testResults` …）由进程内会话持有者 `ChatRunner` 持有，图 state 只承载 `messages`；工具经闭包访问领域状态并回写。对话图 = `createReactAgent({ llm, tools, prompt: CHAT_SYSTEM_PROMPT, checkpointer: MemorySaver })`；破坏性 ops 工具内部先 `interrupt()`，`resume` 值为 `{ accept: true }` 才执行副作用。流程 Agent（`agent/graph.ts`）编排结构不动，只把注入的 LLM 从自研 Provider 换成 `BaseChatModel`。

**Tech Stack:** TypeScript（strict, ES2022, Node16）、`@langchain/langgraph@^0.2.74`（prebuilt `createReactAgent` / `ToolNode`）、`@langchain/core@^0.3.80`、`@langchain/anthropic@^0.3.34`（`ChatAnthropic`）、`zod@^3`、Playwright Test（`npx playwright test`）。

**Spec:** `docs/superpowers/specs/2026-10-14-langgraph-chat-agent-design.md`

## Global Constraints

以下为 spec 的项目级硬约束，逐条照抄，每个任务都隐含遵守：

- `@langchain/core` 由已装的 `0.2.36` **升到 `^0.3.80`**（`0.3.80` 在 `langgraph@0.2.74` 的 peer 范围 `>=0.2.36 <0.3.0 || >=0.3.40 <0.4.0` 内）。
- `@langchain/langgraph@^0.2.74`、`@langchain/langgraph-checkpoint@0.0.18` **大版本不变**。
- 新增 `@langchain/anthropic@^0.3.34`（devDependencies）；**不选 `@langchain/anthropic@1.x`**（其 peer 要求 `core@^1.0.0`）。
- 移除 `@anthropic-ai/sdk`（仅自研 Provider 使用；`@langchain/anthropic` 自带 `@anthropic-ai/sdk@^0.37.0`）。
- CLI 对外契约不变：`agent chat` 子命令、`--auto-approve`、`--max-hops`、`AGENT_CHAT_*` 环境变量语义保留。
- 单轮工具调用上限默认 **25**（`AGENT_CHAT_MAX_HOPS` 可覆盖）。
- 破坏性判定 fail-closed：能力工具永不需确认；ops 工具除只读白名单 `appCardExists`、`discoverAppInterfaces` 外一律需确认。
- `interrupt()` 的 `resume` 值必须是**真值对象**（假值抛 `EmptyInputError`）；中断**不体现在 `invoke()` 返回值**上，必须用 `getState()` 检测。
- 领域状态由 `ChatRunner` 持有，图 state 只存 `messages`（+ 检查点）。
- 代码注释、日志、报错、test.step 名称、git 提交信息全部用中文；变量/函数/类名用英文；文件名 kebab-case。
- TypeScript strict / ES2022 / Node16；改完跑 `npx tsc --noEmit`。
- 生成的源码不自动 `git commit`；默认最大自修复迭代 3。
- 测试精确指定 spec 文件：`npx playwright test <spec> --workers=1 --reporter=list`；**不整跑 `npx playwright test agent`**（含真实扫描/项目生成副作用）；跑主路线测试生成报告时不加 `--reporter=list`。

## Review Focus

以下 5 个输入类 / 失效模式是 spec 隐含但**本计划多数任务的测试不覆盖**的，最可能咬到使用者，按可能性排序；每条都在其归属任务里补了对应测试（见「归属」）。

1. **每轮都请求工具时的跳数收敛**：`--max-hops 25` 应让会话在约 25 跳内收敛并回喂中文提示；但 LangGraph 每跳消耗 **2 个 super-step**（`agent` + `tools`），若把 `maxHops` 直接当 `recursionLimit`，实际只跑一半。期望：超限抛 `GraphRecursionError` 被捕获、回喂含「上限」的提示、会话不崩。→ 归属 Task 8。
2. **`/reset` 后历史串味**：`/reset` 应真正清空对话历史；若沿用同一 `thread_id`，`MemorySaver` 里的旧 messages 会与新一轮串起来。期望：`/reset` 后 `messages` 为空，下一轮从零开始。→ 归属 Task 8。
3. **Kimi 未设 `ANTHROPIC_BASE_URL_KIMI` 时回落默认端点**：原 `KimiProvider` 默认 `https://api.kimi.com/coding/`；新工厂若不回落，空 base URL 会打到错误地址。期望：未设该变量时用默认端点，不抛错。→ 归属 Task 3。
4. **被拒的破坏性工具不产生副作用、且 `interrupt` 不被吞**：拒绝路径必须真的不执行 ops，且 `GraphInterrupt` 不能被工具内的 try/catch 兜成成功结果。期望：`{ accept: false }` 后副作用列表为空。→ 归属 Task 9。
5. **未注入 `llm` 时流程节点自建模型要给足 maxTokens**：`ChatAnthropic` 的 `maxTokens` 默认仅 **2048** 且**只能经构造函数**传入；`page-miner` / `route-coder` 需要 8192，若走默认值会静默截断输出。期望：未注入模型时按调用点 maxTokens 构造。→ 归属 Task 13。

---

### Task 0: 提交修订后的 spec

**Files:**
- Modify: `docs/superpowers/specs/2026-10-14-langgraph-chat-agent-design.md`（工作区已有未提交的实测修订）

**Interfaces:**
- Consumes: 无
- Produces: 一份已提交、与实现一致的设计说明，供 Task 1–15 作为绑定依据

- [ ] **Step 1: 确认修订已落盘**

Run: `git status --short docs/superpowers/specs/2026-10-14-langgraph-chat-agent-design.md`
Expected: 该文件出现在 `M` 列表（或已是最新）。若显示 clean 且已含 §2 的 core 版本锁与 §5.4 的 interrupt 实测结论，直接进 Step 3。

- [ ] **Step 2: 提交**

```bash
git add docs/superpowers/specs/2026-10-14-langgraph-chat-agent-design.md
git commit -m "docs: 按实测修订对话 Agent 迁移 spec（core 版本锁 + interrupt 检测/resume 细节）"
```
Expected: 提交成功，`git log -1 --oneline` 显示该提交。

- [ ] **Step 3: 记录本计划相对 spec 的两处更正（写入实施台账，不改 spec 正文）**

在 `.superpowers/sdd/<plan-basename>/progress.md` 中记：
```
Ruling: spec §3.3 的 `model.invoke([...], { maxTokens })` 不成立——ChatAnthropic 的 maxTokens 是构造参数（默认 2048），非 invoke 选项；改由 createChatModel(provider, maxTokens) / resolveNodeModel(config, maxTokens) 承接。代价：无（编译期即暴露）。
Ruling: spec §5.1 括注「不覆盖已有环境变量」与 agent/utils/env.ts 的 loadDotEnv 实际行为（文件值覆盖进程环境变量）不符；以现有 loadDotEnv 行为为准，不改 env.ts。代价：若将来依赖「进程变量优先」，需回头改 env.ts。
```

---

### Task 1: 依赖引入与版本锁定

**Files:**
- Modify: `package.json`
- Test: `agent/llm/framework-surface.spec.ts`（Create）

**Interfaces:**
- Consumes: 无
- Produces: 可用的框架表面 —— `createReactAgent`（`@langchain/langgraph/prebuilt`）、`ChatAnthropic`（`@langchain/anthropic`）、`tool`（`@langchain/core/tools`）、`MemorySaver` / `Command` / `interrupt` / `GraphRecursionError` / `BaseCheckpointSaver`（`@langchain/langgraph` 根导出）、`@langchain/core` 的 `getType()`。

- [ ] **Step 1: 写失败测试（框架表面 + core 升版根因）**

Create `agent/llm/framework-surface.spec.ts`:

```ts
import { test, expect } from '../../fixtures';
import { z } from 'zod';
import {
    MemorySaver,
    Command,
    interrupt,
    GraphRecursionError,
    EmptyInputError,
    MessagesAnnotation,
} from '@langchain/langgraph';
import { createReactAgent, ToolNode } from '@langchain/langgraph/prebuilt';
import { ChatAnthropic } from '@langchain/anthropic';
import { tool } from '@langchain/core/tools';
import { AIMessage, ToolMessage } from '@langchain/core/messages';
import corePkg from '@langchain/core/package.json';

test('框架根导出可用（core 0.3.x + langgraph 0.2.74 + anthropic 0.3.x）', () => {
    expect(corePkg.version.startsWith('0.3.')).toBe(true);
    expect(typeof createReactAgent).toBe('function');
    expect(typeof ToolNode).toBe('function');
    expect(typeof ChatAnthropic).toBe('function');
    expect(typeof tool).toBe('function');
    expect(typeof interrupt).toBe('function');
    expect(MemorySaver).toBeDefined();
    expect(Command).toBeDefined();
    expect(MessagesAnnotation).toBeDefined();
    expect(GraphRecursionError).toBeDefined();
    expect(EmptyInputError).toBeDefined();
    expect(typeof z.object).toBe('function');
});

test('core 提供 getType（升 core 的根因：langgraph 0.2.74 依赖它）', () => {
    const ai = new AIMessage('hi');
    expect(ai.getType()).toBe('ai');
    const toolMsg = new ToolMessage({ content: 'ok', tool_call_id: 't1' });
    expect(toolMsg.getType()).toBe('tool');
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx playwright test agent/llm/framework-surface.spec.ts --workers=1 --reporter=list`
Expected: FAIL —— `@langchain/anthropic` 无法解析（包未安装），或 `m.getType is not a function`（core 仍为 0.2.36）。

- [ ] **Step 3: 改 package.json**

在 `devDependencies` 中：
- 把 `"@langchain/core": "^0.2.36"` 改为 `"@langchain/core": "^0.3.80"`
- 新增 `"@langchain/anthropic": "^0.3.34"`
- **保留** `"@anthropic-ai/sdk"`（Task 15 才移除，过渡期自研 Provider 仍需要它）

- [ ] **Step 4: 安装依赖**

Run: `npm install`
Expected: 安装成功；`node -e "console.log(require('@langchain/core/package.json').version)"` 打印 `0.3.x`。

- [ ] **Step 5: 运行测试确认通过**

Run: `npx playwright test agent/llm/framework-surface.spec.ts --workers=1 --reporter=list`
Expected: PASS 2/2。

- [ ] **Step 6: 提交**

```bash
git add package.json package-lock.json agent/llm/framework-surface.spec.ts
git commit -m "chore: 引入 @langchain/anthropic，@langchain/core 升至 0.3.80"
```

---

### Task 2: MockChatModel 测试替身

**Files:**
- Create: `agent/llm/mock-chat-model.ts`
- Test: `agent/llm/mock-chat-model.spec.ts`

**Interfaces:**
- Consumes: `@langchain/core` 的 `BaseChatModel` / `AIMessage` / `StructuredToolInterface`。
- Produces:
  - `type MockTurn = { text?: string; toolCalls?: { id: string; name: string; args?: Record<string, unknown> }[] }`
  - `type MockResponder = (messages: BaseMessage[]) => string | MockTurn`
  - `type MockResponse = string | MockResponder | MockTurn[]`
  - `class MockChatModel extends BaseChatModel { constructor(response: MockResponse, fields?: BaseChatModelParams); readonly calls: BaseMessage[][]; bindTools(): this }`

  后续所有单测（Task 7/8/9/11/13）用它替代 `MockLLMProvider`。

- [ ] **Step 1: 写失败测试**

Create `agent/llm/mock-chat-model.spec.ts`:

```ts
import { test, expect } from '../../fixtures';
import { HumanMessage } from '@langchain/core/messages';
import { MockChatModel } from './mock-chat-model';

test('按轮次产出 AIMessage 与 tool_calls，耗尽后返回空文本', async () => {
    const model = new MockChatModel([
        { toolCalls: [{ id: 't1', name: 'explore_sitemap', args: {} }] },
        { text: '完成' },
    ]);

    const first = await model.invoke([new HumanMessage('hi')]);
    expect(first.getType()).toBe('ai');
    expect(first.tool_calls?.[0]).toMatchObject({ id: 't1', name: 'explore_sitemap' });

    const second = await model.invoke([new HumanMessage('again')]);
    expect(second.text).toBe('完成');
    expect(second.tool_calls ?? []).toHaveLength(0);

    const third = await model.invoke([new HumanMessage('more')]);
    expect(third.text).toBe('');
});

test('函数式响应按消息推导（可返回文本或带 tool_calls 的轮次）', async () => {
    const textModel = new MockChatModel((msgs) => `看到 ${msgs.length} 条消息`);
    expect((await textModel.invoke([new HumanMessage('a'), new HumanMessage('b')])).text).toBe('看到 2 条消息');

    const toolModel = new MockChatModel(() => ({ toolCalls: [{ id: 'x', name: 'echo', args: {} }] }));
    expect((await toolModel.invoke([new HumanMessage('a')])).tool_calls?.[0].name).toBe('echo');
});

test('字符串响应等价于单轮文本；bindTools 返回自身以便工具绑定', async () => {
    const model = new MockChatModel('{"steps":[]}');
    expect((await model.invoke([new HumanMessage('x')])).text).toBe('{"steps":[]}');
    expect(model.bindTools([])).toBe(model);
    expect(model._llmType()).toBe('mock-chat-model');
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx playwright test agent/llm/mock-chat-model.spec.ts --workers=1 --reporter=list`
Expected: FAIL —— 找不到模块 `./mock-chat-model`。

- [ ] **Step 3: 实现**

Create `agent/llm/mock-chat-model.ts`:

```ts
/**
 * MockChatModel：对话图与流程节点单测用的脚本化 BaseChatModel 替身。
 * 按顺序消费预设「轮次」，每轮产出带可选 tool_calls 的 AIMessage；
 * 取代自研 MockLLMProvider，不依赖真实网络。
 */
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { BaseChatModelParams, ChatResult } from '@langchain/core/language_models/chat_models';
import { AIMessage } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';

/** 单轮脚本：文本 + 可选工具调用。 */
export interface MockTurn {
    text?: string;
    toolCalls?: { id: string; name: string; args?: Record<string, unknown> }[];
}

/** 函数式响应：按收到的消息推导本轮内容。 */
export type MockResponder = (messages: BaseMessage[]) => string | MockTurn;

export type MockResponse = string | MockResponder | MockTurn[];

export class MockChatModel extends BaseChatModel {
    private readonly turns: MockTurn[];
    private readonly responder?: MockResponder;
    /** 每次调用的入参，便于断言 */
    readonly calls: BaseMessage[][] = [];

    constructor(response: MockResponse, fields?: BaseChatModelParams) {
        super(fields ?? {});
        if (typeof response === 'string') {
            this.turns = [{ text: response }];
        } else if (typeof response === 'function') {
            this.turns = [];
            this.responder = response;
        } else {
            this.turns = response;
        }
    }

    _llmType(): string {
        return 'mock-chat-model';
    }

    /** createReactAgent 会调用 bindTools（_shouldBindTools 对普通模型返回 true），返回自身即可。 */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    override bindTools(_tools: any): any {
        return this;
    }

    async _generate(messages: BaseMessage[]): Promise<ChatResult> {
        this.calls.push(messages);
        const raw: string | MockTurn = this.responder
            ? this.responder(messages)
            : this.turns.shift() ?? { text: '' };
        const turn: MockTurn = typeof raw === 'string' ? { text: raw } : raw;
        const message = new AIMessage({
            content: turn.text ?? '',
            tool_calls: (turn.toolCalls ?? []).map((tc) => ({
                id: tc.id,
                name: tc.name,
                args: tc.args ?? {},
                type: 'tool_call' as const,
            })),
        });
        return { generations: [{ message, text: turn.text ?? '' }] };
    }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx playwright test agent/llm/mock-chat-model.spec.ts --workers=1 --reporter=list`
Expected: PASS 3/3。

- [ ] **Step 5: 提交**

```bash
git add agent/llm/mock-chat-model.ts agent/llm/mock-chat-model.spec.ts
git commit -m "test: 新增 MockChatModel 脚本化模型替身"
```

---

### Task 3: createChatModel 模型工厂

**Files:**
- Create: `agent/llm/chat-model.ts`
- Test: `agent/llm/chat-model.spec.ts`

**Interfaces:**
- Consumes: `ChatAnthropic`（Task 1）、`loadDotEnv`（`agent/utils/env.ts`）、`BaseChatModel`。
- Produces:
  - `type ChatProvider = 'claude' | 'kimi'`
  - `const DEFAULT_MAX_TOKENS = 4096`
  - `function buildChatModel(env: NodeJS.ProcessEnv, provider?: ChatProvider, maxTokens?: number): ChatAnthropic` —— 纯函数，便于单测
  - `function createChatModel(provider?: ChatProvider, maxTokens?: number): ChatAnthropic` —— 先 `loadDotEnv('agent.env')` 再委托 `buildChatModel`
  - `function resolveNodeModel(config: RunnableConfig | undefined, maxTokens: number): BaseChatModel` —— 有注入用注入，否则自建（Task 13 用）

- [ ] **Step 1: 写失败测试**

Create `agent/llm/chat-model.spec.ts`:

```ts
import { test, expect } from '../../fixtures';
import { buildChatModel, DEFAULT_MAX_TOKENS } from './chat-model';
import { MockChatModel } from './mock-chat-model';
import { resolveNodeModel } from './chat-model';

type Probe = { model: string; maxTokens: number; anthropicApiUrl?: string };

test('buildChatModel 按 provider 选择端点与模型，maxTokens 经构造函数传入', () => {
    const kimi = buildChatModel({ ANTHROPIC_AUTH_TOKEN_KIMI: 'k' } as NodeJS.ProcessEnv) as unknown as Probe;
    expect(kimi.model).toBe('kimi-k2.5');
    // 未设 ANTHROPIC_BASE_URL_KIMI 时回落默认端点（Review Focus #3）
    expect(kimi.anthropicApiUrl).toBe('https://api.kimi.com/coding/');
    expect(kimi.maxTokens).toBe(DEFAULT_MAX_TOKENS);

    const kimiCustom = buildChatModel(
        { ANTHROPIC_AUTH_TOKEN_KIMI: 'k', ANTHROPIC_BASE_URL_KIMI: 'https://x/y/', ANTHROPIC_MODEL_KIMI: 'm1' } as NodeJS.ProcessEnv
    ) as unknown as Probe;
    expect(kimiCustom.anthropicApiUrl).toBe('https://x/y/');
    expect(kimiCustom.model).toBe('m1');

    const claude = buildChatModel({ ANTHROPIC_API_KEY: 'c' } as NodeJS.ProcessEnv, 'claude') as unknown as Probe;
    expect(claude.model).toBe('claude-3-5-sonnet-20241022');

    const claudeCustom = buildChatModel(
        { ANTHROPIC_API_KEY: 'c', AGENT_LLM_MODEL: 'm2' } as NodeJS.ProcessEnv,
        'claude',
        8192
    ) as unknown as Probe;
    expect(claudeCustom.model).toBe('m2');
    expect(claudeCustom.maxTokens).toBe(8192);
});

test('buildChatModel 缺凭据抛中文错误', () => {
    expect(() => buildChatModel({} as NodeJS.ProcessEnv, 'claude')).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => buildChatModel({} as NodeJS.ProcessEnv, 'kimi')).toThrow(/ANTHROPIC_AUTH_TOKEN_KIMI/);
});

test('resolveNodeModel 优先用注入模型，未注入时按 maxTokens 自建', () => {
    const injected = new MockChatModel('');
    expect(resolveNodeModel({ configurable: { llm: injected } } as never, 8192)).toBe(injected);

    process.env.ANTHROPIC_AUTH_TOKEN_KIMI ??= 'test-token';
    const built = resolveNodeModel(undefined, 8192) as unknown as Probe;
    expect(built.maxTokens).toBe(8192);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx playwright test agent/llm/chat-model.spec.ts --workers=1 --reporter=list`
Expected: FAIL —— 找不到模块 `./chat-model`。

- [ ] **Step 3: 实现**

Create `agent/llm/chat-model.ts`:

```ts
/**
 * 模型工厂：构造 LangChain ChatAnthropic（Claude / Kimi 端点），取代自研 Provider。
 * 注意：ChatAnthropic 的 maxTokens 只能经构造函数传入（不是 invoke 选项），默认仅 2048；
 * 需要更大输出的调用点必须在此显式给足（见 resolveNodeModel）。
 * 沿用现有 loadDotEnv 行为（agent.env 的值覆盖进程环境变量）。
 */
import * as path from 'path';
import { ChatAnthropic } from '@langchain/anthropic';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { RunnableConfig } from '@langchain/core/runnables';
import { loadDotEnv } from '../utils/env';

export type ChatProvider = 'claude' | 'kimi';

const KIMI_DEFAULT_BASE_URL = 'https://api.kimi.com/coding/';
const CLAUDE_DEFAULT_MODEL = 'claude-3-5-sonnet-20241022';
const KIMI_DEFAULT_MODEL = 'kimi-k2.5';

/** 默认 maxTokens；各调用点按需覆盖。 */
export const DEFAULT_MAX_TOKENS = 4096;

/** 纯函数：按给定环境变量构造模型（不读文件，便于单测）。 */
export function buildChatModel(
    env: NodeJS.ProcessEnv,
    provider?: ChatProvider,
    maxTokens?: number
): ChatAnthropic {
    const selected: ChatProvider = provider ?? ((env.AGENT_LLM_PROVIDER as ChatProvider | undefined) ?? 'kimi');
    const tokens = maxTokens ?? DEFAULT_MAX_TOKENS;

    if (selected === 'claude') {
        const apiKey = env.ANTHROPIC_API_KEY;
        if (!apiKey) {
            throw new Error('未找到 Claude 凭据：请在 agent.env 配置 ANTHROPIC_API_KEY，或设置同名环境变量');
        }
        return new ChatAnthropic({
            apiKey,
            model: env.AGENT_LLM_MODEL ?? CLAUDE_DEFAULT_MODEL,
            maxTokens: tokens,
        });
    }

    const apiKey = env.ANTHROPIC_AUTH_TOKEN_KIMI;
    if (!apiKey) {
        throw new Error('未找到 Kimi Auth Token：请在 agent.env 中配置 ANTHROPIC_AUTH_TOKEN_KIMI，或设置对应环境变量');
    }
    return new ChatAnthropic({
        apiKey,
        anthropicApiUrl: env.ANTHROPIC_BASE_URL_KIMI ?? KIMI_DEFAULT_BASE_URL,
        model: env.ANTHROPIC_MODEL_KIMI ?? KIMI_DEFAULT_MODEL,
        maxTokens: tokens,
    });
}

/** 加载 agent.env 后构造模型（生产入口）。 */
export function createChatModel(provider?: ChatProvider, maxTokens?: number): ChatAnthropic {
    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    return buildChatModel(process.env, provider, maxTokens);
}

/**
 * 流程节点解析模型：调用方注入 configurable.llm 时用之（测试注入 MockChatModel），
 * 否则按调用点所需的 maxTokens 自建——避免落到 ChatAnthropic 的 2048 默认值。
 */
export function resolveNodeModel(config: RunnableConfig | undefined, maxTokens: number): BaseChatModel {
    const injected = config?.configurable?.llm as BaseChatModel | undefined;
    return injected ?? createChatModel(undefined, maxTokens);
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx playwright test agent/llm/chat-model.spec.ts --workers=1 --reporter=list`
Expected: PASS 3/3。

- [ ] **Step 5: 提交**

```bash
git add agent/llm/chat-model.ts agent/llm/chat-model.spec.ts
git commit -m "feat: 新增 createChatModel/resolveNodeModel 模型工厂"
```

---

### Task 4: 能力工具改为 StructuredTool

**Files:**
- Modify: `agent/chat/capability-tools.ts`（**新增** `buildCapabilityTools` 与 `CapabilityToolContext`；**保留**旧的 `createCapabilityTools` / `CAPABILITY_TOOLS` / `CapabilityTool` / `CapabilityResult` / `CAPABILITY_NAMES`，Task 12 统一删除）
- Test: `agent/chat/capability-tools.spec.ts`（改写）

**Interfaces:**
- Consumes: `tool`（`@langchain/core/tools`）、`z`（zod v3）、`BaseChatModel`、各节点函数（`agent/nodes/*.node.ts`）、`AgentState`、`AgentLogger`。
- Produces:
  - `interface CapabilityToolContext { state: AgentState; page: Page; model: BaseChatModel; outputRoot?: string; logger?: AgentLogger }`
  - `function buildCapabilityTools(ctx: CapabilityToolContext, overrides?: Partial<Record<CapabilityName, NodeFn>>): StructuredToolInterface[]`
  - `function isDestructiveTool(name: string): boolean`（签名不变，Task 5/6 复用）

- [ ] **Step 1: 写失败测试（改写整份 spec）**

Replace `agent/chat/capability-tools.spec.ts`:

```ts
import { test, expect } from '../../fixtures';
import { z } from 'zod';
import type { AgentState } from '../state';
import { buildCapabilityTools, isDestructiveTool } from './capability-tools';
import { MockChatModel } from '../llm/mock-chat-model';

const stubState = {} as AgentState;
const ctx = () => ({ state: stubState, page: {} as never, model: new MockChatModel('') });
const CAPABILITY_NAMES = [
    'explore_sitemap',
    'generate_code',
    'mine_page',
    'plan_tests',
    'repair_failures',
    'run_tests',
    'scout',
];

test('isDestructiveTool 命中写操作前缀，放行只读/能力工具', () => {
    expect(isDestructiveTool('deleteAllDrawerRulesExceptBuiltin')).toBe(true);
    expect(isDestructiveTool('addApp')).toBe(true);
    expect(isDestructiveTool('sendProxyRequest')).toBe(true);
    expect(isDestructiveTool('explore_sitemap')).toBe(false);
    expect(isDestructiveTool('generate_code')).toBe(false);
});

test('isDestructiveTool 对写操作 ops fail-closed，只读 ops 放行', () => {
    expect(isDestructiveTool('enableBasicProtectionRisks')).toBe(true);
    expect(isDestructiveTool('ensureAppForTemplate')).toBe(true);
    expect(isDestructiveTool('setBasicAccessControlRuleAlarm')).toBe(true);
    expect(isDestructiveTool('setNetworkTrafficRuleAlarm')).toBe(true);
    expect(isDestructiveTool('appCardExists')).toBe(false);
    expect(isDestructiveTool('discoverAppInterfaces')).toBe(false);
});

test('buildCapabilityTools 暴露 7 个 StructuredTool，name/description/schema 齐备', () => {
    const tools = buildCapabilityTools(ctx());
    expect(tools.map((t) => t.name).sort()).toEqual([...CAPABILITY_NAMES].sort());
    for (const t of tools) {
        expect(typeof t.description).toBe('string');
        expect(t.description.length).toBeGreaterThan(0);
        expect(t.schema).toBeInstanceOf(z.ZodObject);
    }
});

test('能力工具执行对应节点、把 patch 合并进领域 state，返回中文摘要', async () => {
    const calls: string[] = [];
    const state = {} as AgentState;
    const tools = buildCapabilityTools(
        { state, page: {} as never, model: new MockChatModel('') },
        {
            explore_sitemap: async () => {
                calls.push('explore_sitemap');
                return { sitemap: [{ title: '首页', url: '/', hasPageEntity: false }] };
            },
        }
    );
    const explore = tools.find((t) => t.name === 'explore_sitemap')!;

    const result = await explore.invoke({});

    expect(calls).toEqual(['explore_sitemap']);
    expect(state.sitemap).toHaveLength(1);
    expect(String(result)).toContain('1');
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx playwright test agent/chat/capability-tools.spec.ts --workers=1 --reporter=list`
Expected: FAIL —— `buildCapabilityTools` is not a function。

- [ ] **Step 3: 在 capability-tools.ts 顶部加导入**

在现有 import 之后追加：

```ts
import { tool } from '@langchain/core/tools';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { z } from 'zod';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { Page } from '@playwright/test';
import type { AgentLogger } from '../utils/logger';
```

- [ ] **Step 4: 在 capability-tools.ts 末尾追加新实现（保留旧导出）**

追加到文件末尾（`isDestructiveTool` 之后）：

```ts
/** 能力工具的运行时上下文：闭包捕获 page/model/logger 与领域 state。 */
export interface CapabilityToolContext {
    state: AgentState;
    page: Page;
    model: BaseChatModel;
    outputRoot?: string;
    logger?: AgentLogger;
}

/**
 * 构造能力工具（LangChain StructuredTool）。
 * 副作用（节点返回的 patch）经闭包直接合并进 ChatRunner 持有的领域 state；
 * 工具结果是一行中文摘要，回喂模型。overrides 便于单测注入 stub 节点。
 */
export function buildCapabilityTools(
    ctx: CapabilityToolContext,
    overrides: Partial<Record<CapabilityName, NodeFn>> = {}
): StructuredToolInterface[] {
    const nodes: Record<CapabilityName, NodeFn> = { ...DEFAULT_NODES, ...overrides };
    const config: RunnableConfig = {
        configurable: { page: ctx.page, llm: ctx.model, outputRoot: ctx.outputRoot, logger: ctx.logger },
    };

    const make = (name: CapabilityName, description: string, schema: z.ZodObject<z.ZodRawShape> = EMPTY_ZOD_SCHEMA) =>
        tool(
            async () => {
                const patch = await nodes[name](ctx.state, config);
                Object.assign(ctx.state, patch);
                const summary = summarize(name, patch);
                ctx.logger?.log(`能力工具 ${name}：${summary}`);
                return summary;
            },
            { name, description, schema }
        );

    return [
        make('explore_sitemap', '探索站点主导航，生成站点地图（sitemap）'),
        make(
            'mine_page',
            '为站点地图中尚未生成 page entity 的页面生成 page entity 文件',
            z.object({
                url: z.string().optional().describe('指定目标页面 URL（可选，默认按目标相关度选取）'),
                title: z.string().optional().describe('指定目标页面标题（可选）'),
            })
        ),
        make(
            'plan_tests',
            '根据目标生成测试计划（TestPlan）',
            z.object({ goal: z.string().optional().describe('本轮的测试目标（可选，默认沿用会话目标）') })
        ),
        make('generate_code', '根据当前测试计划生成 route 与 spec 文件'),
        make(
            'run_tests',
            '执行已生成的 spec，返回通过/失败结果',
            z.object({ specPath: z.string().optional().describe('指定要执行的 spec 相对路径（可选）') })
        ),
        make('repair_failures', '分析测试失败，产出修复建议（pendingFixes）'),
        make('scout', '对目标相关页面批量侦察，产出结构化 DOM JSON 供 mine_page 使用'),
    ];
}

const EMPTY_ZOD_SCHEMA = z.object({});
```

- [ ] **Step 5: 运行测试确认通过**

Run: `npx playwright test agent/chat/capability-tools.spec.ts --workers=1 --reporter=list`
Expected: PASS 4/4。

- [ ] **Step 6: 类型检查（旧导出未删，session.ts 仍可编译）**

Run: `npx tsc --noEmit`
Expected: 无输出（0 错误）。

- [ ] **Step 7: 提交**

```bash
git add agent/chat/capability-tools.ts agent/chat/capability-tools.spec.ts
git commit -m "feat: 能力工具新增 StructuredTool 形态（buildCapabilityTools）"
```

---

### Task 5: 工具守卫（脱敏 + HITL 确认门）

**Files:**
- Create: `agent/chat/tool-guard.ts`
- Test: `agent/chat/tool-guard.spec.ts`

**Interfaces:**
- Consumes: `interrupt`（`@langchain/langgraph` 根导出）、`isDestructiveTool`（Task 4）。
- Produces:
  - `const SENSITIVE_KEY: RegExp`
  - `function redactArgs(value: unknown): unknown`
  - `function safeArgsText(args: Record<string, unknown>): string`
  - `interface ConfirmRequest { tool: string; argsText: string; question: string }`
  - `function confirmDestructive(name: string, args: Record<string, unknown>, opts?: { autoApprove?: boolean }): string | null` —— `null`=放行，字符串=拒绝理由（Task 6 消费）

- [ ] **Step 1: 写失败测试**

Create `agent/chat/tool-guard.spec.ts`:

```ts
import { test, expect } from '../../fixtures';
import { confirmDestructive, safeArgsText, redactArgs } from './tool-guard';

test('safeArgsText 递归脱敏敏感字段，保留非敏感字段', () => {
    const text = safeArgsText({
        headers: { Authorization: 'Bearer TOP_SECRET_TOKEN', 'X-Trace': 'trace-1' },
        body: { password: 'P@ssw0rd', name: 'Demo' },
    });
    expect(text).not.toContain('TOP_SECRET_TOKEN');
    expect(text).not.toContain('P@ssw0rd');
    expect(text).toContain('trace-1');
    expect(text).toContain('Demo');
    expect(text).toContain('***');
});

test('redactArgs 处理数组与嵌套', () => {
    const out = redactArgs({ list: [{ token: 'abc' }, { keep: 1 }] });
    expect(JSON.stringify(out)).not.toContain('abc');
    expect(JSON.stringify(out)).toContain('"keep":1');
});

test('只读/能力工具或 autoApprove 时直接放行（不触发 interrupt）', () => {
    expect(confirmDestructive('appCardExists', {})).toBeNull();
    expect(confirmDestructive('explore_sitemap', {})).toBeNull();
    expect(confirmDestructive('deleteAllDrawerRulesExceptBuiltin', {}, { autoApprove: true })).toBeNull();
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx playwright test agent/chat/tool-guard.spec.ts --workers=1 --reporter=list`
Expected: FAIL —— 找不到模块 `./tool-guard`。

- [ ] **Step 3: 实现**

Create `agent/chat/tool-guard.ts`:

```ts
/**
 * 工具守卫：破坏性工具的 HITL 确认门 + 参数凭据脱敏。
 * 确认门用 LangGraph 原生 interrupt()：仅在「破坏性且未 autoApprove」时抛中断，
 * resume 值 { accept } 为真才放行；被拒时返回中文拒绝语（不执行副作用）。
 */
import { interrupt } from '@langchain/langgraph';
import { isDestructiveTool } from './capability-tools';

/** 命中即脱敏的字段名（值替换为 ***），避免 token/密码写入日志与确认提示。 */
export const SENSITIVE_KEY = /(authorization|cookie|token|password|passwd|secret|api[-_]?key|credential|auth)/i;

/** 递归脱敏：对象/数组中命中敏感字段名的值替换为 ***，其余递归处理。 */
export function redactArgs(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(redactArgs);
    }
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
            out[key] = SENSITIVE_KEY.test(key) ? '***' : redactArgs(val);
        }
        return out;
    }
    return value;
}

/** 把工具参数序列化为安全字符串：敏感字段脱敏后再 JSON 化。 */
export function safeArgsText(args: Record<string, unknown>): string {
    return JSON.stringify(redactArgs(args));
}

/** interrupt() 的入参载荷，也是 ChatRunner 交给 confirm 回调的对象。 */
export interface ConfirmRequest {
    tool: string;
    argsText: string;
    question: string;
}

/**
 * 破坏性工具确认门。
 * 返回 null 表示放行；返回字符串表示用户拒绝（字符串作为工具结果回喂模型）。
 * 注意：interrupt() 靠抛 GraphInterrupt 传播，调用方不得用 try/catch 吞掉。
 */
export function confirmDestructive(
    name: string,
    args: Record<string, unknown>,
    opts: { autoApprove?: boolean } = {}
): string | null {
    if (!isDestructiveTool(name) || opts.autoApprove) {
        return null;
    }
    const argsText = safeArgsText(args);
    const answer = interrupt<ConfirmRequest, { accept?: boolean } | undefined>({
        tool: name,
        argsText,
        question: `工具 ${name} 可能产生写操作副作用，参数 ${argsText}，是否继续？[y/N] `,
    });
    return answer?.accept ? null : `用户拒绝执行 ${name}`;
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx playwright test agent/chat/tool-guard.spec.ts --workers=1 --reporter=list`
Expected: PASS 3/3。

- [ ] **Step 5: 提交**

```bash
git add agent/chat/tool-guard.ts agent/chat/tool-guard.spec.ts
git commit -m "feat: 新增工具守卫（凭据脱敏 + interrupt 确认门）"
```

---

### Task 6: ops 工具 StructuredTool 封装

**Files:**
- Create: `agent/chat/ops-tools.ts`
- Test: `agent/chat/ops-tools.spec.ts`

**Interfaces:**
- Consumes: `tool`（`@langchain/core/tools`）、`z`、`Tool` / `listTools`（`agent/tools/registry.ts`）、`confirmDestructive` / `safeArgsText`（Task 5）。
- Produces:
  - `interface OpsToolsContext { state: AgentState; page: Page; autoApprove?: boolean; logger?: AgentLogger; opsTools?: OpsTool[] }`
  - `function buildOpsTools(ctx: OpsToolsContext): StructuredToolInterface[]`（Task 8 消费）

- [ ] **Step 1: 写失败测试**

Create `agent/chat/ops-tools.spec.ts`:

```ts
import { test, expect } from '../../fixtures';
import { z } from 'zod';
import type { AgentState } from '../state';
import type { Tool as OpsTool } from '../tools/registry';
import { buildOpsTools } from './ops-tools';

const state = {} as AgentState;

test('ops 包装为 StructuredTool，名/schema 与原 ops 一致，正常执行并回传字符串', async () => {
    const calls: string[] = [];
    const ops: OpsTool[] = [
        {
            name: 'appCardExists',
            description: '查询应用卡片是否存在',
            inputSchema: z.object({ name: z.string() }),
            handler: async (_ctx, args) => {
                calls.push((args as { name: string }).name);
                return 'ok';
            },
        },
    ];

    const tools = buildOpsTools({ state, page: {} as never, opsTools: ops });

    expect(tools).toHaveLength(1);
    expect(tools[0].name).toBe('appCardExists');
    expect(tools[0].schema).toBeInstanceOf(z.ZodObject);

    const out = await tools[0].invoke({ name: 'Demo' });
    expect(calls).toEqual(['Demo']);
    expect(out).toBe('ok');
});

test('autoApprove 时破坏性 ops 直接执行；参数脱敏后记录日志', async () => {
    const lines: string[] = [];
    const ops: OpsTool[] = [
        {
            name: 'sendProxyRequest',
            description: '发送代理请求',
            inputSchema: z.object({
                headers: z.record(z.string()).optional(),
                body: z.record(z.string()).optional(),
            }),
            handler: async () => 'sent',
        },
    ];

    const tools = buildOpsTools({
        state,
        page: {} as never,
        autoApprove: true,
        logger: { log: (m: string) => lines.push(m), warn: (m: string) => lines.push(m), error() {} } as never,
        opsTools: ops,
    });

    const out = await tools[0].invoke({
        headers: { Authorization: 'Bearer TOP_SECRET_TOKEN' },
        body: { password: 'P@ssw0rd' },
    });

    expect(out).toBe('sent');
    const logged = lines.join('\n');
    expect(logged).toContain('sendProxyRequest');
    expect(logged).not.toContain('TOP_SECRET_TOKEN');
    expect(logged).not.toContain('P@ssw0rd');
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx playwright test agent/chat/ops-tools.spec.ts --workers=1 --reporter=list`
Expected: FAIL —— 找不到模块 `./ops-tools`。

- [ ] **Step 3: 实现**

Create `agent/chat/ops-tools.ts`:

```ts
/**
 * ops 工具：把 registry 中的 Tool 包装为 LangChain StructuredTool，供对话图调用。
 * 破坏性工具经 confirmDestructive 走 HITL 确认；参数先脱敏再记录。
 */
import { tool } from '@langchain/core/tools';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { z } from 'zod';
import type { Page } from '@playwright/test';
import type { AgentState } from '../state';
import type { Tool as OpsTool } from '../tools/registry';
import { listTools } from '../tools/registry';
import type { AgentLogger } from '../utils/logger';
import { confirmDestructive, safeArgsText } from './tool-guard';

export interface OpsToolsContext {
    state: AgentState;
    page: Page;
    autoApprove?: boolean;
    logger?: AgentLogger;
    /** 默认取 registry.listTools()；测试可注入 stub */
    opsTools?: OpsTool[];
}

/** 把 registry 的 ops 包装成 StructuredTool。 */
export function buildOpsTools(ctx: OpsToolsContext): StructuredToolInterface[] {
    const ops = ctx.opsTools ?? listTools();

    return ops.map((op) =>
        tool(
            async (args: Record<string, unknown>) => {
                // 破坏性工具：interrupt 确认（autoApprove 或只读时直接放行）
                const rejection = confirmDestructive(op.name, args, { autoApprove: ctx.autoApprove });
                if (rejection) {
                    ctx.logger?.warn(rejection);
                    return rejection;
                }
                ctx.logger?.log(`⚠ 调用工具：${op.name} 参数 ${safeArgsText(args)}`);
                const result = await op.handler({ page: ctx.page, state: ctx.state }, args);
                return typeof result === 'string' ? result : JSON.stringify(result ?? null);
            },
            { name: op.name, description: op.description, schema: op.inputSchema as z.ZodObject<z.ZodRawShape> }
        )
    );
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx playwright test agent/chat/ops-tools.spec.ts --workers=1 --reporter=list`
Expected: PASS 2/2。

- [ ] **Step 5: 提交**

```bash
git add agent/chat/ops-tools.ts agent/chat/ops-tools.spec.ts
git commit -m "feat: 新增 ops 工具 StructuredTool 封装（含破坏性确认）"
```

---

### Task 7: 对话图 buildChatGraph

**Files:**
- Create: `agent/chat/graph.ts`
- Test: `agent/chat/graph.spec.ts`

**Interfaces:**
- Consumes: `createReactAgent`（`@langchain/langgraph/prebuilt`）、`BaseChatModel`、`StructuredToolInterface`、`BaseCheckpointSaver`、`CHAT_SYSTEM_PROMPT`。
- Produces:
  - `interface BuildChatGraphOptions { model: BaseChatModel; tools: StructuredToolInterface[]; checkpointer?: BaseCheckpointSaver }`
  - `function buildChatGraph(options: BuildChatGraphOptions): CompiledStateGraph`（返回 `createReactAgent` 的图，Task 8/9 消费）

- [ ] **Step 1: 写失败测试**

Create `agent/chat/graph.spec.ts`:

```ts
import { test, expect } from '../../fixtures';
import { z } from 'zod';
import { HumanMessage } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { MockChatModel } from '../llm/mock-chat-model';
import { buildChatGraph } from './graph';

test('buildChatGraph 驱动 agent→tools→agent，工具结果回填为 ToolMessage', async () => {
    const model = new MockChatModel([
        { toolCalls: [{ id: 't1', name: 'echo', args: { text: 'hi' } }] },
        { text: '完成' },
    ]);
    const echo = tool(async (args: { text: string }) => `echo:${args.text}`, {
        name: 'echo',
        description: '回声',
        schema: z.object({ text: z.string() }),
    });

    const graph = buildChatGraph({ model, tools: [echo] });
    const out = (await graph.invoke({ messages: [new HumanMessage('说点什么')] })) as { messages: BaseMessage[] };

    const toolMsg = out.messages.find((m) => m.getType() === 'tool');
    expect(toolMsg).toBeDefined();
    expect(String(toolMsg!.content)).toContain('echo:hi');
    expect(String(out.messages[out.messages.length - 1].content)).toContain('完成');
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx playwright test agent/chat/graph.spec.ts --workers=1 --reporter=list`
Expected: FAIL —— 找不到模块 `./graph`。

- [ ] **Step 3: 实现**

Create `agent/chat/graph.ts`:

```ts
/**
 * 对话图：封装 LangGraph 预制 createReactAgent（agent + ToolNode + 工具条件路由）。
 * 图 state 只承载 messages；领域状态由 ChatRunner 持有（spec §5.2）。
 */
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import { CHAT_SYSTEM_PROMPT } from './system.prompt';

export interface BuildChatGraphOptions {
    model: BaseChatModel;
    tools: StructuredToolInterface[];
    /** 传入 MemorySaver 以支持 interrupt/resume（HITL） */
    checkpointer?: BaseCheckpointSaver;
}

/** 构造对话图；checkpointer 缺省时无中断能力。 */
export function buildChatGraph({ model, tools, checkpointer }: BuildChatGraphOptions) {
    return createReactAgent({
        llm: model,
        tools,
        prompt: CHAT_SYSTEM_PROMPT,
        checkpointer,
    });
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx playwright test agent/chat/graph.spec.ts --workers=1 --reporter=list`
Expected: PASS 1/1。

- [ ] **Step 5: 提交**

```bash
git add agent/chat/graph.ts agent/chat/graph.spec.ts
git commit -m "feat: 新增对话图 buildChatGraph（createReactAgent 封装）"
```

---

### Task 8: ChatRunner 会话持有者

**Files:**
- Create: `agent/chat/runner.ts`
- Test: `agent/chat/runner.spec.ts`

**Interfaces:**
- Consumes: `buildChatGraph`（Task 7）、`buildCapabilityTools`（Task 4）、`buildOpsTools`（Task 6）、`ConfirmRequest`（Task 5）、`MemorySaver` / `Command` / `GraphRecursionError`（`@langchain/langgraph`）、`HumanMessage` / `BaseMessage`、`AgentState` / `LoginEnv`、`AgentLogger`、`buildPageCatalog`、`listTools`。
- Produces:
  - `interface ChatRunnerOptions { env: LoginEnv; page: Page; model: BaseChatModel; outputRoot?: string; maxHopsPerTurn?: number; autoApprove?: boolean; confirm?: (request: ConfirmRequest) => Promise<boolean>; logger?: AgentLogger; capabilityTools?: StructuredToolInterface[]; opsTools?: StructuredToolInterface[]; checkpointer?: BaseCheckpointSaver }`
  - `class ChatRunner { readonly state: AgentState; readonly messages: BaseMessage[]; reset(): void; listTools(): {name;description}[]; turn(input: string): Promise<void> }`
  - `function recursionLimitFor(maxHops: number): number`（导出以便单测）

- [ ] **Step 1: 写失败测试**

Create `agent/chat/runner.spec.ts`:

```ts
import { test, expect } from '../../fixtures';
import { z } from 'zod';
import { tool } from '@langchain/core/tools';
import { MemorySaver } from '@langchain/langgraph';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { LoginEnv } from '../state';
import { MockChatModel } from '../llm/mock-chat-model';
import { ChatRunner, recursionLimitFor } from './runner';

const ENV: LoginEnv = {
    baseUrl: 'http://example.test',
    testServiceUrl: 'http://example.test',
    username: 'u',
    password: 'p',
    ignoreHttpsErrors: true,
};

const silentLogger = { log() {}, warn() {}, error() {} } as never;

test('recursionLimitFor 按每跳 2 个 super-step 折算', () => {
    expect(recursionLimitFor(25)).toBe(51);
    expect(recursionLimitFor(3)).toBe(7);
});

test('① 工具循环：执行能力工具 → 回填 ToolMessage → 末轮收束', async () => {
    const calls: string[] = [];
    const explore: StructuredToolInterface = tool(
        async () => {
            calls.push('explore_sitemap');
            return '发现 1 个页面';
        },
        { name: 'explore_sitemap', description: '探索', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 't1', name: 'explore_sitemap', args: {} }] },
        { text: '已完成探索' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: {} as never,
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [explore],
        opsTools: [],
    });

    await runner.turn('探索站点');

    expect(calls).toEqual(['explore_sitemap']);
    const toolMsg = runner.messages.find((m) => m.getType() === 'tool');
    expect(toolMsg).toBeDefined();
    expect(String(toolMsg!.content)).toContain('发现 1 个页面');
});

test('② 破坏性工具 + 用户拒绝 → 不执行副作用，回喂拒绝信息', async () => {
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
    const runner = new ChatRunner({
        env: ENV,
        page: {} as never,
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [],
        opsTools: [del],
        confirm: async () => false,
    });

    await runner.turn('删除规则');

    expect(sideEffects).toEqual([]);
    expect(runner.messages.some((m) => m.getType() === 'tool' && String(m.content).includes('用户拒绝执行'))).toBe(true);
});

test('③ autoApprove → 破坏性工具直接执行', async () => {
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
    const runner = new ChatRunner({
        env: ENV,
        page: {} as never,
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        autoApprove: true,
        capabilityTools: [],
        opsTools: [del],
        confirm: async () => false,
    });

    await runner.turn('删除规则');

    expect(sideEffects).toEqual(['ran']);
});

test('④ 工具抛错 → ToolNode 回喂 error，会话不抛', async () => {
    const boom: StructuredToolInterface = tool(
        async () => {
            throw new Error('节点炸了');
        },
        { name: 'explore_sitemap', description: 'boom', schema: z.object({}) }
    );
    const model = new MockChatModel([
        { toolCalls: [{ id: 't1', name: 'explore_sitemap', args: {} }] },
        { text: '已处理异常' },
    ]);
    const runner = new ChatRunner({
        env: ENV,
        page: {} as never,
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [boom],
        opsTools: [],
    });

    await expect(runner.turn('探索')).resolves.toBeUndefined();
    expect(runner.messages.some((m) => m.getType() === 'tool' && String(m.content).includes('节点炸了'))).toBe(true);
});

test('⑤ 每轮都请求工具 → 在跳数上限收敛并回喂中文提示', async () => {
    const model = new MockChatModel(() => ({ toolCalls: [{ id: 't', name: 'explore_sitemap', args: {} }] }));
    const echo: StructuredToolInterface = tool(async () => 'ok', {
        name: 'explore_sitemap',
        description: '探索',
        schema: z.object({}),
    });
    const runner = new ChatRunner({
        env: ENV,
        page: {} as never,
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        maxHopsPerTurn: 3,
        capabilityTools: [echo],
        opsTools: [],
    });

    await runner.turn('一直调用');

    expect(runner.messages.some((m) => String(m.content).includes('上限'))).toBe(true);
});

test('②b reset 后历史清空、线程更换（Review Focus #2）', async () => {
    const echo: StructuredToolInterface = tool(async () => 'ok', {
        name: 'explore_sitemap',
        description: '探索',
        schema: z.object({}),
    });
    const model = new MockChatModel([{ text: '第一次' }, { text: '第二次' }]);
    const runner = new ChatRunner({
        env: ENV,
        page: {} as never,
        model,
        logger: silentLogger,
        checkpointer: new MemorySaver(),
        capabilityTools: [echo],
        opsTools: [],
    });

    await runner.turn('第一次提问');
    expect(runner.messages.length).toBeGreaterThan(0);

    runner.reset();
    expect(runner.messages).toHaveLength(0);

    await runner.turn('第二次提问');
    expect(runner.messages.some((m) => m.getType() === 'human' && String(m.content).includes('第二次提问'))).toBe(true);
    expect(runner.messages.some((m) => m.getType() === 'human' && String(m.content).includes('第一次提问'))).toBe(false);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx playwright test agent/chat/runner.spec.ts --workers=1 --reporter=list`
Expected: FAIL —— 找不到模块 `./runner`。

- [ ] **Step 3: 实现**

Create `agent/chat/runner.ts`:

```ts
/**
 * ChatRunner：对话 Agent 的会话持有者。
 * 持有领域 AgentState 与工具落地实现；每轮把用户输入包成 HumanMessage 交给对话图，
 * 图内工具 interrupt() 暂停时用 getState 侦测，经 confirm 回调取答复后 resume 续跑。
 * 领域状态由本类持有，图 state 只存 messages（spec §5.2）。
 */
import { HumanMessage } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { Page } from '@playwright/test';
import { MemorySaver, Command, GraphRecursionError } from '@langchain/langgraph';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import type { AgentState, LoginEnv } from '../state';
import { buildPageCatalog } from '../tools/page-catalog';
import { AgentLogger } from '../utils/logger';
import { buildCapabilityTools } from './capability-tools';
import { buildOpsTools } from './ops-tools';
import { buildChatGraph } from './graph';
import type { ConfirmRequest } from './tool-guard';

const DEFAULT_MAX_HOPS = 25;

/** 每跳（agent + tools）消耗 2 个 super-step，故 recursionLimit = 2 * maxHops + 1。 */
export function recursionLimitFor(maxHops: number): number {
    return maxHops * 2 + 1;
}

export interface ChatRunnerOptions {
    env: LoginEnv;
    page: Page;
    model: BaseChatModel;
    outputRoot?: string;
    /** 单轮工具调用上限，默认 25 */
    maxHopsPerTurn?: number;
    /** 破坏性工具是否免确认，默认 false */
    autoApprove?: boolean;
    /** 确认回调；默认走 readline y/n。入参为工具中断载荷。 */
    confirm?: (request: ConfirmRequest) => Promise<boolean>;
    logger?: AgentLogger;
    /** 预构造的能力工具；缺省时用 buildCapabilityTools */
    capabilityTools?: StructuredToolInterface[];
    /** 预构造的 ops 工具；缺省时用 buildOpsTools(registry) */
    opsTools?: StructuredToolInterface[];
    /** 缺省 MemorySaver */
    checkpointer?: BaseCheckpointSaver;
}

/** 默认确认：readline 询问 y/n。 */
async function defaultConfirm(request: ConfirmRequest): Promise<boolean> {
    const readline = await import('readline');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
        const answer = await new Promise<string>((resolve) => rl.question(request.question, resolve));
        return /^y(es)?$/i.test(answer.trim());
    } finally {
        rl.close();
    }
}

/** 从图快照中取出中断载荷（invoke 返回值不含 __interrupt__，必须走 getState）。 */
function extractInterrupt(snapshot: {
    next?: string[];
    tasks?: { interrupts?: { value?: unknown }[] }[];
}): ConfirmRequest | null {
    if (!snapshot.next || snapshot.next.length === 0) return null;
    for (const task of snapshot.tasks ?? []) {
        for (const it of task.interrupts ?? []) {
            if (it.value) return it.value as ConfirmRequest;
        }
    }
    return null;
}

export class ChatRunner {
    /** 跨轮累积的领域状态，暴露给 /status */
    readonly state: AgentState;
    /** 对话历史（每轮同步自图检查点），供调试与断言 */
    messages: BaseMessage[] = [];

    private readonly options: ChatRunnerOptions;
    private readonly logger: AgentLogger;
    private readonly graph: ReturnType<typeof buildChatGraph>;
    private readonly tools: StructuredToolInterface[];
    private readonly maxHopsPerTurn: number;
    private readonly confirm: (request: ConfirmRequest) => Promise<boolean>;
    private threadId: string;
    private threadSeq = 0;

    constructor(options: ChatRunnerOptions) {
        this.options = options;
        this.logger = options.logger ?? new AgentLogger(options.outputRoot);
        this.maxHopsPerTurn = options.maxHopsPerTurn ?? DEFAULT_MAX_HOPS;
        this.confirm = options.confirm ?? defaultConfirm;
        this.threadId = this.nextThreadId();

        // 先建领域状态：能力/ops 工具经闭包读它，故 state 必须先于工具存在。
        this.state = {
            goal: '',
            env: options.env,
            iteration: 0,
            maxIterations: 3,
            hopCount: 0,
            maxHops: this.maxHopsPerTurn,
            sitemap: [],
            availablePages: buildPageCatalog(),
            availableOps: [],
            generatedPages: [],
            generatedRoutes: [],
            generatedSpecs: [],
            testResults: [],
            currentPlan: null,
            pendingFixes: [],
            finalReport: '',
        };

        const capabilityTools =
            options.capabilityTools ??
            buildCapabilityTools({
                state: this.state,
                page: options.page,
                model: options.model,
                outputRoot: options.outputRoot,
                logger: this.logger,
            });
        const opsTools =
            options.opsTools ??
            buildOpsTools({
                state: this.state,
                page: options.page,
                autoApprove: options.autoApprove,
                logger: this.logger,
            });
        this.tools = [...capabilityTools, ...opsTools];

        // availableOps 依赖最终工具集，工具就绪后补写（state 对象已被工具闭包持有，原地改即可）。
        this.state.availableOps = this.tools.map((t) => ({ name: t.name, description: t.description }));

        this.graph = buildChatGraph({
            model: options.model,
            tools: this.tools,
            checkpointer: options.checkpointer ?? new MemorySaver(),
        });
    }

    private nextThreadId(): string {
        this.threadSeq += 1;
        return `chat-${this.threadSeq}`;
    }

    /** 清空对话历史：换 thread_id，图检查点从零开始；保留 page / state。 */
    reset(): void {
        this.messages = [];
        this.threadId = this.nextThreadId();
    }

    /** 列出当前会话暴露给模型的工具，供 REPL /tools。 */
    listTools(): { name: string; description: string }[] {
        return this.tools.map((t) => ({ name: t.name, description: t.description }));
    }

    /** 处理一句用户输入，跑完整个工具循环（含中断/续跑）。 */
    async turn(input: string): Promise<void> {
        const config = this.buildConfig();
        const warning = await this.runGraph({ messages: [new HumanMessage(input)] }, config);
        this.syncMessages(await this.graph.getState(config));
        if (warning) {
            this.messages.push(new HumanMessage(warning));
        }
        const lastAi = [...this.messages].reverse().find((m) => m.getType() === 'ai');
        if (lastAi && String(lastAi.content).trim()) {
            this.logger.log(`助手：${String(lastAi.content).trim()}`);
        }
    }

    private async runGraph(payload: unknown, config: ReturnType<ChatRunner['buildConfig']>): Promise<string | null> {
        let next = payload;
        for (;;) {
            try {
                await this.graph.invoke(next as never, config as never);
            } catch (err) {
                if (err instanceof GraphRecursionError) {
                    const warning = `（系统提示：已达单轮工具调用上限 ${this.maxHopsPerTurn}，本轮中止，请告知用户并等待下一步指示。）`;
                    this.logger.warn(warning);
                    return warning;
                }
                throw err;
            }
            const snapshot = (await this.graph.getState(config as never)) as unknown as {
                next?: string[];
                tasks?: { interrupts?: { value?: unknown }[] }[];
            };
            const request = extractInterrupt(snapshot);
            if (!request) return null;
            const accept = await this.confirm(request);
            // resume 值必须真值对象，否则抛 EmptyInputError
            next = new Command({ resume: { accept } });
        }
    }

    private syncMessages(snapshot: { values?: { messages?: BaseMessage[] } }): void {
        this.messages = (snapshot.values?.messages as BaseMessage[]) ?? [];
    }

    private buildConfig() {
        return {
            configurable: { thread_id: this.threadId },
            recursionLimit: recursionLimitFor(this.maxHopsPerTurn),
        };
    }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx playwright test agent/chat/runner.spec.ts --workers=1 --reporter=list`
Expected: PASS 6/6。

- [ ] **Step 5: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无输出（0 错误）。

- [ ] **Step 6: 提交**

```bash
git add agent/chat/runner.ts agent/chat/runner.spec.ts
git commit -m "feat: 新增 ChatRunner（invoke/中断检测/resume）"
```

---

### Task 9: 真实 interrupt/resume 图级集成

**Files:**
- Test: `agent/chat/interrupt.spec.ts`（Create）

**Interfaces:**
- Consumes: `buildChatGraph`（Task 7）、`buildOpsTools`（Task 6）、`MemorySaver` / `Command` / `EmptyInputError`（`@langchain/langgraph`）、`MockChatModel`、`HumanMessage`。
- Produces: 无（仅验证 spec §5.4 / §8.2 的 HITL 往返）

- [ ] **Step 1: 写失败测试**

Create `agent/chat/interrupt.spec.ts`:

```ts
import { test, expect } from '../../fixtures';
import { z } from 'zod';
import { HumanMessage } from '@langchain/core/messages';
import { MemorySaver, Command } from '@langchain/langgraph';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { AgentState } from '../state';
import type { Tool as OpsTool } from '../tools/registry';
import { MockChatModel } from '../llm/mock-chat-model';
import { buildChatGraph } from './graph';
import { buildOpsTools } from './ops-tools';

/** 造一个必然触发破坏性确认的图 + 副作用记录。 */
function setup() {
    const sideEffects: string[] = [];
    const ops: OpsTool[] = [
        {
            name: 'deleteAllDrawerRulesExceptBuiltin',
            description: '清理抽屉规则',
            inputSchema: z.object({}),
            handler: async () => {
                sideEffects.push('ran');
                return '已清理';
            },
        },
    ];
    const tools: StructuredToolInterface[] = buildOpsTools({
        state: {} as AgentState,
        page: {} as never,
        opsTools: ops,
    });
    const model = new MockChatModel([
        { toolCalls: [{ id: 't1', name: 'deleteAllDrawerRulesExceptBuiltin', args: {} }] },
        { text: '已完成' },
    ]);
    const graph = buildChatGraph({ model, tools, checkpointer: new MemorySaver() });
    const config = { configurable: { thread_id: 'it-1' } };
    return { graph, config, sideEffects };
}

test('首次 invoke 返回不含 __interrupt__；getState 检出中断载荷；未产生副作用', async () => {
    const { graph, config, sideEffects } = setup();

    const first = (await graph.invoke({ messages: [new HumanMessage('删掉规则')] }, config as never)) as Record<string, unknown>;

    expect(first.__interrupt__).toBeUndefined();

    const snapshot = (await graph.getState(config as never)) as unknown as {
        next: string[];
        tasks: { interrupts?: { value?: unknown }[] }[];
    };
    expect(snapshot.next.length).toBeGreaterThan(0);
    const payloads = snapshot.tasks.flatMap((t) => t.interrupts ?? []);
    expect(payloads.length).toBeGreaterThan(0);
    expect(payloads[0].value).toMatchObject({ tool: 'deleteAllDrawerRulesExceptBuiltin' });
    expect(sideEffects).toEqual([]);
});

test('resume accept=true → 工具重入并执行副作用', async () => {
    const { graph, config, sideEffects } = setup();
    await graph.invoke({ messages: [new HumanMessage('删掉规则')] }, config as never);

    await graph.invoke(new Command({ resume: { accept: true } }), config as never);

    expect(sideEffects).toEqual(['ran']);
});

test('resume accept=false → 工具被拒，副作用不发生（Review Focus #4）', async () => {
    const { graph, config, sideEffects } = setup();
    await graph.invoke({ messages: [new HumanMessage('删掉规则')] }, config as never);

    await graph.invoke(new Command({ resume: { accept: false } }), config as never);

    expect(sideEffects).toEqual([]);
});
```

- [ ] **Step 2: 运行测试确认失败（当前尚无中断能力时为真失败）**

Run: `npx playwright test agent/chat/interrupt.spec.ts --workers=1 --reporter=list`
Expected: 若 Task 5/6/7 已完成，本 spec 可能直接 PASS——这是可接受的（它验证的是既有机制）。若 FAIL，按输出定位（常见：`interrupts` 路径取错、`sideEffects` 在首次 invoke 就被写入）。

- [ ] **Step 3: 修正直到通过**

按失败输出调整 `extractInterrupt` 的快照字段路径或 `buildOpsTools` 的确认时机。**不得**为通过而放宽断言（如删掉 `sideEffects==[]` 断言）。

- [ ] **Step 4: 运行测试确认通过**

Run: `npx playwright test agent/chat/interrupt.spec.ts --workers=1 --reporter=list`
Expected: PASS 3/3。

- [ ] **Step 5: 提交**

```bash
git add agent/chat/interrupt.spec.ts
git commit -m "test: 新增 interrupt/resume 图级集成用例"
```

---

### Task 10: REPL 接线到 ChatRunner

**Files:**
- Modify: `agent/chat/repl.ts`
- Test: `agent/chat/repl.spec.ts`（**保持不变**）

**Interfaces:**
- Consumes: `AgentState`、（结构上）`ChatRunner`。
- Produces:
  - `interface ReplSession { readonly state: AgentState; readonly messages: { length: number }; reset(): void; listTools(): { name: string; description: string }[]; turn(input: string): Promise<void> }`
  - `function runRepl(session: ReplSession, io?: ReplIo): Promise<void>`（签名不变，仅形参类型由 `AgentSession` 改为 `ReplSession`）

- [ ] **Step 1: 改类型导入**

把 `agent/chat/repl.ts` 第 7 行：
```ts
import type { AgentSession } from './session';
```
替换为：
```ts
import type { AgentState } from '../state';

/** REPL 依赖的会话接口（结构化匹配 ChatRunner）。 */
export interface ReplSession {
    readonly state: AgentState;
    readonly messages: { length: number };
    reset(): void;
    listTools(): { name: string; description: string }[];
    turn(input: string): Promise<void>;
}
```

- [ ] **Step 2: 改两处类型引用**

- `function describeState(session: AgentSession)` → `function describeState(session: ReplSession)`
- `export async function runRepl(session: AgentSession, io: ReplIo = {...})` → `export async function runRepl(session: ReplSession, io: ReplIo = {...})`
- `void session.runTurn(input)` → `void session.turn(input)`

- [ ] **Step 3: 运行 repl 单测（应保持全绿）**

Run: `npx playwright test agent/chat/repl.spec.ts --workers=1 --reporter=list`
Expected: PASS（`feedLine` 纯函数用例数不变）。

> 说明：`session.runTurn` 改 `session.turn` 后，`session.ts` 不再满足 `ReplSession`；但 `session.ts` 仍在（Task 12 删），Task 11 会让 `main.ts` 改喂 `ChatRunner`，故此处不影响编译。

- [ ] **Step 4: 类型检查（暂允许 session.ts 相关错误）**

Run: `npx tsc --noEmit`
Expected: 0 错误（`session.ts` 未被 `repl.ts` 引用后仍自带类型，应无错）。若报 `session.ts` 未被使用相关错误，忽略并在 Task 12 一并清理。

- [ ] **Step 5: 提交**

```bash
git add agent/chat/repl.ts
git commit -m "refactor: REPL 改依赖 ReplSession 结构接口，等待接入 ChatRunner"
```

---

### Task 11: main.ts 组装 ChatRunner

**Files:**
- Modify: `agent/chat/main.ts`
- Modify: `agent/chat/main.spec.ts`

**Interfaces:**
- Consumes: `createChatModel`（Task 3）、`ChatRunner` / `ChatRunnerOptions`（Task 8）、`parseChatEnv`（保持）、`runRepl` / `ReplSession`（Task 10）。
- Produces:
  - `function buildRunnerOptions(env: LoginEnv, page: Page, model: BaseChatModel, opts: BuildSessionOptionsInput): ChatRunnerOptions`
  - `function parseChatEnv(env: NodeJS.ProcessEnv): ChatEnvOptions`（不变）

- [ ] **Step 1: 改写 main.spec.ts 的两条用例**

Replace `agent/chat/main.spec.ts`:

```ts
import { test, expect } from '../../fixtures';
import { parseChatEnv, buildRunnerOptions } from './main';
import type { LoginEnv } from '../state';
import { MockChatModel } from '../llm/mock-chat-model';

const ENV: LoginEnv = {
    baseUrl: 'http://example.test',
    testServiceUrl: 'http://example.test',
    username: 'u',
    password: 'p',
    ignoreHttpsErrors: true,
};

test('parseChatEnv：maxHops 默认 25，autoApprove 解析布尔', () => {
    expect(parseChatEnv({}).maxHops).toBe(25);
    expect(parseChatEnv({}).autoApprove).toBe(false);
    expect(parseChatEnv({ AGENT_CHAT_MAX_HOPS: '5' }).maxHops).toBe(5);
    expect(parseChatEnv({ AGENT_CHAT_MAX_HOPS: 'abc' }).maxHops).toBe(25);
    expect(parseChatEnv({ AGENT_CHAT_AUTO_APPROVE: '1' }).autoApprove).toBe(true);
    expect(parseChatEnv({ AGENT_CHAT_AUTO_APPROVE: 'true' }).autoApprove).toBe(true);
    expect(parseChatEnv({ AGENT_CHAT_AUTO_APPROVE: '0' }).autoApprove).toBe(false);
});

test('buildRunnerOptions 组装 env/page/model + 会话参数', () => {
    const model = new MockChatModel('');
    const opts = buildRunnerOptions(ENV, {} as never, model, { maxHopsPerTurn: 7, autoApprove: true });

    expect(opts.env).toBe(ENV);
    expect(opts.model).toBe(model);
    expect(opts.page).toEqual({});
    expect(opts.maxHopsPerTurn).toBe(7);
    expect(opts.autoApprove).toBe(true);
});
```

> 集成覆盖（MockChatModel 多轮 + stub 能力工具驱动 state 演进）已由 `runner.spec.ts` 承担，此处不再重复。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx playwright test agent/chat/main.spec.ts --workers=1 --reporter=list`
Expected: FAIL —— `buildRunnerOptions` is not exported。

- [ ] **Step 3: 改写 main.ts**

Replace `agent/chat/main.ts`:

```ts
/**
 * 对话式 Agent 入口：组装浏览器 / 登录 / ChatRunner，进入 REPL。
 * 用法：npx tsx agent/chat/main.ts（通常由 agent/cli.ts 的 chat 子命令 spawn）。
 */
import * as path from 'path';
import { chromium } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { createChatModel } from '../llm/chat-model';
import { clearTools } from '../tools/registry';
import { registerOpsTools } from '../tools/ops.tools';
import { loadDotEnv, loadLoginEnv } from '../utils/env';
import { performLogin } from '../utils/login';
import { ChatRunner } from './runner';
import type { ChatRunnerOptions } from './runner';
import { runRepl } from './repl';
import type { LoginEnv } from '../state';

const DEFAULT_MAX_HOPS = 25;

export interface ChatEnvOptions {
    /** 单轮工具调用上限（AGENT_CHAT_MAX_HOPS，默认 25） */
    maxHops: number;
    /** 是否免确认破坏性工具（AGENT_CHAT_AUTO_APPROVE） */
    autoApprove: boolean;
}

/** 从环境变量解析 chat 会话参数（纯函数，便于单测）。 */
export function parseChatEnv(env: NodeJS.ProcessEnv): ChatEnvOptions {
    const rawHops = Number.parseInt(env.AGENT_CHAT_MAX_HOPS ?? '', 10);
    const maxHops = Number.isFinite(rawHops) && rawHops > 0 ? rawHops : DEFAULT_MAX_HOPS;

    const rawApprove = (env.AGENT_CHAT_AUTO_APPROVE ?? '').trim().toLowerCase();
    const autoApprove = rawApprove === '1' || rawApprove === 'true' || rawApprove === 'yes';

    return { maxHops, autoApprove };
}

export interface BuildSessionOptionsInput {
    maxHopsPerTurn?: number;
    autoApprove?: boolean;
    outputRoot?: string;
}

/** 组装 ChatRunner 选项（不触发真实副作用，便于单测）。 */
export function buildRunnerOptions(
    env: LoginEnv,
    page: Page,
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
    };
}

/** 启动对话式 Agent：拉起浏览器、登录、进入 REPL。 */
export async function main(): Promise<void> {
    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    const env = loadLoginEnv(process.env.ENV_FILE ?? 'login.env');
    const model = createChatModel();
    const { maxHops, autoApprove } = parseChatEnv(process.env);

    clearTools();
    registerOpsTools();

    const browser = await chromium.launch({ headless: false });
    try {
        const context = await browser.newContext({ ignoreHTTPSErrors: env.ignoreHttpsErrors });
        const page = await context.newPage();
        await page.goto(env.baseUrl, { waitUntil: 'domcontentloaded' });
        await performLogin(page, env);

        const runner = new ChatRunner(buildRunnerOptions(env, page, model, { maxHopsPerTurn: maxHops, autoApprove }));
        console.log(
            `对话式 Agent 已就绪（maxHops=${maxHops}, autoApprove=${autoApprove}）。输入 /help 查看命令，/exit 退出。`
        );
        await runRepl(runner);
    } finally {
        await browser.close();
    }
}

// 仅在作为入口直接运行时启动，被测试 import 时不触发浏览器。
if (require.main === module) {
    main().catch((error) => {
        console.error(`[chat] 错误：${error instanceof Error ? error.message : String(error)}`);
        process.exit(1);
    });
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx playwright test agent/chat/main.spec.ts --workers=1 --reporter=list`
Expected: PASS 2/2。

- [ ] **Step 5: 提交**

```bash
git add agent/chat/main.ts agent/chat/main.spec.ts
git commit -m "feat: chat 入口改为组装 ChatRunner（MemorySaver）"
```

---

### Task 12: 删除自研会话与旧能力工具导出

**Files:**
- Delete: `agent/chat/session.ts`、`agent/chat/session.spec.ts`、`agent/chat/tool-schema.ts`、`agent/chat/tool-schema.spec.ts`
- Modify: `agent/chat/capability-tools.ts`（删除 Task 4 保留的旧导出）

**Interfaces:**
- Consumes: 无
- Produces: 无（净删除）

- [ ] **Step 1: 确认无残留引用**

Run: `grep -rn "session'\|tool-schema\|AgentSession\|toLlmTools\|toLlmTool\|CAPABILITY_TOOLS\|createCapabilityTools\|CapabilityResult\|CapabilityTool\b" agent --include='*.ts'`
Expected: 仅剩 `agent/chat/session.ts`、`session.spec.ts`、`tool-schema.ts`、`tool-schema.spec.ts` 自身，以及 `capability-tools.ts` 内的旧导出。若出现其它文件（如 `cli.ts`），先改为不引用再继续。

- [ ] **Step 2: 删除文件**

```bash
git rm agent/chat/session.ts agent/chat/session.spec.ts agent/chat/tool-schema.ts agent/chat/tool-schema.spec.ts
```

- [ ] **Step 3: 从 capability-tools.ts 删除旧导出**

删除以下成员（保留 `CapabilityName`、`NodeFn`、`DEFAULT_NODES`、`summarize`、`isDestructiveTool`、`CapabilityToolContext`、`buildCapabilityTools`）：
- `interface CapabilityContext`
- `interface CapabilityResult`
- `interface CapabilityTool`
- `const EMPTY_SCHEMA`
- `function createCapabilityTools(...)`
- `const CAPABILITY_TOOLS`

把 `import type { RunnableConfig }` 与 `Page` / `BaseChatModel` / `AgentLogger` / `tool` / `z` 的导入保留（新实现仍用）。

- [ ] **Step 4: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无输出（0 错误）。

- [ ] **Step 5: 跑回归（chat 面）**

Run: `npx playwright test agent/chat --workers=1 --reporter=list`
Expected: 全绿（capability-tools / tool-guard / ops-tools / graph / runner / interrupt / repl / main 各 spec）。

- [ ] **Step 6: 提交**

```bash
git add -A agent/chat
git commit -m "refactor: 删除手写 AgentSession 与 tool-schema，能力工具仅保留 StructuredTool 形态"
```

---

### Task 13: 流程节点迁移到 BaseChatModel

**Files:**
- Modify: `agent/index.ts`
- Modify: `agent/nodes/sitemap-explorer.node.ts`、`agent/nodes/page-miner.node.ts`、`agent/nodes/test-planner.node.ts`、`agent/nodes/route-coder.node.ts`、`agent/nodes/debugger.node.ts`
- Modify: `agent/utils/test-data-generator.ts`
- Modify: `agent/graph.spec.ts`、各 `agent/nodes/*.node.spec.ts`

**Interfaces:**
- Consumes: `resolveNodeModel`（Task 3）、`MockChatModel`（Task 2）、`HumanMessage`、`BaseChatModel`。
- Produces:
  - 各节点签名不变（`(state, config?) => Promise<Partial<AgentState>>`），但读 `config.configurable.llm` 为 `BaseChatModel`
  - `RunAgentOptions.llm?: BaseChatModel`；`agent/index.ts` 不再导出 `createDefaultLLM`

- [ ] **Step 1: 写失败测试（Review Focus #5：自建模型要给足 maxTokens）**

Create `agent/nodes/resolve-node-model.spec.ts`:

```ts
import { test, expect } from '../../fixtures';
import { MockChatModel } from '../llm/mock-chat-model';
import { resolveNodeModel } from '../llm/chat-model';

test('注入 llm 时用注入（测试注入 MockChatModel）', () => {
    const injected = new MockChatModel('');
    expect(resolveNodeModel({ configurable: { llm: injected } } as never, 8192)).toBe(injected);
});

test('未注入时按调用点 maxTokens 自建（page-miner/route-coder 需 8192，非默认 2048）', () => {
    process.env.ANTHROPIC_AUTH_TOKEN_KIMI ??= 'test-token';
    const built = resolveNodeModel(undefined, 8192) as unknown as { maxTokens: number };
    expect(built.maxTokens).toBe(8192);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx playwright test agent/nodes/resolve-node-model.spec.ts --workers=1 --reporter=list`
Expected: FAIL —— `resolveNodeModel` 已在 Task 3 存在，本步可能直接 PASS；若 PASS，说明 Task 3 已就绪，继续。

- [ ] **Step 3: 改 agent/index.ts**

Replace `agent/index.ts` 第 1-44 行区间中的模型部分：

```ts
/**
 * Agent 公共入口：runAgent。
 * 负责加载 login.env、注册 ops 工具、组装图并启动。
 * LLM 由调用方注入（测试注入 MockChatModel）；未注入时由各节点按需自建（见 resolveNodeModel）。
 */
import type { Page } from '@playwright/test';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { buildAgentGraph } from './graph';
import { buildPageCatalog } from './tools/page-catalog';
import { listTools, clearTools } from './tools/registry';
import { registerOpsTools } from './tools/ops.tools';
import { loadLoginEnv } from './utils/env';
import { AgentLogger } from './utils/logger';
import type { AgentState, LoginEnv, PageCatalogEntry } from './state';
import type { AgentRunner } from './utils/agent-test-runner';

export interface RunAgentOptions {
    goal: string;
    envPath?: string;
    env?: LoginEnv;
    page: Page;
    /** 注入的对话模型；缺省时各节点按自身 maxTokens 需求自建 */
    llm?: BaseChatModel;
    maxIterations?: number;
    /** 跳数上限，默认 25 */
    maxHops?: number;
    runner?: AgentRunner;
    availablePages?: PageCatalogEntry[];
    outputRoot?: string;
}
```

- [ ] **Step 4: 改 runAgent 主体**

把：
```ts
    const llm = options.llm ?? createDefaultLLM(options.llmProvider);
```
改为：
```ts
    const llm = options.llm;
```
把：
```ts
    logger.log(`LLM Provider：${llm instanceof KimiProvider ? 'Kimi' : 'Claude'}`);
```
改为：
```ts
    logger.log(`LLM Provider：${process.env.AGENT_LLM_PROVIDER ?? 'kimi'}（未注入模型时由节点自建）`);
```
把末尾 `graph.invoke(...)` 的 configurable 中 `llm` 保持传 `llm`（可能为 `undefined`，节点会自建）。

删除 `createDefaultLLM` 函数与其对 `ClaudeProvider` / `KimiProvider` / `LLMProvider` 的导入；删除 `import * as path from 'path'`（若不再使用）与 `loadDotEnv` 导入（若不再使用）。

- [ ] **Step 5: 改 5 个流程节点 + test-data-generator**

每个节点内把 `const llm = config?.configurable?.llm as LLMProvider | undefined;` 改为：

```ts
const model = resolveNodeModel(config, <MAXTOKENS>);
```

并把 `const raw = await llm.chat([{ role: 'user', content: prompt }], { maxTokens: <MAXTOKENS> });` 改为：

```ts
const message = await model.invoke([new HumanMessage(prompt)]);
const raw = String(message.text);
```

其中 `<MAXTOKENS>` 按调用点取值：

| 文件 | 行（原） | maxTokens |
|---|---|---|
| `agent/nodes/debugger.node.ts` | 48 | 4096 |
| `agent/nodes/page-miner.node.ts` | 126 | 8192 |
| `agent/nodes/route-coder.node.ts` | 107 | 8192 |
| `agent/nodes/sitemap-explorer.node.ts` | 65 | 4096 |
| `agent/nodes/test-planner.node.ts` | 34 | 4096 |
| `agent/utils/test-data-generator.ts` | 16 | 128 |

导入改动（每个文件）：
- 删除 `import type { LLMProvider } from '../llm/provider';`
- 新增 `import { HumanMessage } from '@langchain/core/messages';` 与 `import { resolveNodeModel } from '../llm/chat-model';`

`agent/nodes/sitemap-explorer.node.ts` 的 `extractSitemapLinksWithLLM(page, llm)` 形参类型由 `LLMProvider` 改为 `BaseChatModel`，函数体同样改为 `model.invoke([new HumanMessage(prompt)])`。

`agent/utils/test-data-generator.ts` 改签名为：
```ts
export async function generateInputValue(model: BaseChatModel, context: InputContext): Promise<string> {
    const prompt = buildInputValuePrompt(context);
    const message = await model.invoke([new HumanMessage(prompt)]);
    const raw = String(message.text);
    return raw.trim().replace(/^["']|["']$/g, '').replace(/\n/g, '');
}
```
并删除 `import type { LLMProvider } from '../llm/provider';`，新增 `BaseChatModel` / `HumanMessage` 导入。

`agent/nodes/scout-runner.node.ts` 只导入类型：把 `import type { LLMProvider } from '../llm/provider';` 改为 `import type { BaseChatModel } from '@langchain/core/language_models/chat_models';` 并同步使用处。

- [ ] **Step 6: 迁移 node specs 与 graph.spec.ts**

Run: `grep -rln "MockLLMProvider" agent --include='*.ts'`
对命中文件逐个：把 `import { MockLLMProvider } from '../llm/mock.provider';`（或相对路径）改为 `import { MockChatModel } from '../llm/mock-chat-model';`，把 `new MockLLMProvider(x)` 改为 `new MockChatModel(x)`。

`agent/graph.spec.ts` 的 `makeLlm(codeJson, pageCodeJson)` 内 `new MockLLMProvider((messages) => …)` 改为 `new MockChatModel((messages) => …)`（函数式响应返回字符串，MockChatModel 原生支持）。

- [ ] **Step 7: 运行节点与图测试**

Run: `npx playwright test agent/nodes agent/graph.spec.ts agent/nodes/resolve-node-model.spec.ts --workers=1 --reporter=list`
Expected: 全绿。

- [ ] **Step 8: 类型检查**

Run: `npx tsc --noEmit`
Expected: 0 错误。

- [ ] **Step 9: 提交**

```bash
git add agent/index.ts agent/nodes agent/utils/test-data-generator.ts agent/graph.spec.ts
git commit -m "refactor: 流程节点迁移到 BaseChatModel（resolveNodeModel 按需 maxTokens）"
```

---

### Task 14: recorder specs 迁移到 createChatModel

**Files:**
- Modify: `agent/recorder/explore-page.spec.ts`、`agent/recorder/generate-entity-from-raw.spec.ts`、`agent/recorder/generate-route-and-config.spec.ts`、`agent/recorder/generate-spec-from-entity.spec.ts`、`agent/recorder/generate-target-from-dom.spec.ts`、`agent/recorder/scan-ops.spec.ts`

**Interfaces:**
- Consumes: `createChatModel`（Task 3）、`generateInputValue(model, ctx)`（Task 13）、`HumanMessage`。
- Produces: 无（测试侧迁移）

- [ ] **Step 1: 逐个替换 Provider 构造与调用**

对每个 spec：
- 删除 `import { KimiProvider } from '../llm/kimi.provider';`（及 `ClaudeProvider`）与 `import type { LLMProvider }`
- 新增 `import { createChatModel } from '../llm/chat-model';` 与 `import { HumanMessage } from '@langchain/core/messages';`
- `new KimiProvider()` → `createChatModel(undefined, <MAXTOKENS>)`
- `llm.chat([{ role: 'user', content: prompt }], { maxTokens: <MAXTOKENS> })` → `String((await llm.invoke([new HumanMessage(prompt)])).text)`

`<MAXTOKENS>` 按原调用点取值：

| 文件 | 原 maxTokens |
|---|---|
| `explore-page.spec.ts` | 8192 |
| `generate-entity-from-raw.spec.ts` | 8192 |
| `generate-route-and-config.spec.ts` | 100000 |
| `generate-spec-from-entity.spec.ts` | 8192 |
| `generate-target-from-dom.spec.ts` | 4096 |
| `scan-ops.spec.ts` | `getScanMaxTokens()`（默认 100000） |

`scan-ops.spec.ts` 的 `createLLM(): KimiProvider | ClaudeProvider` 改为：
```ts
function createLLM() {
    return createChatModel(process.env.AGENT_LLM_PROVIDER as 'claude' | 'kimi' | undefined, getScanMaxTokens());
}
```
`recognizeByLLM` 内的 `llm.chat(..., { maxTokens: getScanMaxTokens() })` 改为 `String((await llm.invoke([new HumanMessage(prompt)])).text)`。

- [ ] **Step 2: 确认无残留**

Run: `grep -rn "KimiProvider\|ClaudeProvider\|MockLLMProvider\|LLMProvider\|\.chat(" agent --include='*.ts'`
Expected: 仅剩 `agent/llm/provider.ts` / `claude.provider.ts` / `kimi.provider.ts` / `message-mapper.ts` / `mock.provider.ts` 自身（Task 15 删）。

- [ ] **Step 3: 类型检查（recorder specs 需真实凭据，本任务只做编译验证）**

Run: `npx tsc --noEmit`
Expected: 无输出（0 错误）。

> 这些 spec 会打真实网络/真实扫描，**不在本任务运行**；其正确性由 Task 15 的定点回归（只跑非 recorder 面）与后续人工按需运行保证。

- [ ] **Step 4: 提交**

```bash
git add agent/recorder
git commit -m "refactor: recorder specs 迁移到 createChatModel"
```

---

### Task 15: 删除自研 Provider 与 SDK，回归

**Files:**
- Delete: `agent/llm/provider.ts`、`agent/llm/claude.provider.ts`、`agent/llm/kimi.provider.ts`、`agent/llm/message-mapper.ts`、`agent/llm/mock.provider.ts`、`agent/llm/provider.spec.ts`、`agent/llm/kimi.provider.spec.ts`
- Modify: `package.json`（移除 `@anthropic-ai/sdk`）

**Interfaces:**
- Consumes: 无
- Produces: 无（净删除 + 全量回归）

- [ ] **Step 1: 确认无残留引用**

Run: `grep -rn "llm/provider\|claude.provider\|kimi.provider\|message-mapper\|mock.provider\|AnthropicProvider\|LLMProvider\|createDefaultLLM" agent --include='*.ts'`
Expected: 仅剩将要删除的 7 个文件自身。若有其它命中，先修复再继续。

- [ ] **Step 2: 删除文件**

```bash
git rm agent/llm/provider.ts agent/llm/claude.provider.ts agent/llm/kimi.provider.ts \
       agent/llm/message-mapper.ts agent/llm/mock.provider.ts \
       agent/llm/provider.spec.ts agent/llm/kimi.provider.spec.ts
```

- [ ] **Step 3: 从 package.json 移除 @anthropic-ai/sdk**

删除 `devDependencies` 中的 `"@anthropic-ai/sdk": "^0.32.1"` 行，然后：

Run: `npm install`
Expected: 安装成功；`node -e "console.log(require('@anthropic-ai/sdk/package.json').version)"` 仍能打印（`@langchain/anthropic` 间接依赖）。

- [ ] **Step 4: 全量类型检查**

Run: `npx tsc --noEmit`
Expected: 无输出（0 错误）。

- [ ] **Step 5: 定点回归（不含 recorder）**

Run: `npx playwright test agent/llm agent/chat agent/nodes agent/graph.spec.ts --workers=1 --reporter=list`
Expected: 全绿（framework-surface / mock-chat-model / chat-model / capability-tools / tool-guard / ops-tools / graph / runner / interrupt / repl / main / 各 node spec / resolve-node-model / graph.spec）。

- [ ] **Step 6: 提交**

```bash
git add -A agent package.json package-lock.json
git commit -m "chore: 删除自研 LLMProvider 与 @anthropic-ai/sdk，完成模型栈迁移"
```

- [ ] **Step 7: 对照验收标准自检**

逐条核对 spec §9，任一不满足则回到对应任务修复：
1. 对话 Agent 由 `createReactAgent` 驱动，`agent/chat/session.ts` 不存在。
2. 破坏性确认由 `interrupt()`/`Command({ resume })` 完成，拒绝路径无副作用（Task 9 覆盖）。
3. 自研 `LLMProvider`/`ClaudeProvider`/`KimiProvider`/`message-mapper`/`tool-schema` 已删且无残留引用。
4. `agent chat` 行为不变：`--auto-approve`/`--max-hops`/`AGENT_CHAT_*` 生效，`/help` `/status` `/tools` `/reset` `/exit` 可用。
5. `npx tsc --noEmit` 通过。
6. §8 用例在指定 spec 上通过。
7. `@langchain/langgraph`/`@langchain/langgraph-checkpoint` 大版本未变；`@langchain/core` 由 `0.2.36` 升至 `^0.3.80`。

---

## 计划自检（Self-Review）

- **Spec 覆盖**：§3.1 删除 → Task 12/15；§3.2 新增 → Task 2/3/7/8；§3.3 改造 → Task 13（节点/index）、Task 4（能力工具）、Task 10（repl）、Task 11（main）、Task 13/14（测试迁移）、`agent/cli.ts` 不变（Task 11 保持 spawn 契约）；§4 依赖 → Task 1/15；§5.1 模型层 → Task 3；§5.2 状态归属 → Task 8；§5.3 图 → Task 7；§5.4 HITL → Task 5/6/9；§5.5 runner → Task 8；§6 机制 → Task 5/6/8；§7 错误处理 → Task 8（工具抛错/递归超限）、Task 3（缺凭据）；§8 测试 → Task 2–9/11/13/14；§9 验收 → Task 15 Step 7；§10 回滚 → 分支 `feature/langgraph-agent` 已就位。
- **占位扫描**：无 TBD/TODO；每个代码步骤均给完整代码或精确替换文本。
- **类型一致性**：`buildChatGraph(options)`、`buildCapabilityTools(ctx, overrides)`、`buildOpsTools(ctx)`、`confirmDestructive(name,args,opts)`、`resolveNodeModel(config,maxTokens)`、`createChatModel(provider,maxTokens)`、`ChatRunner.turn/reset/listTools` 在各任务间名称与签名一致。
- **Review Focus**：5 条各自在 Task 8（跳数、reset）、Task 3（Kimi 默认端点）、Task 9（拒绝无副作用）、Task 13（自建 maxTokens）中落地了对应测试。
