import { test, expect } from '../../fixtures';
import { z } from 'zod';
import { HumanMessage } from '@langchain/core/messages';
import { MemorySaver, Command } from '@langchain/langgraph';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { AgentState } from '../state';
import type { Tool as OpsTool } from '../tools/registry';
import { MockChatModel } from '../llm/mock-chat-model';
import { buildChatGraph } from './graph';
import { buildOpsTools } from './ops-tools';

/** 造一个必然触发破坏性确认的图 + 副作用记录。 */
function setup() {
    const sideEffects: string[] = [];
    const ops: OpsTool[] = [
        {
            name: 'deleteAllDrawerRulesExceptBuiltin',
            description: '清理抽屉规则',
            inputSchema: z.object({}),
            handler: async () => {
                sideEffects.push('ran');
                return '已清理';
            },
        },
    ];
    const tools: StructuredToolInterface[] = buildOpsTools({
        state: {} as AgentState,
        page: { current: {} as never },
        opsTools: ops,
    });
    const model = new MockChatModel([
        { toolCalls: [{ id: 'h1', name: 'transfer_to_runagent', args: {} }] },
        { toolCalls: [{ id: 't1', name: 'deleteAllDrawerRulesExceptBuiltin', args: {} }] },
        { text: '已完成' },
        { text: '' },
    ]);
    const graph = buildChatGraph({
        model,
        tools,
        checkpointer: new MemorySaver(),
        sharedState: {} as AgentState,
        page: { current: {} as never },
    });
    const config = { configurable: { thread_id: 'it-1' } };
    return { graph, config, sideEffects };
}

test('首次 invoke 返回不含 __interrupt__；getState 检出中断载荷；未产生副作用', async () => {
    const { graph, config, sideEffects } = setup();

    const first = (await graph.invoke({ messages: [new HumanMessage('删掉规则')] }, config as never)) as Record<string, unknown>;

    expect(first.__interrupt__).toBeUndefined();

    const snapshot = (await graph.getState(config as never)) as unknown as {
        next: string[];
        tasks: { interrupts?: { value?: unknown }[] }[];
    };
    expect(snapshot.next.length).toBeGreaterThan(0);
    const payloads = snapshot.tasks.flatMap((t) => t.interrupts ?? []);
    expect(payloads.length).toBeGreaterThan(0);
    expect(payloads[0].value).toMatchObject({ tool: 'deleteAllDrawerRulesExceptBuiltin' });
    expect(sideEffects).toEqual([]);
});

test('resume accept=true → 工具重入并执行副作用', async () => {
    const { graph, config, sideEffects } = setup();
    await graph.invoke({ messages: [new HumanMessage('删掉规则')] }, config as never);

    await graph.invoke(new Command({ resume: { accept: true } }), config as never);

    expect(sideEffects).toEqual(['ran']);
});

test('resume accept=false → 工具被拒，副作用不发生（Review Focus #4）', async () => {
    const { graph, config, sideEffects } = setup();
    await graph.invoke({ messages: [new HumanMessage('删掉规则')] }, config as never);

    await graph.invoke(new Command({ resume: { accept: false } }), config as never);

    expect(sideEffects).toEqual([]);
});
