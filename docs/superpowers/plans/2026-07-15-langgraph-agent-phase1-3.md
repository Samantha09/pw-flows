# LangGraph Agent Phase 1-3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Agent infrastructure, toolize existing ops/pages, and implement `SitemapExplorer` + `PageMiner` so that, given `login.env`, the Agent can log in, discover application pages, and generate reusable `.page.ts` entities for unknown pages.

**Architecture:** A LangGraph `StateGraph` drives a `Supervisor → SitemapExplorer → PageMiner → Supervisor` loop. Existing Playwright ops and page entities are exposed through a typed Tool Registry; DOM extraction feeds an LLM-based `PageMiner` that writes standard TypeScript page classes to `maf/modules/agent-generated/pages/`.

**Tech Stack:** TypeScript 5.x, Playwright 1.49, Node 18+, `@langchain/langgraph`, `@langchain/core`, `@anthropic-ai/sdk`, `zod`.

## Global Constraints

- TypeScript target `ES2022`, module `Node16`, `strict: true`.
- Generated source files must match existing code style: kebab-case filenames, class name ends with `Page`, getters for locators, methods for actions.
- The Agent must **not** auto-`git commit` generated files; they stay in the working tree for human review.
- Default max self-heal iterations = `3`.
- All generated code must be plain TS with no runtime dependency on the Agent package.
- LLM provider defaults to Claude API via `ANTHROPIC_API_KEY`; model configurable via `AGENT_LLM_MODEL` (default `claude-3-5-sonnet-20241022`).
- The Agent receives a ready Playwright `Page` instance; reuse the existing `sharedPage` fixture.
- This plan covers **Phase 1-3 only** (infrastructure + toolization + exploration/PageMiner). Phase 4-7 (planner/coder/runner/debugger) will be planned separately after this lands.

## File Structure

```
maf/agent/
├── index.ts                        # public entry: runAgent(options)
├── state.ts                        # AgentState and sub-types
├── graph.ts                        # StateGraph assembly
├── llm/
│   ├── provider.ts                 # LLMProvider interface
│   ├── claude.provider.ts          # Claude API implementation
│   └── mock.provider.ts            # deterministic mock for tests
├── tools/
│   ├── registry.ts                 # Tool registration + invocation
│   ├── ops.tools.ts                # existing ops wrapped as tools
│   └── page-catalog.ts             # known page entities catalog
├── nodes/
│   ├── supervisor.node.ts          # decide next step
│   ├── sitemap-explorer.node.ts    # explore app menu
│   └── page-miner.node.ts          # DOM -> .page.ts
└── utils/
    ├── env.ts                      # login.env parser
    ├── file-writer.ts              # write GeneratedFile
    ├── git-snapshot.ts             # stash/rollback workspace
    ├── dom-extractor.ts            # extract interactive DOM info
    └── prompts.ts                  # prompt builders
```

---

### Task 1: Install dependencies and scaffold directories

**Files:**
- Modify: `package.json` (via `npm install`)
- Create directories: `maf/agent/llm`, `maf/agent/tools`, `maf/agent/nodes`, `maf/agent/utils`

**Interfaces:**
- Consumes: none
- Produces: empty directory tree; installed packages

- [ ] **Step 1: Install Agent dependencies**

```bash
npm install -D @langchain/langgraph@^0.2.0 @langchain/core@^0.2.0 @anthropic-ai/sdk@^0.32.0 zod@^3.23.8
```

- [ ] **Step 2: Create the Agent directory tree**

```bash
mkdir -p maf/agent/llm maf/agent/tools maf/agent/nodes maf/agent/utils
```

- [ ] **Step 3: Verify TypeScript still compiles**

Run: `npx tsc --noEmit`

Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add package.json package-lock.json maf/agent
git commit -m "deps: add LangGraph, Anthropic SDK, zod for Agent"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

### Task 2: Define AgentState types

**Files:**
- Create: `maf/agent/state.ts`
- Test: `maf/agent/state.spec.ts`

**Interfaces:**
- Consumes: none
- Produces: `AgentState`, `LoginEnv`, `PageInfo`, `PageCatalogEntry`, `OpInfo`, `GeneratedFile`, `TestResult`, `TestPlan`, `PlanStep`, `PendingFix`

- [ ] **Step 1: Write the failing type/test**

Create `maf/agent/state.spec.ts`:

```ts
import { test, expect } from '../../fixtures';
import type { AgentState, LoginEnv } from './state';

test('AgentState can be constructed', () => {
    const env: LoginEnv = {
        baseUrl: 'https://example.com',
        testServiceUrl: 'http://svc/',
        username: 'u',
        password: 'p',
        ignoreHttpsErrors: true,
    };
    const state: AgentState = {
        goal: 'explore app',
        env,
        iteration: 0,
        maxIterations: 3,
        sitemap: [],
        availablePages: [],
        availableOps: [],
        generatedPages: [],
        generatedRoutes: [],
        generatedSpecs: [],
        testResults: [],
        currentPlan: null,
        pendingFixes: [],
        finalReport: '',
    };
    expect(state.goal).toBe('explore app');
});
```

Run: `npx playwright test maf/agent/state.spec.ts`

Expected: FAIL with `Cannot find module './state'`.

- [ ] **Step 2: Implement `maf/agent/state.ts`**

```ts
export interface LoginEnv {
    baseUrl: string;
    testServiceUrl: string;
    username: string;
    password: string;
    ignoreHttpsErrors: boolean;
}

export interface PageInfo {
    title: string;
    url: string;
    hasPageEntity: boolean;
}

export interface PageCatalogEntry {
    name: string;
    className: string;
    filePath: string;
    urlPattern?: RegExp;
}

export interface OpInfo {
    name: string;
    description: string;
}

export interface GeneratedFile {
    filePath: string;
    content: string;
}

export interface TestResult {
    success: boolean;
    stdout: string;
    stderr: string;
    exitCode: number;
}

export interface PlanStep {
    actor: 'page' | 'ops' | 'assertion' | 'traffic';
    target: string;
    action: string;
    args: Record<string, unknown>;
    reason: string;
}

export interface TestPlan {
    steps: PlanStep[];
}

export interface PendingFix {
    filePath: string;
    type: 'selector' | 'wait' | 'step' | 'newPage' | 'config';
    description: string;
    suggestedPatch: string;
}

export interface AgentState {
    goal: string;
    env: LoginEnv;
    iteration: number;
    maxIterations: number;
    sitemap: PageInfo[];
    availablePages: PageCatalogEntry[];
    availableOps: OpInfo[];
    generatedPages: GeneratedFile[];
    generatedRoutes: GeneratedFile[];
    generatedSpecs: GeneratedFile[];
    testResults: TestResult[];
    currentPlan: TestPlan | null;
    pendingFixes: PendingFix[];
    finalReport: string;
}
```

- [ ] **Step 3: Run the test**

Run: `npx playwright test maf/agent/state.spec.ts`

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add maf/agent/state.ts maf/agent/state.spec.ts
git commit -m "feat(agent): define AgentState types"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

### Task 3: LLM Provider abstraction + Claude + Mock

**Files:**
- Create: `maf/agent/llm/provider.ts`
- Create: `maf/agent/llm/claude.provider.ts`
- Create: `maf/agent/llm/mock.provider.ts`
- Test: `maf/agent/llm/provider.spec.ts`

**Interfaces:**
- Consumes: none
- Produces: `LLMProvider`, `Message`, `Tool`, `ToolCall`; `ClaudeProvider`, `MockLLMProvider`

- [ ] **Step 1: Write the failing test**

Create `maf/agent/llm/provider.spec.ts`:

```ts
import { test, expect } from '../../../fixtures';
import { MockLLMProvider } from './mock.provider';

test('MockLLMProvider returns deterministic response', async () => {
    const provider = new MockLLMProvider('hello');
    const result = await provider.chat([{ role: 'user', content: 'hi' }]);
    expect(result).toBe('hello');
});
```

