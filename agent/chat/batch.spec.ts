/**
 * batch.ts 批量入口测试（Task 2, A1a/A1c/A1d）。
 *
 * runBatch 以可注入依赖（session/gate/runner 工厂）实现，本 spec 全部用假件驱动：
 * 流程顺序、goal/target 播种、exit code 谓词、报告落盘、事件日志、无 TTY 依赖静态断言。
 */
import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AgentState, TestResult } from '../state';
import type { UiEvent } from './events';
import { parseBatchEnv, runBatch, type BatchRunOptions, type BatchRunnerLike } from './batch';

/** 最小 AgentState 夹具 */
function makeState(overrides: Partial<AgentState> = {}): AgentState {
    return {
        goal: '',
        env: {
            baseUrl: '',
            testServiceUrl: '',
            username: 'u',
            password: 'p',
            ignoreHttpsErrors: true,
        },
        iteration: 0,
        maxIterations: 3,
        hopCount: 0,
        maxHops: 100,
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
        ...overrides,
    };
}

function makeResult(success: boolean): TestResult {
    return { success, stage: 'runtime', stdout: '', stderr: '', exitCode: success ? 0 : 1, failures: [], specPath: 'a.spec.ts', durationMs: 1 };
}

/** 假 runner：记录调用、可控 turn 行为、简易事件总线 */
function makeFakeRunner(opts: {
    runDir: string;
    state?: AgentState;
    turnError?: Error;
    emitOnTurn?: { kind: string; failed?: boolean }[];
    order?: string[];
}) {
    const listeners: ((e: UiEvent) => void)[] = [];
    const calls: string[] = [];
    const record = (entry: string) => {
        calls.push(entry);
        opts.order?.push(entry);
    };
    const runner: BatchRunnerLike = {
        state: opts.state ?? makeState(),
        runDir: opts.runDir,
        events: {
            emit() {},
            snapshot: () => [],
            subscribe(fn: (e: UiEvent) => void) {
                listeners.push(fn);
                return () => listeners.splice(listeners.indexOf(fn), 1);
            },
        },
        async turn(input: string) {
            record(`turn:${input}`);
            for (const e of opts.emitOnTurn ?? []) listeners.forEach((fn) => fn(e as UiEvent));
            if (opts.turnError) throw opts.turnError;
        },
    };
    return { runner, calls };
}

/** 组装一组可注入的假依赖 */
function makeDeps(overrides: {
    state?: AgentState;
    gateError?: Error;
    turnError?: Error;
    emitOnTurn?: { kind: string; failed?: boolean }[];
} = {}) {
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-test-'));
    const order: string[] = [];
    const { runner } = makeFakeRunner({ runDir, state: overrides.state, turnError: overrides.turnError, emitOnTurn: overrides.emitOnTurn, order });
    const options: BatchRunOptions = {
        goal: '为风险告警生成测试',
        target: 'https://gateway.example.com',
        headless: true,
        maxHops: 100,
        overrides: {
            env: runner.state.env,
            createGate: () => {
                order.push('createGate');
                return {
                    ensureBrowser: async () => {
                        order.push(`ensureBrowser:goal=${runner.state.goal},target=${runner.state.targetUrl}`);
                        if (overrides.gateError) throw overrides.gateError;
                        return {} as never;
                    },
                    reconnect: async () => ({} as never),
                };
            },
            createRunner: () => {
                order.push('createRunner');
                return runner;
            },
            assemblePlugins: async () => ({
                tools: [],
                warnings: [],
                ctx: { browser: {} as never, state: runner.state, sessionId: 's', runDir, config: undefined },
            }),
            closeSession: async () => {
                order.push('closeSession');
            },
        },
    };
    return { runDir, order, runner, options };
}

test('parseBatchEnv：缺省 headless=true、maxHops=100；goal/target 去空白后为空视为缺失', () => {
    const parsed = parseBatchEnv({});
    expect(parsed.headless).toBe(true);
    expect(parsed.maxHops).toBe(100);
    expect(parsed.goal).toBeUndefined();
    expect(parsed.target).toBeUndefined();

    const blank = parseBatchEnv({ AGENT_CHAT_GOAL: '   ', AGENT_TARGET: '' });
    expect(blank.goal).toBeUndefined();
    expect(blank.target).toBeUndefined();
});

