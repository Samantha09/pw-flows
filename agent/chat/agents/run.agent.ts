/**
 * runAgent：执行与修复专员（createReactAgent）。
 * 挂 run_tests / repair_failures、破坏性 ops 与 restart_browser 脚手架（spec §5.2 方案 A）——
 * 破坏性操作天然属于「动被测产品」的执行阶段；确认门已在 runner 层包裹，不受影响。
 */
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { ChatStateAnnotation } from '../state';
import { ChatStateAnnotation as DefaultStateSchema } from '../state';
import { RUN_SYSTEM_PROMPT } from '../system.prompt';

export interface RunAgentDeps {
    model: BaseChatModel;
    tools: StructuredToolInterface[];
    stateSchema?: typeof ChatStateAnnotation;
}

/** 构造执行与修复子 Agent（编译后图，图名 runAgent 供 handoff 显示）。 */
export function buildRunAgent(deps: RunAgentDeps) {
    return createReactAgent({
        llm: deps.model,
        tools: deps.tools,
        prompt: RUN_SYSTEM_PROMPT,
        stateSchema: deps.stateSchema ?? DefaultStateSchema,
        name: 'runAgent',
    });
}
