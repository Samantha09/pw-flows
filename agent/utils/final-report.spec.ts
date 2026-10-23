/**
 * final-report 公共模块测试（Task 1, A1b）。
 *
 * buildFinalReport 从体系一 supervisor.node.ts 原样搬迁，
 * 三态覆盖：全通过 / 有失败（含末次失败摘要首行）/ 跳数超限。
 */
import { test, expect } from '@playwright/test';
import type { AgentState, TestResult } from '../state';
import { buildFinalReport } from './final-report';

/** 最小可构造 AgentState（字段默认值参照 agent/state.ts 接口） */
function makeState(overrides: Partial<AgentState> = {}): AgentState {
    return {
        goal: '为风险告警模块生成测试',
        env: {
            baseUrl: 'https://example.com',
            testServiceUrl: 'http://svc/',
            username: 'u',
            password: 'p',
            ignoreHttpsErrors: true,
        },
        iteration: 1,
        maxIterations: 3,
        hopCount: 4,
        maxHops: 25,
        sitemap: [],
        availablePages: [],
        availableOps: [],
        generatedPages: [{ filePath: 'modules/a/a.page.ts', content: '' }],
        generatedRoutes: [
            { filePath: 'routes/a.route.ts', content: '' },
            { filePath: 'routes/b.route.ts', content: '' },
        ],
        generatedSpecs: [{ filePath: 'routes/a.spec.ts', content: '' }],
        testResults: [],
        currentPlan: null,
        pendingFixes: [],
        finalReport: '',
        ...overrides,
    };
}

/** 构造一条测试运行结果 */
function makeResult(success: boolean, failures: TestResult['failures'] = []): TestResult {
    return { success, stage: 'runtime', stdout: '', stderr: '', exitCode: success ? 0 : 1, failures, specPath: 'routes/a.spec.ts', durationMs: 100 };
}

test('全通过：末次成功时报告含通过结论与计数', () => {
    const state = makeState({ testResults: [makeResult(true)] });
    const report = buildFinalReport(state);
    expect(report).toContain('结果：通过');
    expect(report).toContain('生成路线：2 条');
    expect(report).toContain('生成用例：1 个');
    expect(report).toContain('跑测次数：1');
});

test('有失败：末次失败时报告含未通过结论与首条失败摘要（仅首行）', () => {
    const state = makeState({
        testResults: [
            makeResult(false, [{ title: '行应可见', message: 'expect(row).toBeVisible() failed\nCall log:\n  - waiting' }]),
        ],
    });
    const report = buildFinalReport(state);
    expect(report).toContain('结果：未通过');
    expect(report).toContain('末次失败：runtime - 行应可见: expect(row).toBeVisible() failed');
    expect(report).not.toContain('Call log');
});

test('跳数超限：附超限提示行', () => {
    const state = makeState({ hopCount: 26, maxHops: 25 });
    const report = buildFinalReport(state);
    expect(report).toContain('跳数超限，疑似死循环');
});
