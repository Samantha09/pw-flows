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
