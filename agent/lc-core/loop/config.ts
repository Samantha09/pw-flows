/**
 * AgentLoopConfig——对标 OpenClaw agent-core 的 loop 配置契约。
 * 核心范式：loop 不内置业务逻辑，全靠 hook 注入。
 */
import type { z } from 'zod';
import type { AgentMessage, AssistantMessage, ContentBlock, ToolResultMessage } from '../llm/message';
import type { StreamFn } from '../llm/adapter';

/** 模型引用 */
export interface ModelRef {
    provider: string;
    model: string;
}

/**
 * 工具描述：langchain 零件（zod schema）+ 标杆的执行契约（risk/execute 返回内容块）。
 * 注：原计划放 tools/tool.ts，因 loop 的 AgentContext 依赖它而前移至此处（ledger 有记录）。
 */
export interface AgentToolLike {
    name: string;
    description: string;
    schema: z.ZodType;
    execute: (args: unknown, ctx: { signal?: AbortSignal }) => Promise<ContentBlock[]>;
    risk: 'read' | 'write';
}

/** loop 上下文 */
export interface AgentContext {
    systemPrompt?: string;
    messages: AgentMessage[];
    tools: AgentToolLike[];
}

export type ToolExecutionMode = 'sequential' | 'parallel';

/** assistant 消息里的 toolCall 块 */
export type ToolCallBlock = Extract<AssistantMessage['content'][number], { type: 'toolCall' }>;

/** beforeToolCall 的返回：block 即阻断（权限挂点） */
export interface BeforeToolCallResult {
    block?: boolean;
    reason?: string;
}

/** afterToolCall 的返回：逐字段覆盖，无深合并 */
export interface AfterToolCallResult {
    content?: ContentBlock[];
    isError?: boolean;
    /** 本批次全部工具结果都置 true 才提前终止内层循环 */
    terminate?: boolean;
}

export interface BeforeToolCallContext {
    assistantMessage: AssistantMessage;
    toolCall: ToolCallBlock;
    args: unknown;
    context: AgentContext;
}

export interface AfterToolCallContext extends BeforeToolCallContext {
    result: ToolResultMessage;
    isError: boolean;
}

export interface ShouldStopAfterTurnContext {
    message: AssistantMessage;
    toolResults: ToolResultMessage[];
    context: AgentContext;
    newMessages: AgentMessage[];
}

export interface AgentLoopTurnUpdate {
    context?: AgentContext;
    model?: ModelRef;
}

/** AgentLoopConfig 的 hook 全集（convertToLlm 有内置 LangChain 实现，可 override） */
export interface AgentLoopConfig {
    model: ModelRef;
    /**
     * 实际发起 LLM 请求的流函数（契约见 adapter.ts：错误编码进流，不外抛）。
     * 标杆通过 runtime deps 注入，复刻版直接挂 config；缺失时 loop 启动即抛中文错误。
     */
    streamFn?: StreamFn;
    /**
     * AgentMessage[] → 发送给 LLM 的消息。内置实现为 LangChain 映射（adapter.ts），
     * 契约复刻标杆：不得抛错，UI 类消息在此滤掉。
     */
    convertToLlm?: (messages: AgentMessage[]) => unknown[] | Promise<unknown[]>;
    /** 发请求前的上下文变换（裁剪/注入），不得抛错 */
    transformContext?: (messages: AgentMessage[], signal?: AbortSignal) => Promise<AgentMessage[]>;
    toolExecution?: ToolExecutionMode;
    beforeToolCall?: (ctx: BeforeToolCallContext) => Promise<BeforeToolCallResult | void> | BeforeToolCallResult | void;
    afterToolCall?: (ctx: AfterToolCallContext) => Promise<AfterToolCallResult | void> | AfterToolCallResult | void;
    shouldStopAfterTurn?: (ctx: ShouldStopAfterTurnContext) => Promise<boolean> | boolean;
    prepareNextTurn?: (ctx: ShouldStopAfterTurnContext) => Promise<AgentLoopTurnUpdate | void> | AgentLoopTurnUpdate | void;
    /** turn 内注入的排队用户消息（如用户中途输入） */
    getSteeringMessages?: () => Promise<AgentMessage[]> | AgentMessage[];
    /** turn 结束后注入的跟进消息（触发外层循环续跑） */
    getFollowUpMessages?: () => Promise<AgentMessage[]> | AgentMessage[];
}

/** 带默认值的最小配置工厂 */
export function createLoopConfig(config: AgentLoopConfig): Required<Pick<AgentLoopConfig, 'toolExecution'>> & AgentLoopConfig {
    return { toolExecution: 'sequential', ...config };
}

/** StreamFn 的引用重导出（loop 消费契约） */
export type { StreamFn };
