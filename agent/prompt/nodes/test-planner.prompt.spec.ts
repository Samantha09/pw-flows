import { test, expect } from '../../../fixtures';
import { buildTestPlannerPrompt } from './test-planner.prompt';

test('buildTestPlannerPrompt includes goal and resources', () => {
    const prompt = buildTestPlannerPrompt({
        goal: 'g',
        env: { baseUrl: 'https://example.com', testServiceUrl: '', username: '', password: '', ignoreHttpsErrors: true },
        iteration: 0,
        maxIterations: 3,
        hopCount: 0,
        maxHops: 25,
        sitemap: [{ title: 'Login', url: '/login', hasPageEntity: true }],
        availablePages: [{ name: 'login', className: 'LoginPage', filePath: 'x', urlPattern: /login/ }],
        availableOps: [{ name: 'login', description: 'auth helper' }],
        generatedPages: [],
        generatedRoutes: [],
        generatedSpecs: [],
        testResults: [],
        currentPlan: null,
        pendingFixes: [],
        finalReport: '',
    });
    expect(prompt).toContain('g');
    expect(prompt).toContain('LoginPage');
    expect(prompt).toContain('auth helper');
});
