/**
 * TestPlanner 节点：根据用户目标、站点地图、可用 page/ops，生成结构化测试计划。
 * 不操作浏览器，只调用 LLM 做推理。
 */
import type { RunnableConfig } from '@langchain/core/runnables';
import { HumanMessage } from '@langchain/core/messages';
import { z } from 'zod';
import type { AgentState, TestPlan } from '../state';
import { buildTestPlannerPrompt } from '../prompt/nodes/test-planner.prompt';
import { extractJson } from '../utils/prompts';
import { AgentLogger } from '../utils/logger';
import { resolveNodeModel } from '../llm/chat-model';

const planStepSchema = z.object({
    actor: z.enum(['page', 'ops', 'assertion', 'traffic']),
    target: z.string(),
    action: z.string(),
    args: z.record(z.unknown()),
    reason: z.string(),
});

const testPlanSchema = z.object({
    steps: z.array(planStepSchema),
});

export async function testPlannerNode(state: AgentState, config?: RunnableConfig): Promise<Partial<AgentState>> {
    const model = resolveNodeModel(config, 4096);
    const logger = (config?.configurable?.logger as AgentLogger | undefined) ?? new AgentLogger();

    logger.log(`TestPlanner：根据目标「${state.goal}」生成测试计划`);
    const prompt = buildTestPlannerPrompt(state);
    const message = await model.invoke([new HumanMessage(prompt)]);
    const raw = String(message.text);
    const parsed = extractJson<unknown>(raw);
    const plan = testPlanSchema.parse(parsed);
    logger.log(`TestPlanner：生成 ${plan.steps.length} 个步骤`);
    return { currentPlan: plan as TestPlan };
}
