import { test, expect } from '../fixtures';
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
        hopCount: 0,
        maxHops: 25,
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
