/**
 * TestRunner 节点：对最新生成的 spec 先预检、再跑真实 playwright（或注入的执行器）。
 * 结果追加进 testResults（保留最近 5 条）；跑测通过时清空 pendingFixes。
 */
import type { RunnableConfig } from '@langchain/core/runnables';
import type { AgentState, TestResult } from '../state';
import { AgentLogger } from '../utils/logger';
import { createPlaywrightRunner, type AgentRunner } from '../utils/agent-test-runner';
import { preflightGeneratedFiles } from '../utils/preflight';

const MAX_STORED_RESULTS = 5;

function appendCapped(list: TestResult[], item: TestResult): TestResult[] {
    return [...list, item].slice(-MAX_STORED_RESULTS);
}

export function testRunnerRouter(state: AgentState): 'Supervisor' | 'Debugger' {
    const last = state.testResults[state.testResults.length - 1];
    return last && !last.success ? 'Debugger' : 'Supervisor';
}

export async function testRunnerNode(state: AgentState, config?: RunnableConfig): Promise<Partial<AgentState>> {
    const outputRoot = (config?.configurable?.outputRoot as string | undefined) ?? process.cwd();
    const logger = (config?.configurable?.logger as AgentLogger | undefined) ?? new AgentLogger(outputRoot);
    const runner = (config?.configurable?.runner as AgentRunner | undefined) ?? createPlaywrightRunner();

    const spec = state.generatedSpecs[state.generatedSpecs.length - 1];
    if (!spec) {
        logger.log('TestRunner：没有可执行的 spec，跳过');
        return {};
    }

    // 预检：语法 + 相对导入（只报告不修复）
    const files = [...state.generatedRoutes.slice(-1), spec];
    const pre = preflightGeneratedFiles(files, { root: outputRoot });
    if (!pre.ok) {
        logger.log(`TestRunner：预检发现 ${pre.failures.length} 个问题，跳过真实跑测`);
        const result: TestResult = {
            success: false,
            stage: 'compile',
            stdout: '',
            stderr: pre.failures.map((f) => `${f.title}: ${f.message}`).join('\n'),
            exitCode: 1,
            failures: pre.failures,
            specPath: spec.filePath,
            durationMs: 0,
        };
        return { testResults: appendCapped(state.testResults, result) };
    }

    logger.log(`TestRunner：执行 spec ${spec.filePath}`);
    const result = await runner.run(spec.filePath, { cwd: outputRoot });
    logger.log(`TestRunner：${result.success ? '通过' : '失败'}（${Math.round(result.durationMs)}ms）`);

    const patch: Partial<AgentState> = { testResults: appendCapped(state.testResults, result) };
    if (result.success) {
        // 一次通过即代表无待修项，清空避免「通过后又修复」的死循环
        patch.pendingFixes = [];
    }
    return patch;
}
