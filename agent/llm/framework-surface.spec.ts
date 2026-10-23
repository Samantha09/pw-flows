import { test, expect } from '../../fixtures';
import { z } from 'zod';
import {
    MemorySaver,
    Command,
    interrupt,
    GraphRecursionError,
    EmptyInputError,
    MessagesAnnotation,
} from '@langchain/langgraph';
import { createReactAgent, ToolNode } from '@langchain/langgraph/prebuilt';
import { ChatAnthropic } from '@langchain/anthropic';
import { tool } from '@langchain/core/tools';
import { AIMessage, ToolMessage } from '@langchain/core/messages';
import corePkg from '@langchain/core/package.json';

test('框架根导出可用（core 0.3.x + langgraph 0.2.74 + anthropic 0.3.x）', () => {
    expect(corePkg.version.startsWith('0.3.')).toBe(true);
    expect(typeof createReactAgent).toBe('function');
    expect(typeof ToolNode).toBe('function');
    expect(typeof ChatAnthropic).toBe('function');
    expect(typeof tool).toBe('function');
    expect(typeof interrupt).toBe('function');
    expect(MemorySaver).toBeDefined();
    expect(Command).toBeDefined();
    expect(MessagesAnnotation).toBeDefined();
    expect(GraphRecursionError).toBeDefined();
    expect(EmptyInputError).toBeDefined();
    expect(typeof z.object).toBe('function');
});

test('core 提供 getType（升 core 的根因：langgraph 0.2.74 依赖它）', () => {
    const ai = new AIMessage('hi');
    expect(ai.getType()).toBe('ai');
    const toolMsg = new ToolMessage({ content: 'ok', tool_call_id: 't1' });
    expect(toolMsg.getType()).toBe('tool');
});
