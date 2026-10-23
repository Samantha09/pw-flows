/**
 * Agent 消息类型——对标 OpenClaw llm-core types.ts 的 Message 家族。
 * 关键设计：assistant 消息的 content 是块数组（文本/思考/工具调用），
 * 流式协议按块索引回放增量；工具结果独立成消息，不回填进 assistant content。
 */

/** assistant 消息的内容块：文本 / 思考 / 工具调用 */
export type ContentBlock =
    | { type: 'text'; text: string }
    | { type: 'thinking'; thinking: string }
    | { type: 'toolCall'; id: string; name: string; arguments: Record<string, unknown> };

/** token 用量（成本核算与上下文压缩的依据） */
export interface Usage {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    totalTokens: number;
}

/**
 * 停止原因。错误与中止也是正常的停止原因——
 * 调用方读 errorMessage 即可，这是「错误不外抛」范式的类型基础。
 */
export type StopReason = 'stop' | 'length' | 'toolUse' | 'error' | 'aborted';

export interface UserMessage {
    role: 'user';
    content: ContentBlock[];
    timestamp: number;
}

export interface AssistantMessage {
    role: 'assistant';
    content: ContentBlock[];
    provider: string;
    model: string;
    usage: Usage;
    stopReason: StopReason;
    /** stopReason 为 error/aborted 时的结构化错误载体 */
    errorMessage?: string;
    timestamp: number;
}

export interface ToolResultMessage {
    role: 'toolResult';
    /** 对应的 toolCall.id，LLM 靠它把结果挂回调用点 */
    toolCallId: string;
    toolName: string;
    content: ContentBlock[];
    isError: boolean;
    timestamp: number;
}

export type AgentMessage = UserMessage | AssistantMessage | ToolResultMessage;

/** 零用量占位（失败/中止兜底消息用） */
export const EMPTY_USAGE: Usage = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
};

/** 构造用户文本消息 */
export function userText(text: string): UserMessage {
    return { role: 'user', content: [{ type: 'text', text }], timestamp: Date.now() };
}

/** 构造工具结果消息 */
export function toolResult(
    toolCallId: string,
    toolName: string,
    text: string,
    isError = false,
): ToolResultMessage {
    return {
        role: 'toolResult',
        toolCallId,
        toolName,
        content: [{ type: 'text', text }],
        isError,
        timestamp: Date.now(),
    };
}
