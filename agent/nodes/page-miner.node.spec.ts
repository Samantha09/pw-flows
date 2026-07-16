import { test, expect } from '../../fixtures';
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
        scoutRun: true,
    };
}

test('pageMinerNode generates a page file for the first unknown page', async ({ page }) => {
    await page.setContent(`<button id="ok">OK</button><input aria-label="Name" />`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-pm-'));
    const llm = new MockLLMProvider(`\`\`\`typescript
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
