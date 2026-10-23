/**
 * supervisor 组装：explore 节点覆盖提取 + worker 全量共享挂载 + createSupervisor 顶层编排。
 * 工具全局可见（spec 2026-10-22）：plan/run/diagnose 持有同一套全量工具，路由只影响效率不影响能力。
 * 主管只做「派发给谁」，不亲自调业务工具；子 Agent 间经框架 handoff 工具串行移交。
 */
import { createSupervisor } from '@langchain/langgraph-supervisor';
import { MemorySaver } from '@langchain/langgraph';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { AgentState } from '../../state';
import type { AgentLogger } from '../../utils/logger';
import type { PageHolder } from '../browser-session';
import { ChatStateAnnotation } from '../state';
import type { ChatStateAnnotation as ChatStateAnnotationType } from '../state';
import { SUPERVISOR_SYSTEM_PROMPT } from '../system.prompt';
import type { UiEvent } from '../events';
import { buildExploreAgent } from './explore.agent';
import type { ExploreAgentDeps, ExploreNodeName } from './explore.agent';
import { buildDiagnoseAgent } from './diagnose.agent';
import { buildPlanAgent } from './plan.agent';
import { buildRunAgent } from './run.agent';

export const EXPLORE_CAPABILITY_NAMES = new Set(['explore_sitemap', 'scout', 'mine_page']);

export interface ToolGroups {
    /** exploreAgent 是确定性 StateGraph，能力以节点覆盖形式注入（此映射保持不变）。 */
    exploreOverrides: Map<ExploreNodeName, StructuredToolInterface>;
}

/**
 * 按名提取 exploreAgent 的节点覆盖映射（explore 能力是节点式注入，机制特殊，保持不变）。
 * 其余工具不再排他分组：工具全局可见后（spec 2026-10-22），plan/run/diagnose 三个 ReAct
 * worker 共享同一份全量工具集（selectWorkerTools），此处不再 fail-fast 抛「无法分类」——
 * 漏登记的工具会被静默全局挂载，但确认门仍在 runner 层统一套过，破坏性调用不会绕过审批。
 */
export function partitionTools(tools: StructuredToolInterface[]): ToolGroups {
    const groups: ToolGroups = { exploreOverrides: new Map() };
    for (const t of tools) {
        if (EXPLORE_CAPABILITY_NAMES.has(t.name)) {
            groups.exploreOverrides.set(t.name as ExploreNodeName, t);
        }
    }
    return groups;
}

/**
 * worker 全量工具集：除 explore 节点覆盖外的全部工具。
 * 三个子 Agent 共享同一数组引用（结构化工具实例无内部可变状态，串行移交下共享安全）。
 */
export function selectWorkerTools(tools: StructuredToolInterface[]): StructuredToolInterface[] {
    return tools.filter((t) => !EXPLORE_CAPABILITY_NAMES.has(t.name));
}

export interface BuildAgentGraphDeps {
    model: BaseChatModel;
    /** 全部已套确认门的工具（runner 层 wrapWithConfirmGate 的产物），按名分组到三个子 Agent。 */
    tools: StructuredToolInterface[];
    stateSchema?: typeof ChatStateAnnotationType;
    /** ChatRunner 持有的领域状态：exploreAgent 节点 patch 经此回写。 */
    sharedState: AgentState;
    page: PageHolder;
    outputRoot?: string;
    logger?: AgentLogger;
    checkpointer?: BaseCheckpointSaver;
    /** 额外注入的探索节点覆盖（单测 stub 节点用），优先于按名分组结果。 */
    nodeOverrides?: ExploreAgentDeps['nodeOverrides'];
    /** 事件透出：exploreAgent 分支任务事件的出口（runner 的 EventBus 经此注入，spec 2026-10-21 §4.1）。 */
    onEvent?: (e: UiEvent) => void;
}

/** 组装 supervisor 顶层图并编译（checkpointer 只在顶层传入，spec §2.1 事实 4）。 */
export function buildAgentGraph(deps: BuildAgentGraphDeps) {
    const stateSchema = deps.stateSchema ?? ChatStateAnnotation;
    const groups = partitionTools(deps.tools);
    // 工具全局可见（spec 2026-10-22）：三个 ReAct worker 共享全量非 explore 工具，
    // 路由只影响效率不影响能力；确认门已在 runner 层统一套过。
    const workerTools = selectWorkerTools(deps.tools);
    const mergedOverrides: ExploreAgentDeps['nodeOverrides'] = { ...deps.nodeOverrides };
    for (const [name, tool] of groups.exploreOverrides) mergedOverrides[name] = tool;

    const exploreAgent = buildExploreAgent({
        stateSchema,
        sharedState: deps.sharedState,
        page: deps.page,
        model: deps.model,
        outputRoot: deps.outputRoot,
        logger: deps.logger,
        nodeOverrides: mergedOverrides,
        onEvent: deps.onEvent,
    });
    const planAgent = buildPlanAgent({ model: deps.model, tools: workerTools, stateSchema });
    const runAgent = buildRunAgent({ model: deps.model, tools: workerTools, stateSchema });
    const diagnoseAgent = buildDiagnoseAgent({ model: deps.model, tools: workerTools, stateSchema });

    return createSupervisor({
        agents: [exploreAgent, planAgent, runAgent, diagnoseAgent],
        llm: deps.model,
        stateSchema,
        prompt: SUPERVISOR_SYSTEM_PROMPT,
        supervisorName: 'supervisor',
    }).compile({ checkpointer: deps.checkpointer ?? new MemorySaver() });
}
