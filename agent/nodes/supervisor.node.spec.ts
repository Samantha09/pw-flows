import { test, expect } from '../../fixtures';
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
