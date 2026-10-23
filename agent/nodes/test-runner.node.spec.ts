import { test, expect } from '../../fixtures';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { testRunnerNode, testRunnerRouter } from './test-runner.node';
import type { AgentState, TestResult } from '../state';
import type { AgentRunner } from '../utils/agent-test-runner';

function stubRunner(success: boolean, calls?: { n: number }): AgentRunner {
    return {
        async run(specPath): Promise<TestResult> {
            if (calls) calls.n += 1;
            return {
                success,
                stage: 'runtime',
                stdout: '',
                stderr: '',
                exitCode: success ? 0 : 1,
                failures: success ? [] : [{ title: 'x', message: 'boom' }],
                specPath,
                durationMs: 1,
            };
        },
    };
}

function baseState(root: string): AgentState {
    return {
        goal: 'g',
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
        testResults: [],
        currentPlan: { steps: [] },
        pendingFixes: [],
        finalReport: '',
    };
}

test('预检失败 → 合成 compile 结果且不调用 runner', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-tr-'));
    const s = baseState(root);
    s.generatedSpecs = [{ filePath: 'routes/x.spec.ts', content: `import { q } from './missing';\nexport const b = q;` }];
    const calls = { n: 0 };
    const res = await testRunnerNode(s, {
        configurable: { outputRoot: root, runner: stubRunner(true, calls) },
    });
    const last = res.testResults![res.testResults!.length - 1];
    expect(last.stage).toBe('compile');
    expect(last.success).toBe(false);
    expect(calls.n).toBe(0);
});

test('预检通过 + runner 成功 → runtime success，清空 pendingFixes', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-tr-'));
    const s = baseState(root);
    s.pendingFixes = [{ filePath: 'r', type: 'step', description: 'd', suggestedPatch: 'p' }];
    const res = await testRunnerNode(s, {
        configurable: { outputRoot: root, runner: stubRunner(true) },
    });
    const last = res.testResults![res.testResults!.length - 1];
    expect(last.success).toBe(true);
    expect(res.pendingFixes).toEqual([]);
});

test('预检通过 + runner 失败 → runtime fail，保留 pendingFixes 不变（不写回）', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-tr-'));
    const s = baseState(root);
    const res = await testRunnerNode(s, {
        configurable: { outputRoot: root, runner: stubRunner(false) },
    });
    const last = res.testResults![res.testResults!.length - 1];
    expect(last.success).toBe(false);
    expect(last.stage).toBe('runtime');
    expect(res.pendingFixes).toBeUndefined();
});

test('testResults 超过 5 条时只保留最近 5 条', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-tr-'));
    const s = baseState(root);
    s.testResults = Array.from({ length: 5 }, (_, i) => ({
        success: false, stage: 'runtime' as const, stdout: '', stderr: '', exitCode: 1,
        failures: [{ title: `old-${i}`, message: 'm' }], specPath: 's', durationMs: 1,
    }));
    const res = await testRunnerNode(s, {
        configurable: { outputRoot: root, runner: stubRunner(false) },
    });
    expect(res.testResults).toHaveLength(5);
    expect(res.testResults![0].failures[0].title).toBe('old-1');
});

test('无 spec 时跳过（返回空 patch）', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-tr-'));
    const s = baseState(root);
    s.generatedSpecs = [];
    const res = await testRunnerNode(s, { configurable: { outputRoot: root, runner: stubRunner(true) } });
    expect(res).toEqual({});
});

test('testRunnerRouter：末条失败 → Debugger；成功或为空 → Supervisor', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-tr-'));
    const s = baseState(root);
    expect(testRunnerRouter(s)).toBe('Supervisor');
    s.testResults = [{ success: false, stage: 'runtime', stdout: '', stderr: '', exitCode: 1, failures: [], specPath: 's', durationMs: 1 }];
    expect(testRunnerRouter(s)).toBe('Debugger');
    s.testResults = [{ success: true, stage: 'runtime', stdout: '', stderr: '', exitCode: 0, failures: [], specPath: 's', durationMs: 1 }];
    expect(testRunnerRouter(s)).toBe('Supervisor');
});
