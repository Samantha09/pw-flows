import { test, expect } from '../../fixtures';
import { testPlannerNode } from './test-planner.node';
import { MockChatModel } from '../llm/mock-chat-model';
import type { AgentState } from '../state';

function baseState(): AgentState {
    return {
        goal: 'Login and add an app named Demo',
        env: { baseUrl: 'https://example.com', testServiceUrl: '', username: 'u', password: 'p', ignoreHttpsErrors: true },
        iteration: 0,
        maxIterations: 3,
        hopCount: 0,
        maxHops: 25,
        sitemap: [{ title: 'Login', url: 'https://example.com/#/login', hasPageEntity: true }],
        availablePages: [
            { name: 'login', className: 'LoginPage', filePath: 'modules/_shared/pages/login.page.ts', urlPattern: /login/ },
        ],
        availableOps: [
            { name: 'login', description: 'Log in via shared auth helper' },
            { name: 'addApp', description: 'Add an LLM application' },
        ],
        generatedPages: [],
        generatedRoutes: [],
        generatedSpecs: [],
        testResults: [],
        currentPlan: null,
        pendingFixes: [],
        finalReport: '',
    };
}

test('testPlannerNode parses LLM JSON into TestPlan', async () => {
    const raw = JSON.stringify({
        steps: [
            { actor: 'ops', target: 'login', action: 'handler', args: {}, reason: 'Need login first' },
            { actor: 'ops', target: 'addApp', action: 'handler', args: { appName: 'Demo', runId: 'run1' }, reason: 'Create app' },
        ],
    });
    const result = await testPlannerNode(baseState(), { configurable: { llm: new MockChatModel(raw) } });
    expect(result.currentPlan).toBeDefined();
    expect(result.currentPlan!.steps).toHaveLength(2);
    expect(result.currentPlan!.steps[1].target).toBe('addApp');
});

test('testPlannerNode rejects invalid JSON', async () => {
    const result = testPlannerNode(baseState(), { configurable: { llm: new MockChatModel('not json') } });
    await expect(result).rejects.toThrow();
});
