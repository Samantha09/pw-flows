/**
 * LangChain → StreamFn 适配器。
 * 把 BaseChatModel 的 AIMessageChunk 增量流映射为标杆的 AssistantMessageEvent 协议，
 * 错误一律编码进流（error 事件），绝不外抛——复刻 OpenClaw StreamFn 契约。
 * deepseek 公司网关兼容（sealRequestTail / thinking→reasoning_content）见 ./deepseek-compat.ts。
 */
import {
    AIMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
    type AIMessageChunk,
    type BaseMessage,
} from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import {
    EMPTY_USAGE,
    type AgentMessage,
    type AssistantMessage,
    type ContentBlock,
    type ToolResultMessage,
    type Usage,
} from './message';
import { createAssistantMessageEventStream, type AssistantMessageEvent, type AssistantMessageEventStream } from './stream';

/** 模型引用（对标 OpenClaw Model 的最小子集） */
export interface ModelRef {
    provider: string;
    model: string;
}

/** 发给 LLM 的上下文。tools 为信息性字段：本适配器假设 chatModel 已绑定工具 */
export interface LlmContext {
    systemPrompt?: string;
    messages: AgentMessage[];
    tools: { name: string; description: string }[];
}

export interface StreamFnOptions {
    apiKey?: string;
    signal?: AbortSignal;
}

/** 对标 OpenClaw StreamFn：不得抛错，失败编码进流 */
export type StreamFn = (
    model: ModelRef,
    context: LlmContext,
    options: StreamFnOptions,
) => AssistantMessageEventStream;

/** convertToLlm 的内置实现：AgentMessage → LangChain 消息 */
export function agentMessagesToLangChain(messages: AgentMessage[]): BaseMessage[] {
    return messages.flatMap((message) => {
        if (message.role === 'user') {
            const text = message.content
                .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
                .map((b) => b.text)
                .join('');
            return [new HumanMessage(text)];
        }
        if (message.role === 'assistant') {
            const content = message.content
                .filter((b) => b.type === 'text' || b.type === 'thinking')
                .map((b) =>
                    b.type === 'text'
                        ? { type: 'text' as const, text: b.text }
                        : { type: 'thinking' as const, thinking: b.thinking },
                );
            const toolCalls = message.content
                .filter((b): b is Extract<ContentBlock, { type: 'toolCall' }> => b.type === 'toolCall')
                .map((b) => ({ id: b.id, name: b.name, args: b.arguments }));
            return [new AIMessage({ content, tool_calls: toolCalls })];
        }
        const toolResult = message as ToolResultMessage;
        const text = toolResult.content
            .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
            .map((b) => b.text)
            .join('');
        return [new ToolMessage({ content: text, tool_call_id: toolResult.toolCallId })];
    });
}

/** LangChain usage_metadata → 标杆 Usage */
function usageFromChunk(chunk: AIMessageChunk): Usage {
    const meta = chunk.usage_metadata;
    if (!meta) {
        return { ...EMPTY_USAGE };
    }
    const details = meta.input_token_details ?? { cache_read: 0, cache_creation: 0 };
    return {
        input: meta.input_tokens ?? 0,
        output: meta.output_tokens ?? 0,
        cacheRead: details.cache_read ?? 0,
        cacheWrite: details.cache_creation ?? 0,
        totalTokens: (meta.input_tokens ?? 0) + (meta.output_tokens ?? 0),
    };
}

/** provider 原始停止原因 → 标杆 StopReason */
function stopReasonFromChunk(chunk: AIMessageChunk, hasToolCalls: boolean): AssistantMessage['stopReason'] {
    const raw = (chunk.response_metadata as { stop_reason?: string } | undefined)?.stop_reason;
    switch (raw) {
        case 'tool_use':
            return 'toolUse';
        case 'max_tokens':
            return 'length';
        case 'stop_sequence':
        case 'end_turn':
        case 'pause_turn':
            return 'stop';
        default:
            return hasToolCalls ? 'toolUse' : 'stop';
    }
}

/** 流式聚合器：把 chunk 增量累积为内容块，并记录事件回放所需的索引 */
class ChunkAggregator {
    public content: ContentBlock[] = [];
    /** 打开的文本/思考块索引（块尚未发 *_end） */
    private openTextIndex: number | null = null;
    private openThinkingIndex: number | null = null;
    /** toolCall 累积态：LangChain 的 tool_call_chunks.index → 内容块索引 + 参数文本 */
    private toolAccum = new Map<
        number,
        { id: string; name: string; argsText: string; contentIndex: number; parsed?: Record<string, unknown> }
    >();
    private openToolIndex: number | null = null;

