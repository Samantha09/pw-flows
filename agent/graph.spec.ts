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
        goal: 'explore and add app',
        env,
        iteration: 0,
        maxIterations: 5,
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
        scoutRun: true,
    };
}

test('agent graph explores one page, plans, and generates route/spec', async ({ page }) => {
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

    const pageCode = `\`\`\`typescript
export class UnknownPage {
  constructor(private readonly page: any) {}
}
\`\`\``;
    const planJson = JSON.stringify({
        steps: [{ actor: 'ops', target: 'addApp', action: 'handler', args: { appName: 'Demo', runId: 'r1' }, reason: '创建应用' }],
    });
    const routeCode = `import type { Page } from '@playwright/test';\nimport { test } from '../../../fixtures';\nimport { addApp } from '../../modules/application/app.ops';\nexport async function runExploreAndAddAppRoute(page: Page) {\n  await test.step('创建应用', async () => { await addApp(page, 'Demo', 'r1'); });\n}`;
    const specCode = `import { test } from '../../../fixtures';\nimport { runExploreAndAddAppRoute } from './explore-and-add-app.route';\ntest('explore and add app', async ({ page }) => { await runExploreAndAddAppRoute(page); });`;
    const codeJson = JSON.stringify({ routeCode, specCode });

    const llm = new MockLLMProvider((messages) => {
        const prompt = messages[messages.length - 1].content;
        if (prompt.includes('DOM 摘要')) return pageCode;
        if (prompt.includes('route 文件')) return codeJson;
        if (prompt.includes('测试计划')) return planJson;
        return '';
    });

    const graph = buildAgentGraph();
    const final = (await graph.invoke(makeState(tmp), {
        configurable: { page, llm, outputRoot: tmp },
    })) as AgentState;

    expect(final.sitemap).toHaveLength(1);
    expect(final.sitemap[0].hasPageEntity).toBe(true);
    expect(final.generatedPages).toHaveLength(1);
    expect(final.currentPlan).toBeDefined();
    expect(final.generatedRoutes).toHaveLength(1);
    expect(final.generatedSpecs).toHaveLength(1);
});
