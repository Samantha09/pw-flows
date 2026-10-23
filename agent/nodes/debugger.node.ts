/**
 * Debugger 节点：读末条失败 TestResult 与当前失败代码，产出 PendingFix[]（整轮【替换】）。
 * 达自修复上限时清空 pendingFixes 并写失败 finalReport，令 Supervisor 走 END。
 */
import type { RunnableConfig } from '@langchain/core/runnables';
import { HumanMessage } from '@langchain/core/messages';
import { z } from 'zod';
import type { AgentState, PendingFix } from '../state';
import { buildDebuggerPrompt } from '../prompt/nodes/debugger.prompt';
import { extractJson } from '../utils/prompts';
import { AgentLogger } from '../utils/logger';
import { resolveNodeModel } from '../llm/chat-model';

const pendingFixSchema = z.object({
    filePath: z.string(),
    type: z.enum(['selector', 'wait', 'step', 'newPage', 'config']),
    description: z.string(),
    suggestedPatch: z.string(),
});
const pendingFixListSchema = z.array(pendingFixSchema);

/** 达上限时的失败报告。 */
export function buildFailureReport(state: AgentState): string {
    const last = state.testResults[state.testResults.length - 1];
    return [
        `目标：${state.goal}`,
        `结果：未通过（自修复轮次已达上限 ${state.maxIterations}）`,
        `末次阶段：${last?.stage ?? 'unknown'}`,
        `失败项数：${last?.failures.length ?? 0}`,
        `生成路线：${state.generatedRoutes.length} 条`,
        `生成用例：${state.generatedSpecs.length} 个`,
    ].join('\n');
}

export async function debuggerNode(state: AgentState, config?: RunnableConfig): Promise<Partial<AgentState>> {
    const model = resolveNodeModel(config, 4096);
    const outputRoot = (config?.configurable?.outputRoot as string | undefined) ?? process.cwd();
    const logger = (config?.configurable?.logger as AgentLogger | undefined) ?? new AgentLogger(outputRoot);

    const nextIteration = state.iteration + 1;
    if (nextIteration > state.maxIterations) {
        logger.log(`Debugger：已达自修复上限 ${state.maxIterations}，输出失败报告`);
        return { pendingFixes: [], iteration: nextIteration, finalReport: buildFailureReport(state) };
    }

    logger.log(`Debugger：分析失败并产出待修项（第 ${nextIteration} 轮）`);
    const prompt = buildDebuggerPrompt(state);
    const message = await model.invoke([new HumanMessage(prompt)]);
    const raw = String(message.text);
    const fixes = pendingFixListSchema.parse(extractJson<unknown>(raw)) as PendingFix[];
    logger.log(`Debugger：产出 ${fixes.length} 个待修项`);
    return { pendingFixes: fixes, iteration: nextIteration };
}
