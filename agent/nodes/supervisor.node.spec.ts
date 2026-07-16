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

test('supervisor routes to ScoutRunner when unknown pages exist and not yet scouted', () => {
    const state = baseState();
    state.sitemap = [{ title: 'U', url: '/u', hasPageEntity: false }];
    expect(supervisorRouter(state)).toBe('ScoutRunner');
});

test('supervisor routes to PageMiner after scout run and unknown pages exist', () => {
    const state = baseState();
    state.scoutRun = true;
    state.sitemap = [{ title: 'U', url: '/u', hasPageEntity: false }];
    expect(supervisorRouter(state)).toBe('PageMiner');
});

test('supervisor ends when all pages known', () => {
    const state = baseState();
    state.sitemap = [{ title: 'K', url: '/k', hasPageEntity: true }];
    expect(supervisorRouter(state)).toBe('TestPlanner');
});

test('supervisor routes to RouteCoder when plan exists but no routes generated', () => {
    const state = baseState();
    state.sitemap = [{ title: 'K', url: '/k', hasPageEntity: true }];
    state.currentPlan = { steps: [] };
    expect(supervisorRouter(state)).toBe('RouteCoder');
});

test('supervisor ends when routes have been generated', () => {
    const state = baseState();
    state.sitemap = [{ title: 'K', url: '/k', hasPageEntity: true }];
    state.currentPlan = { steps: [] };
    state.generatedRoutes = [{ filePath: 'x.route.ts', content: '' }];
    expect(supervisorRouter(state)).toBe('__end__');
});
