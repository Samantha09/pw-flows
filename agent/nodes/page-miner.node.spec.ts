import { test, expect } from '../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pageMinerNode } from './page-miner.node';
import { MockChatModel } from '../llm/mock-chat-model';
import type { AgentState } from '../state';

function baseState(tmp: string): AgentState {
    return {
        goal: 'unknown',
        env: { baseUrl: 'https://example.com', testServiceUrl: '', username: '', password: '', ignoreHttpsErrors: true },
        iteration: 0,
        maxIterations: 3,
        hopCount: 0,
        maxHops: 25,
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
        scoutRun: true,
    };
}

test('pageMinerNode generates a page file for the first unknown page', async ({ page }) => {
    await page.setContent(`<button id="ok">OK</button><input aria-label="Name" />`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-pm-'));
    const llm = new MockChatModel(`\`\`\`typescript
export class UnknownPage {
  constructor(private readonly page: any) {}
}
\`\`\``);
    const result = await pageMinerNode(baseState(tmp), {
        configurable: { page, llm, outputRoot: tmp },
    } as any);
    expect(result.sitemap?.[0].hasPageEntity).toBe(true);
    expect(result.generatedPages).toHaveLength(1);
    const written = fs.readFileSync(path.join(tmp, result.generatedPages![0].filePath), 'utf-8');
    expect(written).toContain('class');
});

test('pageMinerNode 挖到目标页后移除 newPage 待修项并补一条 step 续跑项', async ({ page }) => {
    await page.setContent(`<button id="ok">OK</button>`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-pm-'));
    const llm = new MockChatModel(`\`\`\`typescript
export class UnknownPage {
  constructor(private readonly page: any) {}
}
\`\`\``);
    const state = baseState(tmp);
    state.pendingFixes = [{ filePath: 'routes/x.route.ts', type: 'newPage', description: '缺页面', suggestedPatch: '补页面' }];
    const result = await pageMinerNode(state, { configurable: { page, llm, outputRoot: tmp } } as any);
    expect(result.pendingFixes).toHaveLength(1);
    expect(result.pendingFixes![0].type).toBe('step');
    expect(result.pendingFixes!.some((f) => f.type === 'newPage')).toBe(false);
});

test('pageMinerNode 在无相关未知页时不生成任何文件', async ({ page }) => {
    await page.setContent(`<button id="ok">OK</button>`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-pm-'));
    const llm = new MockChatModel('unused');
    const state = baseState(tmp);
    state.goal = 'add app';
    state.sitemap = [{ title: '关于我们', url: 'https://example.com/about', hasPageEntity: false }];
    const result = await pageMinerNode(state, { configurable: { page, llm, outputRoot: tmp } } as any);
    expect(result).toEqual({});
});
