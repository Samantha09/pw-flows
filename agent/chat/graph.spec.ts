import { test, expect } from '../../fixtures';
import { z } from 'zod';
import { HumanMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import type { AgentState } from '../state';
import { MockChatModel } from '../llm/mock-chat-model';
import { buildChatGraph } from './graph';

test('buildChatGraph 经 supervisor 派发：子 Agent 调工具，结果回填为 ToolMessage', async () => {
    // 注意：langgraph-supervisor 0.0.20 的 outputMode 默认 "last_message"，
    // 子 Agent 内部消息（工具调用/ToolMessage）只把末条合并进主管消息流，故断言走副作用 + 消息包含。
    let echoCalls = 0;
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'echo', args: { text: 'hi' } }] },
        { text: '完成' },
        { text: '' }, // supervisor 收回 handoff 后再调一次模型收尾
    ]);
    const echo = tool(
        async (args: { text: string }) => {
            echoCalls += 1;
            return `echo:${args.text}`;
        },
        { name: 'echo', description: '回声', schema: z.object({ text: z.string() }) }
    );

    const graph = buildChatGraph({
        model,
        tools: [echo],
        sharedState: { goal: 'g' } as never as AgentState,
        page: { current: {} as never },
    });
    const config = { configurable: { thread_id: 'g-1' } };
    const out = (await graph.invoke({ messages: [new HumanMessage('说点什么')] }, config as never)) as {
        messages: { getType(): string; content: unknown }[];
    };

    expect(echoCalls).toBe(1); // 工具确实被执行
    // 子 Agent 之所以再产出「完成」，是因为模型输入里出现了 echo:hi 的 ToolMessage（回填生效）
    const sawEchoFeedback = model.calls.some((c) => String(c[c.length - 1].content).includes('echo:hi'));
    expect(sawEchoFeedback).toBe(true);
    expect(out.messages.some((m) => String(m.content).includes('完成'))).toBe(true);
});

test('buildChatGraph 编译产物结构：supervisor + 三个子 Agent 节点齐备', async () => {
    const graph = buildChatGraph({
        model: new MockChatModel(''),
        tools: [],
        sharedState: { goal: 'g' } as never as AgentState,
        page: { current: {} as never },
    });
    const drawable = await graph.getGraphAsync();
    const nodeNames = Object.keys(drawable.nodes);
    for (const name of ['supervisor', 'exploreAgent', 'planAgent', 'runAgent']) {
        expect(nodeNames).toContain(name);
    }
});