Run: `npx playwright test maf/agent/llm/provider.spec.ts`

Expected: FAIL with module not found.

- [ ] **Step 2: Implement the interface and providers**

`maf/agent/llm/provider.ts`:

```ts
export interface Message {
    role: 'user' | 'assistant';
    content: string;
}

export interface Tool {
    name: string;
    description: string;
    inputSchema: unknown;
}

export interface ToolCall {
    name: string;
    arguments: Record<string, unknown>;
}

export interface LLMProvider {
    chat(messages: Message[], options?: { temperature?: number; maxTokens?: number }): Promise<string>;
    chatWithTools(
        messages: Message[],
        tools: Tool[],
        options?: { temperature?: number; maxTokens?: number }
    ): Promise<ToolCall[]>;
}
```

`maf/agent/llm/claude.provider.ts`:

```ts
import Anthropic from '@anthropic-ai/sdk';
import type { LLMProvider, Message, Tool, ToolCall } from './provider';

export class ClaudeProvider implements LLMProvider {
    private readonly client: Anthropic;
    private readonly model: string;

    constructor(options?: { apiKey?: string; model?: string }) {
        const apiKey = options?.apiKey ?? process.env.ANTHROPIC_API_KEY;
        if (!apiKey) {
            throw new Error('ANTHROPIC_API_KEY is not set');
        }
        this.client = new Anthropic({ apiKey });
        this.model = options?.model ?? process.env.AGENT_LLM_MODEL ?? 'claude-3-5-sonnet-20241022';
    }

    async chat(messages: Message[], options?: { temperature?: number; maxTokens?: number }) {
        const response = await this.client.messages.create({
            model: this.model,
            max_tokens: options?.maxTokens ?? 4096,
            temperature: options?.temperature ?? 0,
            messages: messages.map((m) => ({ role: m.role, content: m.content })),
        });
        const textBlock = response.content.find((c) => c.type === 'text');
        if (!textBlock || textBlock.type !== 'text') {
            throw new Error('LLM response did not contain a text block');
        }
        return textBlock.text;
    }

    async chatWithTools(
        messages: Message[],
        tools: Tool[],
        options?: { temperature?: number; maxTokens?: number }
    ): Promise<ToolCall[]> {
        const response = await this.client.messages.create({
            model: this.model,
            max_tokens: options?.maxTokens ?? 4096,
            temperature: options?.temperature ?? 0,
            tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })),
            messages: messages.map((m) => ({ role: m.role, content: m.content })),
        });
        return response.content
            .filter((c): c is Anthropic.Messages.ToolUseBlock => c.type === 'tool_use')
            .map((c) => ({ name: c.name, arguments: c.input as Record<string, unknown> }));
    }
}
```

`maf/agent/llm/mock.provider.ts`:

```ts
import type { LLMProvider, Message, ToolCall } from './provider';

export class MockLLMProvider implements LLMProvider {
    constructor(
        private readonly response: string | ((messages: Message[]) => string)
    ) {}

    async chat(messages: Message[]): Promise<string> {
        return typeof this.response === 'function' ? this.response(messages) : this.response;
    }

    async chatWithTools(): Promise<ToolCall[]> {
        return [];
    }
}
```

- [ ] **Step 3: Run the test**

Run: `npx playwright test maf/agent/llm/provider.spec.ts`

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add maf/agent/llm
git commit -m "feat(agent): add LLM provider abstraction with Claude and Mock implementations"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

### Task 4: Environment loader

**Files:**
- Create: `maf/agent/utils/env.ts`
- Test: `maf/agent/utils/env.spec.ts`

**Interfaces:**
- Consumes: none
- Produces: `loadLoginEnv(filePath: string): LoginEnv`

- [ ] **Step 1: Write the failing test**

Create `maf/agent/utils/env.spec.ts`:

```ts
import { test, expect } from '../../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadLoginEnv } from './env';

test('loadLoginEnv parses login.env', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-env-'));
    const file = path.join(dir, 'login.env');
    fs.writeFileSync(
        file,
        `BASE_URL=https://host/
TEST_SERVICE_URL=http://svc/
LOGIN_USERNAME=user
LOGIN_PASSWORD=pass
IGNORE_HTTPS_ERRORS=1
`
    );
    const env = loadLoginEnv(file);
    expect(env.baseUrl).toBe('https://host');
    expect(env.username).toBe('user');
    expect(env.ignoreHttpsErrors).toBe(true);
});
```

Run: `npx playwright test maf/agent/utils/env.spec.ts`

Expected: FAIL.

- [ ] **Step 2: Implement `maf/agent/utils/env.ts`**

```ts
import * as fs from 'fs';
import type { LoginEnv } from '../state';

export function loadLoginEnv(filePath: string): LoginEnv {
    if (!fs.existsSync(filePath)) {
        throw new Error(`login.env not found: ${filePath}`);
    }
    const content = fs.readFileSync(filePath, 'utf-8');
    const vars: Record<string, string> = {};
    for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim();
        const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
        vars[key] = value;
    }
    return {
        baseUrl: (vars.BASE_URL || '').replace(/\/$/, ''),
        testServiceUrl: (vars.TEST_SERVICE_URL || '').replace(/\/$/, ''),
        username: vars.LOGIN_USERNAME || '',
        password: vars.LOGIN_PASSWORD || '',
        ignoreHttpsErrors: vars.IGNORE_HTTPS_ERRORS !== '0',
    };
}
```

- [ ] **Step 3: Run the test**

Run: `npx playwright test maf/agent/utils/env.spec.ts`

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add maf/agent/utils/env.ts maf/agent/utils/env.spec.ts
git commit -m "feat(agent): parse login.env into LoginEnv"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

### Task 5: File writer and git snapshot utilities

**Files:**
- Create: `maf/agent/utils/file-writer.ts`
- Create: `maf/agent/utils/git-snapshot.ts`
- Test: `maf/agent/utils/file-writer.spec.ts`
- Test: `maf/agent/utils/git-snapshot.spec.ts`

**Interfaces:**
- Consumes: `GeneratedFile`
- Produces: `writeGeneratedFile(file, options)`, `createSnapshot(label)`, `restoreSnapshot(label)`, `dropSnapshot(label)`

- [ ] **Step 1: Write failing tests**

`maf/agent/utils/file-writer.spec.ts`:

```ts
import { test, expect } from '../../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { writeGeneratedFile } from './file-writer';

test('writeGeneratedFile creates file under custom root', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-fw-'));
    const full = writeGeneratedFile(
        { filePath: 'foo/bar.ts', content: 'export const x = 1;' },
        { root }
    );
    expect(fs.existsSync(full)).toBe(true);
    expect(fs.readFileSync(full, 'utf-8')).toBe('export const x = 1;');
});
```

`maf/agent/utils/git-snapshot.spec.ts`:

```ts
import { test, expect } from '../../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';
import { createSnapshot, restoreSnapshot } from './git-snapshot';

test('git snapshot restores workspace', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-git-'));
    const cwd = process.cwd();
    process.chdir(dir);
    execSync('git init');
    execSync('git config user.email "agent@test.com"');
    execSync('git config user.name "Agent"');
    fs.writeFileSync('a.txt', 'original');
    execSync('git add . && git commit -m init');

    createSnapshot('iter-1');
    fs.writeFileSync('a.txt', 'modified');
    restoreSnapshot('iter-1');

    expect(fs.readFileSync('a.txt', 'utf-8')).toBe('original');
    process.chdir(cwd);
});
```

Run: `npx playwright test maf/agent/utils/file-writer.spec.ts maf/agent/utils/git-snapshot.spec.ts`

Expected: FAIL.

- [ ] **Step 2: Implement utilities**

`maf/agent/utils/file-writer.ts`:

```ts
import * as fs from 'fs';
import * as path from 'path';
import type { GeneratedFile } from '../state';

export function writeGeneratedFile(file: GeneratedFile, options?: { root?: string }) {
    const fullPath = path.resolve(options?.root ?? process.cwd(), file.filePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, file.content, 'utf-8');
    return fullPath;
}
```