test('parseBatchEnv：AGENT_CHAT_HEADLESS=0/false → false；AGENT_CHAT_MAX_HOPS=30 → 30', () => {
    expect(parseBatchEnv({ AGENT_CHAT_HEADLESS: '0' }).headless).toBe(false);
    expect(parseBatchEnv({ AGENT_CHAT_HEADLESS: 'false' }).headless).toBe(false);
    expect(parseBatchEnv({ AGENT_CHAT_HEADLESS: '1' }).headless).toBe(true);
    expect(parseBatchEnv({ AGENT_CHAT_MAX_HOPS: '30' }).maxHops).toBe(30);
    expect(parseBatchEnv({ AGENT_CHAT_MAX_HOPS: 'abc' }).maxHops).toBe(100);
    expect(parseBatchEnv({ AGENT_CHAT_GOAL: ' 生成测试 ', AGENT_TARGET: ' https://a.com ' }).goal).toBe('生成测试');
});

test('runBatch：流程顺序播种 → 登录 → turn，全过 → exit 0 且写 final-report.md 并回写 state.finalReport', async () => {
    const { runDir, order, runner, options } = makeDeps({
        state: makeState({ testResults: [makeResult(true)] }),
        emitOnTurn: [{ kind: 'turn_finished', failed: false }],
    });
    const code = await runBatch(options);
    expect(code).toBe(0);
    // 顺序：runner/gate 构造先于登录；播种（goal/target）发生在 ensureBrowser 之前；
    // 登录先于 turn；closeSession 收尾
    expect(order.indexOf('createGate')).toBeLessThan(order.indexOf('ensureBrowser:goal=为风险告警生成测试,target=https://gateway.example.com'));
    expect(order.indexOf('createRunner')).toBeLessThan(order.indexOf('ensureBrowser:goal=为风险告警生成测试,target=https://gateway.example.com'));
    expect(order).toContain('ensureBrowser:goal=为风险告警生成测试,target=https://gateway.example.com');
    expect(order.indexOf('ensureBrowser:goal=为风险告警生成测试,target=https://gateway.example.com'))
        .toBeLessThan(order.indexOf('turn:为风险告警生成测试'));
    expect(order[order.length - 1]).toBe('closeSession');
    const report = fs.readFileSync(path.join(runDir, 'final-report.md'), 'utf-8');
    expect(report).toContain('结果：通过');
    expect(runner.state.finalReport).toBe(report);
    expect(runner.state.goal).toBe('为风险告警生成测试');
    expect(runner.state.targetUrl).toBe('https://gateway.example.com');
});

test('runBatch：ensureBrowser 失败 → exit 3 且不写报告', async () => {
    const { runDir, order, options } = makeDeps({ gateError: new Error('登录失败：密码错误') });
    const code = await runBatch(options);
    expect(code).toBe(3);
    expect(fs.existsSync(path.join(runDir, 'final-report.md'))).toBe(false);
    expect(order).not.toContain('turn:为风险告警生成测试');
    expect(order[order.length - 1]).toBe('closeSession');
});

test('runBatch：turn reject（网关错误）→ 仍写报告（含异常说明）并 exit 1', async () => {
    const { runDir, options } = makeDeps({
        state: makeState({ testResults: [makeResult(true)] }),
        turnError: new Error('网关 502'),
    });
    const code = await runBatch(options);
    expect(code).toBe(1);
    const report = fs.readFileSync(path.join(runDir, 'final-report.md'), 'utf-8');
    expect(report).toContain('异常：网关 502');
});

test('runBatch：末条测试失败 → exit 1', async () => {
    const { options } = makeDeps({ state: makeState({ testResults: [makeResult(false)] }) });
    expect(await runBatch(options)).toBe(1);
});

test('runBatch：早期失败残留但末条通过（自愈翻绿）→ exit 0', async () => {
    const { options } = makeDeps({
        state: makeState({ testResults: [makeResult(false), makeResult(true)] }),
    });
    expect(await runBatch(options)).toBe(0);
});

test('runBatch：testResults 为空视为未通过 → exit 1', async () => {
    const { options } = makeDeps({ state: makeState() });
    expect(await runBatch(options)).toBe(1);
});

test('runBatch：事件订阅落 batch-events.log（JSONL，含 turn_finished）', async () => {
    const { runDir, options } = makeDeps({
        state: makeState({ testResults: [makeResult(true)] }),
        emitOnTurn: [{ kind: 'turn_finished', failed: false }],
    });
    await runBatch(options);
    const log = fs.readFileSync(path.join(runDir, 'batch-events.log'), 'utf-8').trim().split('\n');
    const kinds = log.map((line) => JSON.parse(line).kind);
    expect(kinds).toContain('turn_finished');
});

test('静态断言：batch.ts 不依赖 repl/tui（无 TTY 依赖）', () => {
    const source = fs.readFileSync(path.join(__dirname, 'batch.ts'), 'utf-8');
    expect(source).not.toContain("from './repl'");
    expect(source).not.toContain('tui/');
});
