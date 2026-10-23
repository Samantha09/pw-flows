import { test, expect } from '../../fixtures';
import { debuggerNode } from './debugger.node';
import { MockChatModel } from '../llm/mock-chat-model';
import type { AgentState } from '../state';

function baseState(): AgentState {
    return {
        goal: 'add app',
        env: {} as any,
        iteration: 0,
        maxIterations: 3,
        hopCount: 0,
        maxHops: 25,
        sitemap: [],
        availablePages: [],
        availableOps: [],
        generatedPages: [],
        generatedRoutes: [{ filePath: 'routes/x.route.ts', content: 'export const a = 1;' }],
        generatedSpecs: [{ filePath: 'routes/x.spec.ts', content: 'export const b = 2;' }],
        testResults: [
            { success: false, stage: 'runtime', stdout: '', stderr: 'boom', exitCode: 1, failures: [{ title: 'x', message: 'boom' }], specPath: 'routes/x.spec.ts', durationMs: 1 },
        ],
        currentPlan: { steps: [] },
        pendingFixes: [],
        finalReport: '',
    };
}

const fixesJson = JSON.stringify([
    { filePath: 'routes/x.route.ts', type: 'selector', description: '选择器过期', suggestedPatch: '改用 data-testid' },
]);

test('Debugger 产出 PendingFix[] 并替换 pendingFixes、递增 iteration', async () => {
    const res = await debuggerNode(baseState(), { configurable: { llm: new MockChatModel(fixesJson) } });
    expect(res.pendingFixes).toHaveLength(1);
    expect(res.pendingFixes![0].type).toBe('selector');
    expect(res.iteration).toBe(1);
    expect(res.finalReport).toBeUndefined();
});

test('达到自修复上限时写失败报告并清空 pendingFixes', async () => {
    const s = baseState();
    s.iteration = 3; // maxIterations = 3，下一轮 = 4 > 3
    const res = await debuggerNode(s, { configurable: { llm: new MockChatModel(fixesJson) } });
    expect(res.iteration).toBe(4);
    expect(res.pendingFixes).toEqual([]);
    expect(res.finalReport).toContain('未通过');
});
