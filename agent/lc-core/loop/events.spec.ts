import { test, expect } from '@playwright/test';
import type { AgentEvent } from './events';
import { userText, toolResult, EMPTY_USAGE, type AssistantMessage } from '../llm/message';

/** 九种事件各自构造一份样本，验证判别联合的形状 */
function sampleEvents(): AgentEvent[] {
    const assistant: AssistantMessage = {
        role: 'assistant',
        content: [{ type: 'text', text: 'x' }],
        provider: 't',
        model: 'm',
        usage: EMPTY_USAGE,
        stopReason: 'stop',
        timestamp: 0,
    };
    const toolCall = { type: 'toolCall' as const, id: 'c1', name: 'read', arguments: {} };
    const tr = toolResult('c1', 'read', 'ok');
    return [
        { type: 'agent_start' },
        { type: 'turn_start' },
        { type: 'message_start', message: userText('hi') },
        {
            type: 'message_update',
            assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'x' },
            message: assistant,
        },
        { type: 'message_end', message: assistant },
        { type: 'tool_execution_start', assistantMessage: assistant, toolCall },
        { type: 'tool_execution_end', assistantMessage: assistant, toolCall, result: tr, isError: false },
        { type: 'turn_end', message: assistant, toolResults: [tr] },
        { type: 'agent_end', messages: [assistant, tr] },
    ];
}

test.describe('AgentEvent 判别联合', () => {
    test('九种事件类型齐全且可判别', async () => {
        const events = sampleEvents();
        const types = events.map((e) => e.type);
        expect(types).toEqual([
            'agent_start',
            'turn_start',
            'message_start',
            'message_update',
            'message_end',
            'tool_execution_start',
            'tool_execution_end',
            'turn_end',
            'agent_end',
        ]);
        for (const event of events) {
            expect(typeof event.type).toBe('string');
        }
    });

    test('message_update 携带增量事件与快照消息', async () => {
        const [update] = sampleEvents().filter((e) => e.type === 'message_update') as [
            Extract<AgentEvent, { type: 'message_update' }>,
        ];
        expect(update.assistantMessageEvent.type).toBe('text_delta');
        expect(update.message.role).toBe('assistant');
    });
});

test.describe('AgentLoopConfig 配置契约', () => {
    test('最小配置只需 model 与 convertToLlm，hook 全部可选', async () => {
        const { createLoopConfig } = await import('./config.js');
        const config = createLoopConfig({
            model: { provider: 't', model: 'm' },
            convertToLlm: (messages) => messages,
        });
        expect(config.model.model).toBe('m');
        expect(config.toolExecution).toBe('sequential'); // 默认串行
        expect(config.beforeToolCall).toBeUndefined();
    });

    test('AgentToolLike 声明 risk 与 zod schema', async () => {
        const { z } = await import('zod');
        type AgentToolLike = import('./config').AgentToolLike;
        const tool: AgentToolLike = {
            name: 'read',
            description: '读文件',
            schema: z.object({ path: z.string() }),
            risk: 'read',
            execute: async () => [{ type: 'text', text: 'ok' }],
        };
        expect(tool.risk).toBe('read');
        expect(tool.name).toBe('read');
    });
});
