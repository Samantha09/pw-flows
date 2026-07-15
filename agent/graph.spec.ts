import { test, expect } from '../fixtures';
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
    const html = `
    <nav><a href="/unknown">Unknown Page</a></nav>
    <h1>Unknown Page</h1>
    <button id="save">Save</button>
  `;
    await page.route(/https:\/\/example\.com.*/, (route) => {
        route.fulfill({ body: html, contentType: 'text/html' });
    });
    await page.goto('https://example.com');
    await page.evaluate(() => {
        sessionStorage.setItem('_token', 'test-token');
        sessionStorage.setItem('_dic', JSON.stringify({ labelType: ['x'] }));
    });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-graph-'));
    const llm = new MockLLMProvider(`\`\`\`typescript
export class UnknownPage {
  constructor(private readonly page: any) {}
}
\`\`\``);
    const graph = buildAgentGraph();
    const final = (await graph.invoke(makeState(tmp), {
        configurable: { page, llm, outputRoot: tmp },
    })) as AgentState;
    expect(final.sitemap).toHaveLength(1);
    expect(final.sitemap[0].hasPageEntity).toBe(true);
    expect(final.generatedPages).toHaveLength(1);
});
