import { test, expect } from '../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { routeCoderNode } from './route-coder.node';
import { MockChatModel } from '../llm/mock-chat-model';
import type { AgentState } from '../state';

function baseState(): AgentState {
    return {
        goal: 'Add app demo',
        env: { baseUrl: 'https://example.com', testServiceUrl: '', username: 'u', password: 'p', ignoreHttpsErrors: true },
        iteration: 0,
        maxIterations: 3,
        hopCount: 0,
        maxHops: 25,
        sitemap: [],
        availablePages: [],
        availableOps: [{ name: 'addApp', description: 'Add an app' }],
        generatedPages: [],
        generatedRoutes: [],
        generatedSpecs: [],
        testResults: [],
        currentPlan: {
            steps: [
                { actor: 'ops', target: 'addApp', action: 'handler', args: { appName: 'Demo', runId: 'r1' }, reason: '创建应用' },
            ],
        },
        pendingFixes: [],
        finalReport: '',
    };
}

test('routeCoderNode writes route and spec files', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-rc-'));
    const routeCode = `import type { Page } from '@playwright/test';\nimport { test } from '../../../fixtures';\nimport { addApp } from '../../modules/application/app.ops';\nexport async function runAddAppDemoRoute(page: Page) {\n  await test.step('创建应用', async () => { await addApp(page, 'Demo', 'r1'); });\n}`;
    const specCode = `import { test } from '../../../fixtures';\nimport { runAddAppDemoRoute } from './add-app-demo.route';\ntest('Add app demo', async ({ page }) => { await runAddAppDemoRoute(page); });`;
    const llm = new MockChatModel(JSON.stringify({ routeCode, specCode }));

    const result = await routeCoderNode(baseState(), { configurable: { llm, outputRoot: tmp } });

    expect(result.generatedRoutes).toHaveLength(1);
    expect(result.generatedSpecs).toHaveLength(1);
    const routePath = path.join(tmp, result.generatedRoutes![0].filePath);
    const specPath = path.join(tmp, result.generatedSpecs![0].filePath);
    expect(fs.existsSync(routePath)).toBe(true);
    expect(fs.existsSync(specPath)).toBe(true);
    expect(fs.readFileSync(routePath, 'utf-8')).toContain('runAddAppDemoRoute');
    expect(fs.readFileSync(specPath, 'utf-8')).toContain('runAddAppDemoRoute');
});

test('routeCoderNode 修复轮替换末项而非追加', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-rc-'));
    const routeCode = `export async function runAddAppDemoRoute(page: any) { /* v2 */ }`;
    const specCode = `import { runAddAppDemoRoute } from './add-app-demo.route';\nrunAddAppDemoRoute(null);`;
    const llm = new MockChatModel(JSON.stringify({ routeCode, specCode }));

    const state = baseState();
    state.generatedRoutes = [{ filePath: 'routes/agent-generated/add-app-demo.route.ts', content: '/* v1 */' }];
    state.generatedSpecs = [{ filePath: 'routes/agent-generated/add-app-demo.spec.ts', content: '/* v1 */' }];
    state.testResults = [
        { success: false, stage: 'runtime', stdout: '', stderr: 'boom', exitCode: 1, failures: [{ title: 't', message: 'boom' }], specPath: 's', durationMs: 1 },
    ];
    state.pendingFixes = [{ filePath: 'routes/agent-generated/add-app-demo.route.ts', type: 'selector', description: 'd', suggestedPatch: 'p' }];

    const result = await routeCoderNode(state, { configurable: { llm, outputRoot: tmp } });

    expect(result.generatedRoutes).toHaveLength(1);
    expect(result.generatedSpecs).toHaveLength(1);
    expect(result.generatedRoutes![0].content).toContain('v2');
    const written = fs.readFileSync(path.join(tmp, result.generatedRoutes![0].filePath), 'utf-8');
    expect(written).toContain('v2');
});
