/**
 * MockChatModel：对话图与流程节点单测用的脚本化 BaseChatModel 替身。
 * 按顺序消费预设「轮次」，每轮产出带可选 tool_calls 的 AIMessage；
 * 取代早期自研脚本化 Provider，不依赖真实网络。
 */
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { BaseChatModelParams } from '@langchain/core/language_models/chat_models';
import type { ChatResult } from '@langchain/core/outputs';
import { ChatGenerationChunk } from '@langchain/core/outputs';
import { AIMessage, AIMessageChunk } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import type { MessageContentComplex } from '@langchain/core/messages';

/** 单轮脚本：文本 + 可选工具调用；blocks 用于模拟 deepseek 等返回的 content block 数组（如 thinking+text）。 */
export interface MockTurn {
    text?: string;
    toolCalls?: { id: string; name: string; args?: Record<string, unknown> }[];
    blocks?: MessageContentComplex[];
}

/** 函数式响应：按收到的消息推导本轮内容。 */
export type MockResponder = (messages: BaseMessage[]) => string | MockTurn;

export type MockResponse = string | MockResponder | MockTurn[];

export class MockChatModel extends BaseChatModel {
    private readonly turns: MockTurn[];
    private readonly responder?: MockResponder;
    /** 每次调用的入参，便于断言 */
    readonly calls: BaseMessage[][] = [];

    constructor(response: MockResponse, fields?: BaseChatModelParams) {
        super(fields ?? {});
        if (typeof response === 'string') {
            this.turns = [{ text: response }];
        } else if (typeof response === 'function') {
            this.turns = [];
            this.responder = response;
        } else {
            this.turns = response;
        }
    }

    _llmType(): string {
        return 'mock-chat-model';
    }

    /** createReactAgent 会调用 bindTools（_shouldBindTools 对普通模型返回 true），返回自身即可。 */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    override bindTools(_tools: any): any {
        return this;
    }

    async _generate(messages: BaseMessage[]): Promise<ChatResult> {
        this.calls.push(messages);
        const turn = this.resolveTurn(messages);
        const message = new AIMessage({
            content: turn.blocks ?? turn.text ?? '',
            tool_calls: (turn.toolCalls ?? []).map((tc) => ({
                id: tc.id,
                name: tc.name,
                args: tc.args ?? {},
                type: 'tool_call' as const,
            })),
        });
        return { generations: [{ message, text: turn.text ?? '' }] };
    }

    /** 流式：与 _generate 共用脚本队列。文本均分两 chunk 吐出（模拟真实流式粒度），tool_calls 单 chunk 携带。 */
    override async *_streamResponseChunks(
        messages: BaseMessage[]
    ): AsyncGenerator<ChatGenerationChunk> {
        this.calls.push(messages);
        const turn = this.resolveTurn(messages);
        // blocks 场景（deepseek thinking+text）：整组单 chunk 吐出，text 取 text 块拼接
        if (turn.blocks) {
            const text = turn.blocks
                .filter((b): b is { type: 'text'; text: string } => b.type === 'text' && typeof b.text === 'string')
                .map((b) => b.text)
                .join('');
            yield new ChatGenerationChunk({ message: new AIMessageChunk({ content: turn.blocks }), text });
            return;
        }
        const text = turn.text ?? '';
        const half = Math.ceil(text.length / 2);
        for (const piece of [text.slice(0, half), text.slice(half)]) {
            if (!piece) continue;
            yield new ChatGenerationChunk({ message: new AIMessageChunk({ content: piece }), text: piece });
        }
        for (const tc of turn.toolCalls ?? []) {
            yield new ChatGenerationChunk({
                message: new AIMessageChunk({
                    content: '',
                    tool_call_chunks: [
                        { id: tc.id, name: tc.name, args: JSON.stringify(tc.args ?? {}), type: 'tool_call_chunk' },
                    ],
                }),
                text: '',
            });
        }
        // 队列耗尽等空轮也必须吐一块：core 的 invoke 经 _streamResponseChunks 聚合，
        // 零 chunk 会抛「Received empty response」（行为回归保护）。
        if (!text && (turn.toolCalls ?? []).length === 0) {
            yield new ChatGenerationChunk({ message: new AIMessageChunk({ content: '' }), text: '' });
        }
    }

    /** 从脚本队列或函数式响应解析本轮（invoke 与 stream 共用，保证两者消费同一序列）。 */
    private resolveTurn(messages: BaseMessage[]): MockTurn {
        const raw: string | MockTurn = this.responder
            ? this.responder(messages)
            : this.turns.shift() ?? { text: '' };
        return typeof raw === 'string' ? { text: raw } : raw;
    }
}