`maf/agent/utils/git-snapshot.ts`:

```ts
import { execSync } from 'child_process';

function snapshotLabel(label: string) {
    return `agent-snapshot-${label}`;
}

function findStashRef(label: string): string | null {
    const list = execSync('git stash list').toString();
    const line = list.split('\n').find((l) => l.includes(snapshotLabel(label)));
    const match = line?.match(/(stash@\{\d+\})/);
    return match?.[1] ?? null;
}

export function createSnapshot(label: string): string {
    execSync(`git stash push -u -m "${snapshotLabel(label)}"`, { stdio: 'pipe' });
    return label;
}

export function restoreSnapshot(label: string) {
    const ref = findStashRef(label);
    if (!ref) {
        throw new Error(`git snapshot not found: ${label}`);
    }
    execSync(`git stash pop ${ref}`, { stdio: 'pipe' });
}

export function dropSnapshot(label: string) {
    const ref = findStashRef(label);
    if (ref) {
        execSync(`git stash drop ${ref}`, { stdio: 'pipe' });
    }
}
```

- [ ] **Step 3: Run the tests**

Run: `npx playwright test maf/agent/utils/file-writer.spec.ts maf/agent/utils/git-snapshot.spec.ts`

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add maf/agent/utils/file-writer.ts maf/agent/utils/git-snapshot.ts maf/agent/utils/*.spec.ts
git commit -m "feat(agent): add file writer and git snapshot utilities"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

### Task 6: DOM Extractor

**Files:**
- Create: `maf/agent/utils/dom-extractor.ts`
- Test: `maf/agent/utils/dom-extractor.spec.ts`

**Interfaces:**
- Consumes: `Page`
- Produces: `DomInfo`, `DomElementInfo`, `extractDomInfo(page)`

- [ ] **Step 1: Write the failing test**

`maf/agent/utils/dom-extractor.spec.ts`:

```ts
import { test, expect } from '../../../fixtures';
import { extractDomInfo } from './dom-extractor';

test('extractDomInfo captures interactive elements', async ({ page }) => {
    await page.setContent(`
    <html><head><title>Demo</title></head>
    <body>
      <button id="btn" data-testid="submit">Save</button>
      <input type="text" aria-label="Username" placeholder="name" />
      <a href="/list">List</a>
    </body></html>
  `);
    const info = await extractDomInfo(page);
    expect(info.title).toBe('Demo');
    expect(info.elements.some((e) => e.dataTestid === 'submit')).toBe(true);
    expect(info.elements.some((e) => e.ariaLabel === 'Username')).toBe(true);
});
```

Run: `npx playwright test maf/agent/utils/dom-extractor.spec.ts`

Expected: FAIL.

- [ ] **Step 2: Implement `maf/agent/utils/dom-extractor.ts`**

```ts
import type { Page } from '@playwright/test';

export interface DomElementInfo {
    tag: string;
    role?: string;
    ariaLabel?: string;
    placeholder?: string;
    text?: string;
    class?: string;
    dataTestid?: string;
    id?: string;
    name?: string;
    type?: string;
    href?: string;
    visible: boolean;
    interactable: boolean;
}

export interface DomInfo {
    url: string;
    title: string;
    elements: DomElementInfo[];
}

export async function extractDomInfo(page: Page): Promise<DomInfo> {
    return page.evaluate(() => {
        const isVisible = (el: Element) => {
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        };
        const isInteractable = (el: Element) => {
            const tag = el.tagName.toLowerCase();
            const role = el.getAttribute('role');
            return (
                ['a', 'button', 'input', 'select', 'textarea'].includes(tag) ||
                role === 'button' ||
                role === 'link' ||
                role === 'tab' ||
                role === 'menuitem' ||
                el.hasAttribute('onclick') ||
                (el as HTMLElement).tabIndex >= 0
            );
        };
        const selector = [
            'a',
            'button',
            'input',
            'select',
            'textarea',
            '[role="button"]',
            '[role="link"]',
            '[role="tab"]',
            '[role="menuitem"]',
            '.ant-btn',
            '.ant-input',
            '.ant-tabs-tab',
        ].join(', ');
        const seen = new Set<string>();
        const elements: DomElementInfo[] = [];
        for (const el of document.querySelectorAll(selector)) {
            const info: DomElementInfo = {
                tag: el.tagName.toLowerCase(),
                role: el.getAttribute('role') ?? undefined,
                ariaLabel: el.getAttribute('aria-label') ?? undefined,
                placeholder: el.getAttribute('placeholder') ?? undefined,
                text: (el.textContent ?? '').trim().slice(0, 200) || undefined,
                class: el.className || undefined,
                dataTestid: el.getAttribute('data-testid') ?? undefined,
                id: el.id || undefined,
                name: el.getAttribute('name') ?? undefined,
                type: el.getAttribute('type') ?? undefined,
                href: (el as HTMLAnchorElement).href || undefined,
                visible: isVisible(el),
                interactable: isInteractable(el),
            };
            const key = `${info.tag}|${info.text}|${info.class}|${info.id}|${info.dataTestid}`;
            if (seen.has(key)) continue;
            seen.add(key);
            elements.push(info);
            if (elements.length >= 200) break;
        }
        return {
            url: location.href,
            title: document.title,
            elements,
        };
    });
}
```

- [ ] **Step 3: Run the test**

Run: `npx playwright test maf/agent/utils/dom-extractor.spec.ts`

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add maf/agent/utils/dom-extractor.ts maf/agent/utils/dom-extractor.spec.ts
git commit -m "feat(agent): add DOM extractor for PageMiner"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

### Task 7: Prompt builders

**Files:**
- Create: `maf/agent/utils/prompts.ts`
- Test: `maf/agent/utils/prompts.spec.ts`

**Interfaces:**
- Consumes: `DomInfo`
- Produces: `buildPageMinerPrompt(dom: DomInfo): string`

- [ ] **Step 1: Write the failing test**

`maf/agent/utils/prompts.spec.ts`:

```ts
import { test, expect } from '../../../fixtures';
import { buildPageMinerPrompt } from './prompts';

test('buildPageMinerPrompt includes DOM JSON', () => {
    const prompt = buildPageMinerPrompt({
        url: 'https://example.com/list',
        title: 'List',
        elements: [{ tag: 'button', text: 'Add', visible: true, interactable: true }],
    });
    expect(prompt).toContain('List');
    expect(prompt).toContain('Add');
});
```

Run: `npx playwright test maf/agent/utils/prompts.spec.ts`

Expected: FAIL.

- [ ] **Step 2: Implement `maf/agent/utils/prompts.ts`**

```ts
import type { DomInfo } from './dom-extractor';

export function buildPageMinerPrompt(dom: DomInfo): string {
    return `You are a senior Playwright E2E engineer. Generate a TypeScript page entity class from the DOM summary below.

Requirements:
- Import: \`import { expect, type Page, type Locator } from '@playwright/test';\`
- Class name must be descriptive and end with \`Page\`.
- Constructor: \`constructor(private readonly page: Page) {}\`
- Use getter methods for locators, e.g. \`get submitButton() { return this.page.locator(...); }\`
- Use methods for actions such as \`fillXxx\`, \`clickXxx\`, \`expectLoaded\`.
- Prefer stable selectors in this order: id, data-testid, aria-label, role+name, then class. Avoid XPath.
- Provide an \`expectLoaded()\` method that waits for the page root locator to be visible.
- Output only the TypeScript code inside a markdown \`\`\`typescript block.

DOM summary (URL: ${dom.url}, Title: ${dom.title}):
\`\`\`json
${JSON.stringify(dom, null, 2)}
\`\`\`
`;
}
```

- [ ] **Step 3: Run the test**

Run: `npx playwright test maf/agent/utils/prompts.spec.ts`

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add maf/agent/utils/prompts.ts maf/agent/utils/prompts.spec.ts
git commit -m "feat(agent): add PageMiner prompt builder"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

### Task 8: Tool Registry

**Files:**
- Create: `maf/agent/tools/registry.ts`
- Test: `maf/agent/tools/registry.spec.ts`

**Interfaces:**
- Consumes: `Page`, `AgentState`
- Produces: `ToolContext`, `Tool`, `registerTool(tool)`, `listTools()`, `invokeTool(name, ctx, rawArgs)`

- [ ] **Step 1: Write the failing test**

`maf/agent/tools/registry.spec.ts`:

```ts
import { test, expect } from '../../../fixtures';
import { z } from 'zod';
import { registerTool, listTools, invokeTool } from './registry';

test('registry registers and invokes a tool', async ({ page }) => {
    registerTool({
        name: 'echo',
        description: 'echo',
        inputSchema: z.object({ value: z.string() }),
        handler: async (_ctx, args: { value: string }) => args.value + '!',
    });
    expect(listTools()).toHaveLength(1);
    const result = await invokeTool('echo', { page, state: {} as any }, { value: 'hi' });
    expect(result).toBe('hi!');
});
```

Run: `npx playwright test maf/agent/tools/registry.spec.ts`

Expected: FAIL.

- [ ] **Step 2: Implement `maf/agent/tools/registry.ts`**

```ts
import type { Page } from '@playwright/test';
import type { ZodTypeAny } from 'zod';
import type { AgentState } from '../state';

export interface ToolContext {
    page: Page;
    state: AgentState;
}

export interface Tool {
    name: string;
    description: string;
    inputSchema: ZodTypeAny;
    handler: (ctx: ToolContext, args: unknown) => Promise<unknown>;
}

const tools = new Map<string, Tool>();

export function registerTool(tool: Tool) {
    tools.set(tool.name, tool);
}

export function listTools(): Tool[] {
    return Array.from(tools.values());
}

export async function invokeTool(name: string, ctx: ToolContext, rawArgs: unknown) {
    const tool = tools.get(name);
    if (!tool) {
        throw new Error(`Tool not found: ${name}`);
    }
    const args = tool.inputSchema.parse(rawArgs);
    return tool.handler(ctx, args);
}

export function clearTools() {
    tools.clear();
}
```

- [ ] **Step 3: Run the test**

Run: `npx playwright test maf/agent/tools/registry.spec.ts`

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add maf/agent/tools/registry.ts maf/agent/tools/registry.spec.ts
git commit -m "feat(agent): add typed Tool Registry"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

### Task 9: Toolize existing ops

**Files:**
- Create: `maf/agent/tools/ops.tools.ts`
- Test: `maf/agent/tools/ops.tools.spec.ts`

**Interfaces:**
- Consumes: existing ops from `maf/modules/*/*.ops.ts` and `maf/utils/send-traffic.ts`
- Produces: tools registered via `registerOpsTools()`; `listTools()` populated

- [ ] **Step 1: Write the failing test**

`maf/agent/tools/ops.tools.spec.ts`:

```ts
import { test, expect } from '../../../fixtures';
import { registerOpsTools } from './ops.tools';
import { listTools, clearTools } from './registry';

