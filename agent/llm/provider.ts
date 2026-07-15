export interface Message {
    role: 'user' | 'assistant';
    content: string;
}

export interface Tool {
    name: string;
    description: string;
    inputSchema: unknown;
}

export interface ToolCall {
    name: string;
    arguments: Record<string, unknown>;
}

export interface LLMProvider {
    chat(messages: Message[], options?: { temperature?: number; maxTokens?: number }): Promise<string>;
    chatWithTools(
        messages: Message[],
        tools: Tool[],
        options?: { temperature?: number; maxTokens?: number }
    ): Promise<ToolCall[]>;
}