    /** 关闭打开的文本/思考块，返回应补发的结束事件 */
    closeOpenBlocks(): Array<{ type: 'text_end' | 'thinking_end' | 'toolcall_end'; contentIndex: number }> {
        const events: Array<{ type: 'text_end' | 'thinking_end' | 'toolcall_end'; contentIndex: number }> = [];
        if (this.openTextIndex !== null) {
            events.push({ type: 'text_end', contentIndex: this.openTextIndex });
            this.openTextIndex = null;
        }
        if (this.openThinkingIndex !== null) {
            events.push({ type: 'thinking_end', contentIndex: this.openThinkingIndex });
            this.openThinkingIndex = null;
        }
        if (this.openToolIndex !== null) {
            events.push({ type: 'toolcall_end', contentIndex: this.openToolIndex });
            this.openToolIndex = null;
        }
        return events;
    }

    /** 文本增量：追加到打开的文本块或开新块（开新块前补发 thinking_end 关闭思考块） */
    addTextDelta(delta: string): Array<
        Extract<AssistantMessageEvent, { type: 'text_start' | 'text_delta' }> | { type: 'thinking_end'; contentIndex: number }
    > {
        if (this.openTextIndex === null) {
            const events: Array<
                | Extract<AssistantMessageEvent, { type: 'text_start' | 'text_delta' }>
                | { type: 'thinking_end'; contentIndex: number }
            > = [];
            if (this.openThinkingIndex !== null) {
                events.push({ type: 'thinking_end', contentIndex: this.openThinkingIndex });
                this.openThinkingIndex = null;
            }
            this.content.push({ type: 'text', text: delta });
            this.openTextIndex = this.content.length - 1;
            events.push(
                { type: 'text_start', contentIndex: this.openTextIndex },
                { type: 'text_delta', contentIndex: this.openTextIndex, delta },
            );
            return events;
        }
        const block = this.content[this.openTextIndex];
        if (block.type === 'text') {
            block.text += delta;
        }
        return [{ type: 'text_delta', contentIndex: this.openTextIndex, delta }];
    }

    /** 思考块增量（deepseek/anthropic 的 thinking 内容块） */
    addThinkingDelta(delta: string): Array<Extract<AssistantMessageEvent, { type: 'thinking_start' | 'thinking_delta' }>> {
        if (this.openThinkingIndex === null) {
            this.content.push({ type: 'thinking', thinking: delta });
            this.openThinkingIndex = this.content.length - 1;
            return [
                { type: 'thinking_start', contentIndex: this.openThinkingIndex },
                { type: 'thinking_delta', contentIndex: this.openThinkingIndex, delta },
            ];
        }
        const block = this.content[this.openThinkingIndex];
        if (block.type === 'thinking') {
            block.thinking += delta;
        }
        return [{ type: 'thinking_delta', contentIndex: this.openThinkingIndex, delta }];
    }

    /** 工具调用分片：按 LangChain index 聚合，块位置 = 内容数组中的实际索引 */
    addToolCallChunk(tc: {
        index?: number;
        id?: string;
        name?: string;
        args?: string;
    }): Array<
        | { type: 'toolcall_start'; contentIndex: number; toolCallId: string; toolCallName: string }
        | { type: 'toolcall_delta'; contentIndex: number; delta: string }
        | { type: 'toolcall_end'; contentIndex: number }
        | { type: 'text_end'; contentIndex: number }
        | { type: 'thinking_end'; contentIndex: number }
    > {
        const tcIndex = tc.index ?? 0;
        const events: Array<
            | { type: 'toolcall_start'; contentIndex: number; toolCallId: string; toolCallName: string }
            | { type: 'toolcall_delta'; contentIndex: number; delta: string }
            | { type: 'toolcall_end'; contentIndex: number }
            | { type: 'text_end'; contentIndex: number }
            | { type: 'thinking_end'; contentIndex: number }
        > = [];
        let accum = this.toolAccum.get(tcIndex);
        if (!accum) {
            // 新工具调用：先关闭打开的文本/思考块，再开新块
            for (const e of this.closeOpenBlocks()) {
                events.push(e);
            }
            accum = { id: tc.id ?? '', name: tc.name ?? '', argsText: '', contentIndex: this.content.length };
            this.toolAccum.set(tcIndex, accum);
            this.content.push({ type: 'toolCall', id: accum.id, name: accum.name, arguments: {} });
            this.openToolIndex = accum.contentIndex;
            events.push({
                type: 'toolcall_start',
                contentIndex: accum.contentIndex,
                toolCallId: accum.id,
                toolCallName: accum.name,
            });
        } else if (tc.name) {
            accum.name = tc.name;
        }
        if (tc.id && !accum.id) {
            accum.id = tc.id;
        }
        const delta = tc.args ?? '';
        accum.argsText += delta;
        // contentIndex 取所属累积器的内容块索引：交错分片时也不会指错块
        events.push({ type: 'toolcall_delta', contentIndex: accum.contentIndex, delta });
        return events;
    }

