/**
 * MockChatModel——测试专用的脚本化假模型（extends BaseChatModel）。
 * 按队列消费脚本：每次 stream/invoke 取下一份脚本，产出预定 chunk 序列，
 * 可模拟流中途抛错、携带 usage/stopReason 元数据。用于不触网驱动 agent-loop 全路径测试。
 */
import { AIMessageChunk, BaseMessage, type BaseMessageLike } from '@langchain/core/messages';
import { coerceMessageLikeToMessage } from '@langchain/core/messages';
import { BaseChatModel, type BaseChatModelCallOptions } from '@langchain/core/language_models/chat_models';
import type { CallbackManagerForLLMRun } from '@langchain/core/callbacks/manager';
import type { ChatResult } from '@langchain/core/outputs';
import type { BaseLanguageModelInput } from '@langchain/core/language_models/base';

/** 单个 chunk 的脚本描述：文本增量 / 思考块 / 工具调用分片 */
export type MockChunk =
    | { text: string }
    | { thinking: string }
    | { toolCall: { index?: number; id?: string; name?: string; args?: string } };

/** usage 元数据（挂在脚本级，注入最后一个 chunk 的 usage_metadata） */
export interface MockUsage {
    input: number;
    output: number;
    cacheRead?: number;
    cacheWrite?: number;
}

/** 一次调用的脚本：按序产出的 chunk 列表 + 可选的中途抛错与元数据 */
export interface MockScript {
    chunks: MockChunk[];
    error?: Error;
    usage?: MockUsage;
    /** provider 原始停止原因（如 anthropic 的 end_turn / tool_use / max_tokens） */
    stopReason?: string;
}

/** 把统一输入（字符串/消息-like 数组）规整为 BaseMessage[] */
function toMessages(input: BaseLanguageModelInput): BaseMessage[] {
    if (typeof input === 'string') {
        return [coerceMessageLikeToMessage(input)];
    }
    return (input as BaseMessageLike[]).map((m) => coerceMessageLikeToMessage(m));
}

export class MockChatModel extends BaseChatModel {
    private scripts: MockScript[];
    /** 已消费的脚本数（测试可断言消费顺序） */
    public consumedCount = 0;
    /** 最近一次调用的规整后入参（测试可断言适配器的消息映射） */
    public lastInput?: BaseMessage[];

    constructor(scripts: MockScript[]) {
        super({});
        this.scripts = [...scripts];
    }

    _llmType(): string {
        return 'mock';
    }

    /** 取下一份脚本；耗尽即测试逻辑错误，fail-loud */
    private nextScript(): MockScript {
        const script = this.scripts[this.consumedCount];
        if (!script) {
            throw new Error(`MockChatModel 脚本已耗尽（第 ${this.consumedCount + 1} 次调用无对应脚本）`);
        }
        this.consumedCount += 1;
        return script;
    }

    /** chunk 脚本 → AIMessageChunk */
    private toChunk(chunk: MockChunk): AIMessageChunk {
        if ('text' in chunk) {
            return new AIMessageChunk({ content: chunk.text });
        }
        if ('thinking' in chunk) {
            return new AIMessageChunk({ content: [{ type: 'thinking', thinking: chunk.thinking, index: 0 }] });
        }
        return new AIMessageChunk({
            content: '',
            tool_call_chunks: [chunk.toolCall],
        });
    }

    /** 脚本级元数据注入最后一个 chunk（usage_metadata / response_metadata） */
    private withScriptMeta(chunk: AIMessageChunk, script: MockScript, isLast: boolean): AIMessageChunk {
        if (!isLast) {
            return chunk;
        }
        if (script.usage) {
            chunk.usage_metadata = {
                input_tokens: script.usage.input,
                output_tokens: script.usage.output,
                total_tokens: script.usage.input + script.usage.output,
                input_token_details: {
                    cache_read: script.usage.cacheRead ?? 0,
                    cache_creation: script.usage.cacheWrite ?? 0,
                },
            };
        }
        if (script.stopReason) {
            chunk.response_metadata = { ...chunk.response_metadata, stop_reason: script.stopReason };
        }
        return chunk;
    }

    /** 流式路径：按脚本逐 chunk 产出，可选中途抛错 */
    override async *_streamIterator(
        input: BaseLanguageModelInput,
        _options?: BaseChatModelCallOptions,
    ): AsyncGenerator<AIMessageChunk> {
        this.lastInput = toMessages(input); // 记录规整后的入参
        const script = this.nextScript();
        script.chunks.forEach(() => undefined);
        for (let i = 0; i < script.chunks.length; i++) {
            yield this.withScriptMeta(this.toChunk(script.chunks[i]), script, i === script.chunks.length - 1);
        }
        if (script.error) {
            throw script.error;
        }
    }

    /** 非流式路径：聚合同一份脚本的定稿消息 */
    async _generate(
        messages: BaseMessage[],
        _options: this['ParsedCallOptions'],
        _runManager?: CallbackManagerForLLMRun,
    ): Promise<ChatResult> {
        this.lastInput = messages;
        const script = this.nextScript();
        let merged = new AIMessageChunk({ content: '' });
        for (let i = 0; i < script.chunks.length; i++) {
            const chunk = this.withScriptMeta(this.toChunk(script.chunks[i]), script, i === script.chunks.length - 1);
            merged = merged.concat(chunk);
        }
        if (script.error) {
            throw script.error;
        }
        return {
            generations: [{ text: '', message: merged }],
        };
    }
}
