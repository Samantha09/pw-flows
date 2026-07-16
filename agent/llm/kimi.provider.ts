/**
 * Kimi Provider：通过 Anthropic 兼容接口访问 Kimi（api.kimi.com）。
 * 配置从本项目的本地配置文件（默认 agent.env）或环境变量读取：
 *   - ANTHROPIC_BASE_URL_KIMI
 *   - ANTHROPIC_AUTH_TOKEN_KIMI
 *   - ANTHROPIC_MODEL_KIMI
 */
import Anthropic from '@anthropic-ai/sdk';
import type { LLMProvider, Message, Tool, ToolCall } from './provider';

export class KimiProvider implements LLMProvider {
    private readonly client: Anthropic;
    private readonly model: string;

    constructor(options?: { apiKey?: string; baseURL?: string; model?: string }) {
        const apiKey =
            options?.apiKey ??
            process.env.ANTHROPIC_AUTH_TOKEN_KIMI;
        if (!apiKey) {
            throw new Error(
                '未找到 Kimi Auth Token：请在 agent.env 中配置 ANTHROPIC_AUTH_TOKEN_KIMI，或设置对应环境变量'
            );
        }

        const baseURL =
            options?.baseURL ??
            process.env.ANTHROPIC_BASE_URL_KIMI ??
            'https://api.kimi.com/coding/';

        this.model =
            options?.model ??
            process.env.ANTHROPIC_MODEL_KIMI ??
            'kimi-k2.5';

        this.client = new Anthropic({ apiKey, baseURL });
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
            throw new Error('Kimi 响应未包含文本块');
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