    /** 流收束：补结束事件并把累积的参数文本解析为 arguments 对象 */
    finalize(): { events: Array<{ type: 'text_end' | 'thinking_end' | 'toolcall_end'; contentIndex: number }>; argumentsParseError?: Error } {
        const events = this.closeOpenBlocks();
        let argumentsParseError: Error | undefined;
        for (const accum of this.toolAccum.values()) {
            try {
                accum.parsed = JSON.parse(accum.argsText || '{}');
            } catch {
                argumentsParseError = new Error(`工具参数 JSON 解析失败: ${accum.argsText}`);
            }
        }
        // 按累积器记录的内容块索引直取归属（同名调用也不会错配）
        for (const accum of this.toolAccum.values()) {
            const block = this.content[accum.contentIndex];
            if (block?.type === 'toolCall') {
                block.arguments = accum.parsed ?? {};
            }
        }
        return { events, argumentsParseError };
    }
}

/** 把 BaseChatModel 包装为标杆 StreamFn */
export function streamWithLangChain(chatModel: BaseChatModel): StreamFn {
    return (model, context, options) => {
        const stream = createAssistantMessageEventStream();
        void (async () => {
            const aggregator = new ChunkAggregator();
            const base: Omit<AssistantMessage, 'content' | 'stopReason' | 'usage'> = {
                role: 'assistant',
                provider: model.provider,
                model: model.model,
                timestamp: Date.now(),
            };
            try {
                const langChainMessages: BaseMessage[] = [
                    ...(context.systemPrompt ? [new SystemMessage(context.systemPrompt)] : []),
                    ...agentMessagesToLangChain(context.messages),
                ];
                const iterable = await chatModel.stream(langChainMessages, { signal: options.signal });
                let started = false;
                let lastChunk: AIMessageChunk | undefined;
                for await (const chunk of iterable) {
                    lastChunk = chunk as AIMessageChunk;
                    if (!started) {
                        started = true;
                        stream.push({ type: 'start', partial: { ...base, content: [], stopReason: 'stop', usage: { ...EMPTY_USAGE } } });
                    }
                    // 内容块：字符串或块数组（thinking 块）
                    if (typeof chunk.content === 'string') {
                        if (chunk.content) {
                            for (const e of aggregator.addTextDelta(chunk.content)) stream.push(e);
                        }
                    } else {
                        for (const block of chunk.content) {
                            if (block.type === 'text' && block.text) {
                                for (const e of aggregator.addTextDelta(block.text)) stream.push(e);
                            } else if (block.type === 'thinking' && block.thinking) {
                                for (const e of aggregator.addThinkingDelta(block.thinking)) stream.push(e);
                            }
                        }
                    }
                    for (const tc of chunk.tool_call_chunks ?? []) {
                        for (const e of aggregator.addToolCallChunk(tc)) stream.push(e);
                    }
                }
                if (!started) {
                    // 模型未产出任何 chunk：按空文本定稿，保持事件序列完整
                    stream.push({ type: 'start', partial: { ...base, content: [], stopReason: 'stop', usage: { ...EMPTY_USAGE } } });
                }
                const { events, argumentsParseError } = aggregator.finalize();
                for (const e of events) stream.push(e);
                if (argumentsParseError) {
                    throw argumentsParseError;
                }
                const hasToolCalls = aggregator.content.some((b) => b.type === 'toolCall');
                const final: AssistantMessage = {
                    ...base,
                    content: aggregator.content,
                    usage: lastChunk ? usageFromChunk(lastChunk) : { ...EMPTY_USAGE },
                    stopReason: lastChunk ? stopReasonFromChunk(lastChunk, hasToolCalls) : hasToolCalls ? 'toolUse' : 'stop',
                };
                stream.push({ type: 'done', message: final });
            } catch (error) {
                stream.push({ type: 'error', error: error instanceof Error ? error : new Error(String(error)) });
            }
        })();
        return stream;
    };
}
