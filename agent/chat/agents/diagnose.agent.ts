/**
 * diagnoseAgent：问题排查专员（createReactAgent，与 planAgent 同构）。
 * 只挂诊断工具组（读日志/会话状态 + 经 hooks 的修复动作，spec 2026-10-20 diagnoseAgent §2）；
 * 职责单一：排查根因、出诊断报告，不生成测试代码、不改被测产品。
 */
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { ChatStateAnnotation } from '../state';
import { ChatStateAnnotation as DefaultStateSchema } from '../state';
import { DIAGNOSE_SYSTEM_PROMPT } from '../../prompt';

export interface DiagnoseAgentDeps {
    model: BaseChatModel;
    tools: StructuredToolInterface[];
    stateSchema?: typeof ChatStateAnnotation;
}

/** 构造问题排查子 Agent（编译后图，图名 diagnoseAgent 供 handoff 显示）。 */
export function buildDiagnoseAgent(deps: DiagnoseAgentDeps) {
    return createReactAgent({
        llm: deps.model,
        tools: deps.tools,
        prompt: DIAGNOSE_SYSTEM_PROMPT,
        stateSchema: deps.stateSchema ?? DefaultStateSchema,
        name: 'diagnoseAgent',
    });
}
