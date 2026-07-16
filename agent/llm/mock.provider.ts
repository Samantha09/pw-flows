/**
 * 确定性 Mock LLM Provider，用于单元测试。
 * 可返回固定字符串，也可根据消息列表动态生成响应。
 */
import type { LLMProvider, Message, ToolCall } from './provider';

export class MockLLMProvider implements LLMProvider {
    constructor(
        private readonly response: string | ((messages: Message[]) => string)
    ) {}

    async chat(messages: Message[]): Promise<string> {
        return typeof this.response === 'function' ? this.response(messages) : this.response;
    }

    async chatWithTools(): Promise<ToolCall[]> {
        return [];
    }
}