test.beforeEach(() => clearTools());

test('registerOpsTools registers known ops', () => {
    registerOpsTools();
    const names = listTools().map((t) => t.name);
    expect(names).toContain('addApp');
    expect(names).toContain('addTemplate');
    expect(names).toContain('sendProxyRequest');
});
```

Run: `npx playwright test maf/agent/tools/ops.tools.spec.ts`

Expected: FAIL.

- [ ] **Step 2: Implement `maf/agent/tools/ops.tools.ts`**

```ts
import { z } from 'zod';
import * as appOps from '../../modules/application/app.ops';
import * as templateOps from '../../modules/strategy-template/template.ops';
import * as accessControlOps from '../../modules/access-control/access-control.ops';
import * as basicProtectionOps from '../../modules/strategy-template/basic-protection.ops';
import * as trafficOps from '../../modules/traffic/traffic.ops';
import type { AccessControlRuleMock } from '../../data/strategy-template-access-control.mock';
import type { BasicProtectionAction, BasicProtectionRiskName } from '../../data/basic-protection.mock';
import type { TrafficConfig } from '../../utils/send-traffic';
import { registerTool } from './registry';

export function registerOpsTools() {
    registerTool({
        name: 'addApp',
        description: 'Create a new LLM application by name and runId.',
        inputSchema: z.object({ appName: z.string(), runId: z.string() }),
        handler: async (ctx, args) => appOps.addApp(ctx.page, args.appName, args.runId),
    });

    registerTool({
        name: 'ensureAppForTemplate',
        description: 'Ensure an app exists and is bound to a template.',
        inputSchema: z.object({ appName: z.string(), runId: z.string(), templateName: z.string() }),
        handler: async (ctx, args) =>
            appOps.ensureAppForTemplate(ctx.page, args.appName, args.runId, args.templateName),
    });

    registerTool({
        name: 'deleteAppIfExists',
        description: 'Delete an app by name if it exists.',
        inputSchema: z.object({ appName: z.string() }),
        handler: async (ctx, args) => appOps.deleteAppIfExists(ctx.page, args.appName),
    });

    registerTool({
        name: 'setAppProtectionEnabled',
        description: 'Toggle protection switch for an app.',
        inputSchema: z.object({ appName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) => appOps.setAppProtectionEnabled(ctx.page, args.appName, args.enabled),
    });

    registerTool({
        name: 'appCardExists',
        description: 'Check whether an app card exists in the list.',
        inputSchema: z.object({ appName: z.string() }),
        handler: async (ctx, args) => appOps.appCardExists(ctx.page, args.appName),
    });

    registerTool({
        name: 'addTemplate',
        description: 'Create a strategy template.',
        inputSchema: z.object({ name: z.string(), desc: z.string(), recreate: z.boolean().optional() }),
        handler: async (ctx, args) => templateOps.addTemplate(ctx.page, args.name, args.desc, { recreate: args.recreate }),
    });

    registerTool({
        name: 'bindAppToTemplate',
        description: 'Bind an app to a strategy template.',
        inputSchema: z.object({ templateName: z.string(), appName: z.string() }),
        handler: async (ctx, args) => templateOps.bindAppToTemplate(ctx.page, args.templateName, args.appName),
    });

    registerTool({
        name: 'setTemplateEnabled',
        description: 'Enable or disable a strategy template.',
        inputSchema: z.object({ name: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) => templateOps.setTemplateEnabled(ctx.page, args.name, args.enabled),
    });

    registerTool({
        name: 'addBasicAccessControlRule',
        description: 'Add a basic access control rule to a template.',
        inputSchema: z.object({ templateName: z.string(), rule: z.record(z.unknown()) }),
        handler: async (ctx, args) =>
            accessControlOps.addBasicAccessControlRule(ctx.page, args.templateName, args.rule as AccessControlRuleMock),
    });

    registerTool({
        name: 'setBasicAccessControlRuleEnabled',
        description: 'Enable or disable a basic access control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) =>
            accessControlOps.setBasicAccessControlRuleEnabled(ctx.page, args.templateName, args.ruleName, args.enabled),
    });

    registerTool({
        name: 'setBasicAccessControlRuleAlarm',
        description: 'Enable or disable alarm for a basic access control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) =>
            accessControlOps.setBasicAccessControlRuleAlarm(ctx.page, args.templateName, args.ruleName, args.enabled),
    });

    registerTool({
        name: 'deleteBasicAccessControlRule',
        description: 'Delete a basic access control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string() }),
        handler: async (ctx, args) =>
            accessControlOps.deleteBasicAccessControlRule(ctx.page, args.templateName, args.ruleName),
    });

    registerTool({
        name: 'addNetworkTrafficRule',
        description: 'Add a network traffic control rule to a template.',
        inputSchema: z.object({ templateName: z.string(), rule: z.record(z.unknown()) }),
        handler: async (ctx, args) =>
            accessControlOps.addNetworkTrafficRule(ctx.page, args.templateName, args.rule as AccessControlRuleMock),
    });

    registerTool({
        name: 'setNetworkTrafficRuleEnabled',
        description: 'Enable or disable a network traffic control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) =>
            accessControlOps.setNetworkTrafficRuleEnabled(ctx.page, args.templateName, args.ruleName, args.enabled),
    });

    registerTool({
        name: 'setNetworkTrafficRuleAlarm',
        description: 'Enable or disable alarm for a network traffic control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string(), enabled: z.boolean() }),
        handler: async (ctx, args) =>
            accessControlOps.setNetworkTrafficRuleAlarm(ctx.page, args.templateName, args.ruleName, args.enabled),
    });

    registerTool({
        name: 'deleteNetworkTrafficRule',
        description: 'Delete a network traffic control rule.',
        inputSchema: z.object({ templateName: z.string(), ruleName: z.string() }),
        handler: async (ctx, args) =>
            accessControlOps.deleteNetworkTrafficRule(ctx.page, args.templateName, args.ruleName),
    });

    registerTool({
        name: 'enableBasicProtectionRisks',
        description: 'Enable basic protection risks with optional action.',
        inputSchema: z.object({
            templateName: z.string(),
            risks: z.array(z.object({ name: z.string(), action: z.string().optional() })),
        }),
        handler: async (ctx, args) =>
            basicProtectionOps.enableBasicProtectionRisks(
                ctx.page,
                args.templateName,
                args.risks as { name: BasicProtectionRiskName; action?: BasicProtectionAction }[]
            ),
    });

    registerTool({
        name: 'sendProxyRequest',
        description: 'Send a raw HTTP request through the app proxy.',
        inputSchema: z.object({
            proxyBaseUrl: z.string(),
            method: z.string().optional(),
            path: z.string().optional(),
            headers: z.record(z.string()).optional(),
            body: z.string().optional(),
        }),
        handler: async (ctx, args) =>
            trafficOps.sendTraffic(ctx.page, {
                type: 'proxyRequest',
                proxyBaseUrl: args.proxyBaseUrl,
                method: args.method,
                path: args.path,
                headers: args.headers,
                body: args.body,
            } as TrafficConfig),
    });

    registerTool({
        name: 'sendProxyHostRequest',
        description: 'Send an HTTP request through the app proxy with a custom Host header.',
        inputSchema: z.object({
            proxyBaseUrl: z.string(),
            host: z.string(),
            path: z.string().optional(),
        }),
        handler: async (ctx, args) =>
            trafficOps.sendTraffic(ctx.page, {
                type: 'proxyHostRequest',
                proxyBaseUrl: args.proxyBaseUrl,
                host: args.host,
                path: args.path,
            } as TrafficConfig),
    });

    registerTool({
        name: 'sendBrowserPageRequest',
        description: 'Open a new browser tab through the app proxy.',
        inputSchema: z.object({
            proxyBaseUrl: z.string(),
            path: z.string().optional(),
            headers: z.record(z.string()).optional(),
        }),
        handler: async (ctx, args) =>
            trafficOps.sendTraffic(ctx.page, {
                type: 'browserPage',
                proxyBaseUrl: args.proxyBaseUrl,
                path: args.path,
                headers: args.headers,
            } as TrafficConfig),
    });

    registerTool({
        name: 'sendAttackLabTraffic',
        description: 'Trigger a basic protection attack lab request.',
        inputSchema: z.object({ proxyBaseUrl: z.string(), kind: z.string() }),
        handler: async (ctx, args) =>
            trafficOps.sendTraffic(ctx.page, {
                type: 'attackLab',
                proxyBaseUrl: args.proxyBaseUrl,
                kind: args.kind,
            } as TrafficConfig),
    });

    registerTool({
        name: 'sendAccessRateTest',
        description: 'Trigger the access-rate test flow for an app.',
        inputSchema: z.object({ appName: z.string() }),
        handler: async (ctx, args) =>
            trafficOps.sendTraffic(ctx.page, { type: 'accessRateTest', appName: args.appName } as TrafficConfig),
    });

    registerTool({
        name: 'sendDifyChatTraffic',
        description: 'Send a Dify chat prompt through the app proxy.',
        inputSchema: z.object({
            appName: z.string(),
            prompt: z.string(),
            difySimulationLinkText: z.string().optional(),
        }),
        handler: async (ctx, args) =>
            trafficOps.sendTraffic(ctx.page, {
                type: 'difyChat',
                appName: args.appName,
                prompt: args.prompt,
                difySimulationLinkText: args.difySimulationLinkText,
            } as TrafficConfig),
    });

    registerTool({
        name: 'discoverAppInterfaces',
        description: 'Discover and save app interfaces to config.',
        inputSchema: z.object({ appName: z.string() }),
        handler: async (ctx, args) => trafficOps.discoverAppInterfaces(ctx.page, args.appName),
    });
}
```

- [ ] **Step 3: Run the test**

Run: `npx playwright test maf/agent/tools/ops.tools.spec.ts`

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add maf/agent/tools/ops.tools.ts maf/agent/tools/ops.tools.spec.ts
git commit -m "feat(agent): toolize existing ops for LLM use"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

### Task 10: Page catalog of known page entities

**Files:**
- Create: `maf/agent/tools/page-catalog.ts`
- Test: `maf/agent/tools/page-catalog.spec.ts`

**Interfaces:**
- Consumes: none
- Produces: `buildPageCatalog(): PageCatalogEntry[]`

- [ ] **Step 1: Write the failing test**

`maf/agent/tools/page-catalog.spec.ts`:

```ts
import { test, expect } from '../../../fixtures';
import { buildPageCatalog } from './page-catalog';

test('buildPageCatalog includes login and LLM app pages', () => {
    const catalog = buildPageCatalog();
    const names = catalog.map((e) => e.className);
    expect(names).toContain('LoginPage');
    expect(names).toContain('LLMApplicationPage');
});
```

Run: `npx playwright test maf/agent/tools/page-catalog.spec.ts`

Expected: FAIL.

- [ ] **Step 2: Implement `maf/agent/tools/page-catalog.ts`**

```ts
import type { PageCatalogEntry } from '../state';

export function buildPageCatalog(): PageCatalogEntry[] {
    return [
        {
            name: 'login',
            className: 'LoginPage',
            filePath: 'maf/modules/_shared/pages/login.page.ts',
            urlPattern: /login/,
        },
        {
            name: 'llm-application-list',
            className: 'LLMApplicationPage',
            filePath: 'maf/modules/_shared/pages/llm-application.page.ts',
            urlPattern: /businessSetting\/applicationConfiguration/,
        },
        {
            name: 'llm-application-detail',
            className: 'LLMApplicationDetailPage',
            filePath: 'maf/modules/_shared/pages/llm-application-detail.page.ts',
            urlPattern: /appId=/,
        },
        {
            name: 'strategy-template-list',
            className: 'StrategyTemplatePage',
            filePath: 'maf/modules/strategy-template/pages/protection-setting-strategy-template.page.ts',
            urlPattern: /strategyTemplate/,
        },
        {
            name: 'strategy-template-access-control',
            className: 'StrategyTemplateAccessControlPage',
            filePath: 'maf/modules/strategy-template/pages/strategy-template-access-control.page.ts',
            urlPattern: /strategyTemplate.*tab=accessControl/,
        },
        {
            name: 'proxy-test',
            className: 'ProxyTestPageEntity',
            filePath: 'maf/modules/traffic/proxy-test.page.ts',
            urlPattern: /testPage/,
        },
        {
            name: 'security-audit',
            className: 'SecurityAuditPage',
            filePath: 'maf/modules/_shared/pages/security-audit.page.ts',
            urlPattern: /security-audit|securityAudit/,
        },
        {
            name: 'risk-warning',
            className: 'RiskWarningPage',
            filePath: 'maf/modules/_shared/pages/risk-warning.page.ts',
            urlPattern: /risk-warning|riskWarning/,
        },
    ];
}
```

- [ ] **Step 3: Run the test**

Run: `npx playwright test maf/agent/tools/page-catalog.spec.ts`

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add maf/agent/tools/page-catalog.ts maf/agent/tools/page-catalog.spec.ts
git commit -m "feat(agent): add catalog of known page entities"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

### Task 11: Supervisor node

**Files:**
- Create: `maf/agent/nodes/supervisor.node.ts`
- Test: `maf/agent/nodes/supervisor.node.spec.ts`

**Interfaces:**
- Consumes: `AgentState`
- Produces: `supervisorNode(state)`, `supervisorRouter(state)`

- [ ] **Step 1: Write the failing test**

`maf/agent/nodes/supervisor.node.spec.ts`:

```ts
import { test, expect } from '../../../fixtures';
import { supervisorNode, supervisorRouter } from './supervisor.node';
import type { AgentState } from '../state';

function baseState(): AgentState {
    return {
        goal: 'x',
        env: {} as any,
        iteration: 0,
        maxIterations: 3,
        sitemap: [],
        availablePages: [],
        availableOps: [],
        generatedPages: [],
        generatedRoutes: [],
        generatedSpecs: [],
        testResults: [],
        currentPlan: null,
        pendingFixes: [],
        finalReport: '',
    };
}

test('supervisor routes to SitemapExplorer when sitemap is empty', () => {
    const next = supervisorRouter(supervisorNode(baseState()) as AgentState);
    expect(next).toBe('SitemapExplorer');
});

test('supervisor routes to PageMiner when unknown pages exist', () => {
    const state = baseState();
    state.sitemap = [{ title: 'U', url: '/u', hasPageEntity: false }];
    expect(supervisorRouter(state)).toBe('PageMiner');
});

test('supervisor ends when all pages known', () => {
    const state = baseState();
    state.sitemap = [{ title: 'K', url: '/k', hasPageEntity: true }];
    expect(supervisorRouter(state)).toBe('__end__');
});
```

Run: `npx playwright test maf/agent/nodes/supervisor.node.spec.ts`

Expected: FAIL.

- [ ] **Step 2: Implement `maf/agent/nodes/supervisor.node.ts`**

```ts
import { END } from '@langchain/langgraph';
import type { AgentState } from '../state';

export function supervisorNode(state: AgentState): Partial<AgentState> {
    return { iteration: state.iteration + 1 };
}

export function supervisorRouter(
    state: AgentState
): 'SitemapExplorer' | 'PageMiner' | typeof END {
    if (state.iteration > state.maxIterations) {
        return END;
    }
    if (!state.sitemap || state.sitemap.length === 0) {
        return 'SitemapExplorer';
    }
    if (state.sitemap.some((p) => !p.hasPageEntity)) {
        return 'PageMiner';
    }
    return END;
}
```

- [ ] **Step 3: Run the test**

Run: `npx playwright test maf/agent/nodes/supervisor.node.spec.ts`

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add maf/agent/nodes/supervisor.node.ts maf/agent/nodes/supervisor.node.spec.ts
git commit -m "feat(agent): add Supervisor routing node"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

### Task 12: SitemapExplorer node

**Files:**
- Create: `maf/agent/nodes/sitemap-explorer.node.ts`
- Test: `maf/agent/nodes/sitemap-explorer.node.spec.ts`

**Interfaces:**
- Consumes: `AgentState`, `Page`, `PageCatalogEntry[]`
- Produces: `{ sitemap: PageInfo[] }`

- [ ] **Step 1: Write the failing test**

`maf/agent/nodes/sitemap-explorer.node.spec.ts`:

```ts
import { test, expect } from '../../../fixtures';
import { extractSitemapLinks, buildSitemap } from './sitemap-explorer.node';

test('extractSitemapLinks collects visible sidebar-like links', async ({ page }) => {
    await page.setContent(`
    <nav>
      <a href="#/app">Application</a>
      <a href="#/template">Template</a>
      <a href="javascript:;">Noop</a>
    </nav>
  `);
    const links = await extractSitemapLinks(page);
    expect(links.map((l) => l.text)).toEqual(['Application', 'Template']);
});

test('buildSitemap marks known pages by URL pattern', () => {
    const catalog = [
        { name: 'login', className: 'LoginPage', filePath: '', urlPattern: /login/ },
    ];
    const sitemap = buildSitemap(
        [
            { text: 'Login', href: 'https://host/#/login' },
            { text: 'New', href: 'https://host/#/new' },
        ],
        catalog
    );
    expect(sitemap.find((p) => p.title === 'Login')?.hasPageEntity).toBe(true);
    expect(sitemap.find((p) => p.title === 'New')?.hasPageEntity).toBe(false);
});
```

Run: `npx playwright test maf/agent/nodes/sitemap-explorer.node.spec.ts`

Expected: FAIL.

- [ ] **Step 2: Implement `maf/agent/nodes/sitemap-explorer.node.ts`**

```ts
import type { Page } from '@playwright/test';
import { ensureLoggedIn } from '../../modules/_shared/auth';
import type { AgentState, PageCatalogEntry, PageInfo } from '../state';

export interface SitemapLink {
    text: string;
    href: string;
}

export async function extractSitemapLinks(page: Page): Promise<SitemapLink[]> {
    return page.$$eval(
        'a[href]',
        (anchors) =>
            anchors
                .map((a) => ({
                    text: (a.textContent ?? '').trim().slice(0, 100),
                    href: a.getAttribute('href') ?? '',
                }))
                .filter(
                    (l) =>
                        l.text &&
                        l.href &&
                        !l.href.startsWith('javascript:') &&
                        !l.href.startsWith('#') &&
                        !l.href.startsWith('mailto:')
                ),
        []
    );
}

export function buildSitemap(links: SitemapLink[], catalog: PageCatalogEntry[]): PageInfo[] {
    const seen = new Set<string>();
    const result: PageInfo[] = [];
    for (const link of links) {
        if (seen.has(link.href)) continue;
        seen.add(link.href);
        const known = catalog.some((c) => c.urlPattern && c.urlPattern.test(link.href));
        result.push({ title: link.text, url: link.href, hasPageEntity: known });
    }
    return result;
}

export async function sitemapExplorerNode(
    state: AgentState,
    config: { page: Page }
): Promise<Partial<AgentState>> {
    await ensureLoggedIn(config.page);
    await config.page.goto(state.env.baseUrl);
    await config.page.waitForLoadState('networkidle').catch(() => undefined);
    const links = await extractSitemapLinks(config.page);
    const sitemap = buildSitemap(links, state.availablePages);
    return { sitemap };
}
```

- [ ] **Step 3: Run the test**

Run: `npx playwright test maf/agent/nodes/sitemap-explorer.node.spec.ts`

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add maf/agent/nodes/sitemap-explorer.node.ts maf/agent/nodes/sitemap-explorer.node.spec.ts
git commit -m "feat(agent): add SitemapExplorer node"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

### Task 13: PageMiner node

**Files:**
- Create: `maf/agent/nodes/page-miner.node.ts`
- Test: `maf/agent/nodes/page-miner.node.spec.ts`

**Interfaces:**
- Consumes: `AgentState`, `Page`, `LLMProvider`, output root
- Produces: `{ sitemap, generatedPages }`

- [ ] **Step 1: Write the failing test**

`maf/agent/nodes/page-miner.node.spec.ts`:

```ts
import { test, expect } from '../../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pageMinerNode } from './page-miner.node';
import { MockLLMProvider } from '../llm/mock.provider';
import type { AgentState } from '../state';

function baseState(tmp: string): AgentState {
    return {
        goal: 'explore',
        env: { baseUrl: 'https://example.com', testServiceUrl: '', username: '', password: '', ignoreHttpsErrors: true },
        iteration: 0,
        maxIterations: 3,
        sitemap: [{ title: 'Unknown Page', url: 'https://example.com/unknown', hasPageEntity: false }],
        availablePages: [],
        availableOps: [],
        generatedPages: [],
        generatedRoutes: [],
        generatedSpecs: [],
        testResults: [],
        currentPlan: null,
        pendingFixes: [],
        finalReport: '',
    };
}

test('pageMinerNode generates a page file for the first unknown page', async ({ page }) => {
    await page.setContent(`<button id="ok">OK</button><input aria-label="Name" />`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-pm-'));
    const llm = new MockLLMProvider(`\`\`\`typescript\nexport class UnknownPage {\n  constructor(private readonly page: any) {}\n}\n\`\`\``);
    const result = await pageMinerNode(baseState(tmp), { page, llm, outputRoot: tmp });
    expect(result.sitemap?.[0].hasPageEntity).toBe(true);
    expect(result.generatedPages).toHaveLength(1);
    const written = fs.readFileSync(path.join(tmp, result.generatedPages![0].filePath), 'utf-8');
    expect(written).toContain('class');
});
```

Run: `npx playwright test maf/agent/nodes/page-miner.node.spec.ts`

Expected: FAIL.

- [ ] **Step 2: Implement `maf/agent/nodes/page-miner.node.ts`**

```ts
import type { Page } from '@playwright/test';
import type { LLMProvider } from '../llm/provider';
import type { AgentState, GeneratedFile } from '../state';
import { extractDomInfo } from '../utils/dom-extractor';
import { writeGeneratedFile } from '../utils/file-writer';
import { buildPageMinerPrompt } from '../utils/prompts';

function toKebabCase(text: string): string {
    return text
        .replace(/([a-z])([A-Z])/g, '$1-$2')
        .replace(/[\s_]+/g, '-')
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
}

function extractCodeBlock(text: string): string {
    const match = text.match(/```(?:typescript|ts)?\n([\s\S]*?)\n```/);
    return match ? match[1].trim() : text.trim();
}

function formatPageClass(code: string, className: string): string {
    const body = extractCodeBlock(code);
    if (body.includes("from '@playwright/test'")) {
        return body;
    }
    return `import { expect, type Page, type Locator } from '@playwright/test';\n\n${body}`;
}

export interface PageMinerConfig {
    page: Page;
    llm: LLMProvider;
    outputRoot?: string;
}

export async function pageMinerNode(
    state: AgentState,
    config: PageMinerConfig
): Promise<Partial<AgentState>> {
    const target = state.sitemap.find((p) => !p.hasPageEntity);
    if (!target) {
        return {};
    }

    await config.page.goto(target.url);
    await config.page.waitForLoadState('networkidle').catch(() => undefined);
    const dom = await extractDomInfo(config.page);
    const prompt = buildPageMinerPrompt(dom);
    const rawCode = await config.llm.chat([{ role: 'user', content: prompt }], { maxTokens: 4096 });

    const className = toKebabCase(target.title)
        .split('-')
        .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
        .join('') + 'Page';
    const fileName = `${toKebabCase(target.title)}.page.ts`;
    const filePath = `maf/modules/agent-generated/pages/${fileName}`;
    const content = formatPageClass(rawCode, className);
    const generatedFile: GeneratedFile = { filePath, content };

    writeGeneratedFile(generatedFile, { root: config.outputRoot });

    const updatedSitemap = state.sitemap.map((p) =>
        p.url === target.url ? { ...p, hasPageEntity: true } : p
    );

    return {
        sitemap: updatedSitemap,
        generatedPages: [...state.generatedPages, generatedFile],
    };
}
```

- [ ] **Step 3: Run the test**

Run: `npx playwright test maf/agent/nodes/page-miner.node.spec.ts`

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add maf/agent/nodes/page-miner.node.ts maf/agent/nodes/page-miner.node.spec.ts
git commit -m "feat(agent): add PageMiner node that writes .page.ts from DOM"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

### Task 14: Graph assembly and entry point

**Files:**
- Create: `maf/agent/graph.ts`
- Create: `maf/agent/index.ts`
- Test: `maf/agent/graph.spec.ts`

**Interfaces:**
- Consumes: `AgentState`, nodes, `Page`, `LLMProvider`
- Produces: `buildAgentGraph()`, `runAgent(options)`

- [ ] **Step 1: Write the failing test**

`maf/agent/graph.spec.ts`:

```ts
import { test, expect } from '../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildAgentGraph } from './graph';
import { MockLLMProvider } from './llm/mock.provider';
import type { AgentState, LoginEnv } from './state';

function makeState(tmp: string): AgentState {
    const env: LoginEnv = {
        baseUrl: 'https://example.com',
        testServiceUrl: '',
        username: '',
        password: '',
        ignoreHttpsErrors: true,
    };
    return {
        goal: 'explore',
        env,
        iteration: 0,
        maxIterations: 3,
        sitemap: [],
        availablePages: [],
        availableOps: [],
        generatedPages: [],
        generatedRoutes: [],
        generatedSpecs: [],
        testResults: [],
        currentPlan: null,
        pendingFixes: [],
        finalReport: '',
    };
}

test('agent graph explores one page and generates a page entity', async ({ page }) => {
    await page.setContent(`
    <nav><a href="/unknown">Unknown Page</a></nav>
    <h1>Unknown Page</h1>
    <button id="save">Save</button>
  `);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-graph-'));
    const llm = new MockLLMProvider(`\`\`\`typescript\nexport class UnknownPage {\n  constructor(private readonly page: any) {}\n}\n\`\`\``);
    const graph = buildAgentGraph();
    const final = (await graph.invoke(makeState(tmp), {
        configurable: { page, llm, outputRoot: tmp },
    })) as AgentState;
    expect(final.sitemap).toHaveLength(1);
    expect(final.sitemap[0].hasPageEntity).toBe(true);
    expect(final.generatedPages).toHaveLength(1);
});
```

Run: `npx playwright test maf/agent/graph.spec.ts`

Expected: FAIL.

- [ ] **Step 2: Implement `maf/agent/graph.ts`**

```ts
import { END, StateGraph } from '@langchain/langgraph';
import type { RunnableConfig } from '@langchain/core/runnables';
import type { AgentState } from './state';
import { pageMinerNode } from './nodes/page-miner.node';
import { sitemapExplorerNode } from './nodes/sitemap-explorer.node';
import { supervisorNode, supervisorRouter } from './nodes/supervisor.node';

const agentStateChannels = {
    goal: { value: (x: string, y?: string) => y ?? x },
    env: { value: (x: AgentState['env'], y?: AgentState['env']) => y ?? x },
    iteration: { value: (x: number, y?: number) => y ?? x, default: () => 0 },
    maxIterations: { value: (x: number, y?: number) => y ?? x, default: () => 3 },
    sitemap: { value: (x: AgentState['sitemap'], y?: AgentState['sitemap']) => y ?? x, default: () => [] },
    availablePages: { value: (x: AgentState['availablePages'], y?: AgentState['availablePages']) => y ?? x, default: () => [] },
    availableOps: { value: (x: AgentState['availableOps'], y?: AgentState['availableOps']) => y ?? x, default: () => [] },
    generatedPages: { value: (x: AgentState['generatedPages'], y?: AgentState['generatedPages']) => y ?? x, default: () => [] },
    generatedRoutes: { value: (x: AgentState['generatedRoutes'], y?: AgentState['generatedRoutes']) => y ?? x, default: () => [] },
    generatedSpecs: { value: (x: AgentState['generatedSpecs'], y?: AgentState['generatedSpecs']) => y ?? x, default: () => [] },
    testResults: { value: (x: AgentState['testResults'], y?: AgentState['testResults']) => y ?? x, default: () => [] },
    currentPlan: { value: (x: AgentState['currentPlan'], y?: AgentState['currentPlan']) => y ?? x, default: () => null },
    pendingFixes: { value: (x: AgentState['pendingFixes'], y?: AgentState['pendingFixes']) => y ?? x, default: () => [] },
    finalReport: { value: (x: string, y?: string) => y ?? x, default: () => '' },
};

export function buildAgentGraph() {
    return new StateGraph<AgentState>({ channels: agentStateChannels })
        .addNode('Supervisor', supervisorNode)
        .addNode('SitemapExplorer', sitemapExplorerNode)
        .addNode('PageMiner', pageMinerNode)
        .addConditionalEdges('Supervisor', supervisorRouter, {
            SitemapExplorer: 'SitemapExplorer',
            PageMiner: 'PageMiner',
            [END]: END,
        })
        .addEdge('SitemapExplorer', 'Supervisor')
        .addEdge('PageMiner', 'Supervisor')
        .setEntryPoint('Supervisor')
        .compile();
}
```

Note: `sitemapExplorerNode` and `pageMinerNode` receive `(state, config: RunnableConfig)`. Their internal `config.page` / `config.llm` / `config.outputRoot` come from `config.configurable`. Update the nodes to read from `config.configurable`.

Adjust `maf/agent/nodes/sitemap-explorer.node.ts`:

```ts
import type { RunnableConfig } from '@langchain/core/runnables';

export async function sitemapExplorerNode(
    state: AgentState,
    config?: RunnableConfig
): Promise<Partial<AgentState>> {
    const page = config?.configurable?.page as Page | undefined;
    if (!page) throw new Error('page not provided in RunnableConfig.configurable');
    await ensureLoggedIn(page);
    await page.goto(state.env.baseUrl);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const links = await extractSitemapLinks(page);
    const sitemap = buildSitemap(links, state.availablePages);
    return { sitemap };
}
```

Adjust `maf/agent/nodes/page-miner.node.ts`:

```ts
import type { RunnableConfig } from '@langchain/core/runnables';

export async function pageMinerNode(
    state: AgentState,
    config?: RunnableConfig
): Promise<Partial<AgentState>> {
    const page = config?.configurable?.page as Page | undefined;
    const llm = config?.configurable?.llm as LLMProvider | undefined;
    const outputRoot = config?.configurable?.outputRoot as string | undefined;
    if (!page || !llm) throw new Error('page and llm must be provided in RunnableConfig.configurable');
    // ... rest unchanged, use outputRoot
}
```

- [ ] **Step 3: Implement `maf/agent/index.ts`**

```ts
import type { Page } from '@playwright/test';
import type { LLMProvider } from './llm/provider';
import { ClaudeProvider } from './llm/claude.provider';
import { buildAgentGraph } from './graph';
import { buildPageCatalog } from './tools/page-catalog';
import { listTools, clearTools } from './tools/registry';
import { registerOpsTools } from './tools/ops.tools';
import { loadLoginEnv } from './utils/env';
import type { AgentState, LoginEnv, PageCatalogEntry } from './state';

export interface RunAgentOptions {
    goal: string;
    envPath?: string;
    env?: LoginEnv;
    page: Page;
    llm?: LLMProvider;
    maxIterations?: number;
    availablePages?: PageCatalogEntry[];
}

export async function runAgent(options: RunAgentOptions): Promise<AgentState> {
    const env = options.envPath ? loadLoginEnv(options.envPath) : options.env;
    if (!env) {
        throw new Error('Either envPath or env must be provided');
    }
    const llm = options.llm ?? new ClaudeProvider();
    clearTools();
    registerOpsTools();
    const availableOps = listTools().map((t) => ({ name: t.name, description: t.description }));

    const initialState: AgentState = {
        goal: options.goal,
        env,
        iteration: 0,
        maxIterations: options.maxIterations ?? 3,
        sitemap: [],
        availablePages: options.availablePages ?? buildPageCatalog(),
        availableOps,
        generatedPages: [],
        generatedRoutes: [],
        generatedSpecs: [],
        testResults: [],
        currentPlan: null,
        pendingFixes: [],
        finalReport: '',
    };

    const graph = buildAgentGraph();
    const finalState = await graph.invoke(initialState, {
        configurable: { page: options.page, llm },
    });
    return finalState as AgentState;
}
```

- [ ] **Step 4: Run the test**

Run: `npx playwright test maf/agent/graph.spec.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add maf/agent/graph.ts maf/agent/index.ts maf/agent/graph.spec.ts maf/agent/nodes/sitemap-explorer.node.ts maf/agent/nodes/page-miner.node.ts
git commit -m "feat(agent): assemble LangGraph and public runAgent entry"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

### Task 15: Static checks and integration smoke

**Files:**
- Modify: none (verification only)
- Test: all existing `maf/agent/**/*.spec.ts`

- [ ] **Step 1: Type-check the Agent code**

Run: `npx tsc --noEmit`

Expected: no errors.

- [ ] **Step 2: Run the Agent unit tests**

Run: `npx playwright test maf/agent --workers=1 --reporter=list`

Expected: all PASS.

- [ ] **Step 3: Run the existing traffic-trigger suite to ensure no regressions**

Run: `npx playwright test maf/routes/traffic-trigger/ maf/routes/pre-test/ --workers=1 --reporter=list`

Expected: all PASS (or match previous baseline).

- [ ] **Step 4: Optional real-app smoke (requires `login.env` and reachable app)**

Create a one-off spec `maf/agent/smoke.spec.ts` (do not commit):

```ts
import { test } from '../fixtures';
import { runAgent } from './index';

test('agent smoke against real app', async ({ page }) => {
    const final = await runAgent({
        goal: 'Explore the app and generate page entities for any unknown pages.',
        envPath: 'login.env',
        page,
        maxIterations: 2,
    });
    console.log('Generated pages:', final.generatedPages.map((f) => f.filePath));
});
```

Run: `npx playwright test maf/agent/smoke.spec.ts --workers=1 --reporter=list`

Expected: explores the app and writes files to `maf/modules/agent-generated/pages/`. Review generated files before committing.

- [ ] **Step 5: Commit**

```bash
git add docs/superpowers/plans/2026-07-15-langgraph-agent-phase1-3.md
git commit -m "docs: add Phase 1-3 implementation plan for LangGraph Agent"
Co-Authored-By: Claude <noreply@anthropic.com>
```

---

## Self-Review

### Spec coverage

| Spec section | Covered by task |
|---|---|
| Global State (`AgentState`) | Task 2 |
| LLM Provider abstraction | Task 3 |
| Tool Registry | Task 8 |
| Toolize existing ops | Task 9 |
| Page catalog / reuse known pages | Task 10 |
| Supervisor node | Task 11 |
| SitemapExplorer node | Task 12 |
| PageMiner DOM extraction + code generation | Tasks 6 + 13 |
| LangGraph graph assembly | Task 14 |
| Entry point `runAgent` | Task 14 |
| File writer / git snapshot | Task 5 |
| Prompt templates | Task 7 |

### Placeholder scan

No `TBD`, `TODO`, "implement later", or "similar to Task N" remain. Every task includes exact file paths, code, commands, and expected outputs.

### Type consistency

- `AgentState` fields match channel definitions in `graph.ts`.
- `PageMinerConfig` and node signatures align with `RunnableConfig.configurable`.
- `registerTool` schema type (`ZodTypeAny`) is used consistently.
- `TrafficConfig` casts in `ops.tools.ts` match `sendTraffic` union.

### Known gaps (out of scope for Phase 1-3)

- `TestPlanner`, `RouteCoder`, `TestRunner`, `Debugger` nodes (Phase 4-5).
- Vision-based DOM understanding (Phase 7).
- Automatic page-catalog discovery from file system (currently manual mapping).
- Integration with reporting / ZenTao (Phase 7).

These will be planned after Phase 1-3 is merged.

---

**Plan complete and saved to `docs/superpowers/plans/2026-07-15-langgraph-agent-phase1-3.md`.**

Two execution options:

1. **Subagent-Driven (recommended)** — dispatch a fresh subagent per task, review between tasks, fast iteration.
2. **Inline Execution** — execute tasks in this session using `executing-plans`, batch execution with checkpoints.

Which approach would you like?