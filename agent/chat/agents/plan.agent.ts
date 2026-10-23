/**
 * planAgent：规划与编码专员（createReactAgent）。
 * 只挂 plan_tests / generate_code 与只读 ops——只读发现是规划期的输入（spec §5.2 方案 A），
 * 职责单一、上下文不虚高。
 */
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { ChatStateAnnotation } from '../state';
import { ChatStateAnnotation as DefaultStateSchema } from '../state';
import { PLAN_SYSTEM_PROMPT } from '../system.prompt';

export interface PlanAgentDeps {
    model: BaseChatModel;
    tools: StructuredToolInterface[];
    stateSchema?: typeof ChatStateAnnotation;
}

/** 构造规划与编码子 Agent（编译后图，图名 planAgent 供 handoff 显示）。 */
export function buildPlanAgent(deps: PlanAgentDeps) {
    return createReactAgent({
        llm: deps.model,
        tools: deps.tools,
        prompt: PLAN_SYSTEM_PROMPT,
        stateSchema: deps.stateSchema ?? DefaultStateSchema,
        name: 'planAgent',
    });
}
