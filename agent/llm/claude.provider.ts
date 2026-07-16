/**
 * Claude API 实现的 LLM Provider。
 * 默认读取环境变量 ANTHROPIC_API_KEY 和 AGENT_LLM_MODEL。
 */
import Anthropic from '@anthropic-ai/sdk';
import type { LLMProvider, Message, Tool, ToolCall } from './provider';

export class ClaudeProvider implements LLMProvider {
    private readonly client: Anthropic;
    private readonly model: string;

    constructor(options?: { apiKey?: string; model?: string }) {
        const apiKey = options?.apiKey ?? process.env.ANTHROPIC_API_KEY;
        if (!apiKey) {
            throw new Error('ANTHROPIC_API_KEY is not set');
        }
        this.client = new Anthropic({ apiKey });
        this.model = options?.model ?? process.env.AGENT_LLM_MODEL ?? 'claude-3-5-sonnet-20241022';
    }

    async chat(messages: Message[], options?: { temperature?: number; maxTokens?: number }) {
        const response = await this.client.messages.create({
            model: this.model,
            max_tokens: options?.maxTokens ?? 4096,
            temperature: options?.temperature ?? 0,
            messages: messages.map((m) => ({ role: m.role, content: m.content })),
        });
        const textBlock = response.content.find((c) => c.type === 'text');
        if (!textBlock || textBlock.type !== 'text') {
            throw new Error('LLM response did not contain a text block');
        }
        return textBlock.text;
    }

    async chatWithTools(
        messages: Message[],
        tools: Tool[],
        options?: { temperature?: number; maxTokens?: number }
    ): Promise<ToolCall[]> {
        const response = await this.client.messages.create({
            model: this.model,
            max_tokens: options?.maxTokens ?? 4096,
            temperature: options?.temperature ?? 0,
            tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Messages.Tool['input_schema'] })),
            messages: messages.map((m) => ({ role: m.role, content: m.content })),
        });
        return response.content
            .filter((c): c is Anthropic.Messages.ToolUseBlock => c.type === 'tool_use')
            .map((c) => ({ name: c.name, arguments: c.input as Record<string, unknown> }));
    }
}
