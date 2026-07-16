import { test, expect } from '../../fixtures';
import { buildPageMinerPrompt, buildTestPlannerPrompt, extractJson } from './prompts';

test('buildPageMinerPrompt includes DOM JSON', () => {
    const prompt = buildPageMinerPrompt({
        url: 'https://example.com/list',
        title: 'List',
        elements: [{ tag: 'button', text: 'Add', visible: true, interactable: true, isGlobalNav: false }],
    });
    expect(prompt).toContain('List');
    expect(prompt).toContain('Add');
});

test('buildTestPlannerPrompt includes goal and resources', () => {
    const prompt = buildTestPlannerPrompt({
        goal: 'g',
        env: { baseUrl: 'https://example.com', testServiceUrl: '', username: '', password: '', ignoreHttpsErrors: true },
        iteration: 0,
        maxIterations: 3,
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

test('extractJson parses markdown-wrapped JSON', () => {
    const obj = extractJson<{ a: number }>('```json\n{"a":1}\n```');
    expect(obj.a).toBe(1);
});

test('extractJson parses raw JSON', () => {
    const obj = extractJson<{ b: string }>('{"b":"ok"}');
    expect(obj.b).toBe('ok');
});
