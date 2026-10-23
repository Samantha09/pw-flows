import { test, expect } from '@playwright/test';
import { z } from 'zod';
import { MockChatModel, type MockScript } from '../llm/mock-chat-model';
import { streamWithLangChain } from '../llm/adapter';
import { userText, EMPTY_USAGE, type AgentMessage, type AssistantMessage } from '../llm/message';
import type { AgentEvent } from './events';
import type { AgentContext, AgentLoopConfig, AgentToolLike } from './config';
import { runAgentLoop, runAgentLoopContinue } from './agent-loop';

/** 测试夹具：脚本化模型 + loop（tools 挂在 context 上，经由 config 传入仅为便捷） */
function makeLoop(scripts: MockScript[], config: Partial<AgentLoopConfig> & { tools?: AgentToolLike[] } = {}) {
    const model = new MockChatModel(scripts);
    const streamFn = streamWithLangChain(model);
    const context: AgentContext = { messages: [], tools: config.tools ?? [] };
    const loopConfig: AgentLoopConfig = {
        model: { provider: 'test', model: 'mock' },
        convertToLlm: (messages) => messages,
        streamFn,
        ...config,
    };
    return { model, context, loopConfig };
}

async function collect(stream: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
    const events: AgentEvent[] = [];
    for await (const event of stream) {
        events.push(event);
    }
    return events;
}

const types = (events: AgentEvent[]) => events.map((e) => e.type);

/** 收集事件 + 终值（标杆语义：context.messages 不被回写，新增消息经流终值返回） */
async function runCollect(stream: AsyncIterable<AgentEvent> & { result(): Promise<AgentMessage[]> }) {
    const events = await collect(stream);
    const messages = await stream.result();
    return { events, messages };
}

/** echo 工具：记录执行顺序 */
function makeEchoTool(order: string[]): AgentToolLike {
    return {
        name: 'echo',
        description: '回声',
        schema: z.object({ value: z.string() }),
        risk: 'read',
        execute: async (args) => {
            order.push((args as { value: string }).value);
            return [{ type: 'text', text: `回:${(args as { value: string }).value}` }];
        },
    };
}

test.describe('agent-loop 核心路径（对标 OpenClaw agent-loop.test.ts）', () => {
    test('1 完整事件序列：单轮纯文本', async () => {
        const { context, loopConfig } = makeLoop([{ chunks: [{ text: '你' }, { text: '好' }] }]);
        const stream = runAgentLoop([userText('hi')], context, loopConfig);
        const events = await collect(stream);
        expect(types(events)).toEqual([
            'agent_start',
            'turn_start',
            'message_start', // user prompt
            'message_end',
            'message_start', // assistant start
            'message_update', // text_start
            'message_update', // text_delta 你
            'message_update', // text_delta 好
            'message_update', // text_end
            'message_end',
            'turn_end',
            'agent_end',
        ]);
    });

    test('2 消息落序：toolCall 往返后 context 交替正确', async () => {
        const echo = makeEchoTool([]);
        const { context, loopConfig } = makeLoop(
            [
                { chunks: [{ toolCall: { index: 0, id: 'c1', name: 'echo', args: '{"value":"a"}' } }] },
                { chunks: [{ text: '完成' }] },
            ],
            { tools: [echo] },
        );
        const stream = runAgentLoop([userText('跑工具')], context, loopConfig);
        const { messages } = await runCollect(stream);
        const roles = messages.map((m) => m.role);
        expect(roles).toEqual(['user', 'assistant', 'toolResult', 'assistant']);
        const toolMsg = messages[2] as { toolCallId: string; isError: boolean };
        expect(toolMsg.toolCallId).toBe('c1');
        expect(toolMsg.isError).toBe(false);
        // 标杆语义：调用方 context.messages 不被回写（新数组在循环内构造）
        expect(context.messages).toEqual([]);
    });

    test('3 steering 注入：turn 结束后插入排队消息', async () => {
        let steeringCalls = 0;
        const { context, loopConfig } = makeLoop(
            [{ chunks: [{ text: '第一段' }] }, { chunks: [{ text: '第二段' }] }],
            {
                getSteeringMessages: () => {
                    steeringCalls += 1;
                    // 第 1 次轮询（循环起点）为空；turn 结束后的第 2 次轮询注入一次，之后清空
                    return steeringCalls === 2 ? [userText('等等，先回答这个')] : [];
                },
            },
        );
        const stream = runAgentLoop([userText('开始')], context, loopConfig);
        const { messages } = await runCollect(stream);
        const texts = messages.map((m) =>
            m.role === 'user' ? m.content.map((b) => (b.type === 'text' ? b.text : '')).join('') : null,
        );
        // 落序：user 开始 → assistant 第一段 → steering 注入 user → assistant 第二段
        expect(texts).toEqual(['开始', null, '等等，先回答这个', null]);
    });

    test('4 follow-up 触发外层循环续跑', async () => {
        let followUpCalls = 0;
        const { context, loopConfig } = makeLoop(
            [{ chunks: [{ text: '答1' }] }, { chunks: [{ text: '答2' }] }],
            {
                getFollowUpMessages: () => {
                    followUpCalls += 1;
                    return followUpCalls === 1 ? [userText('还有吗')] : [];
                },
            },
        );
        const stream = runAgentLoop([userText('问')], context, loopConfig);
        const { events, messages } = await runCollect(stream);
        const turnStarts = events.filter((e) => e.type === 'turn_start').length;
        expect(turnStarts).toBe(2);
        expect(messages.filter((m) => m.role === 'assistant')).toHaveLength(2);
    });

    test('5 shouldStopAfterTurn 早停', async () => {
        const { model, context, loopConfig } = makeLoop(
            [{ chunks: [{ text: '答1' }] }, { chunks: [{ text: '不应到达' }] }],
            { shouldStopAfterTurn: () => true },
        );
        const stream = runAgentLoop([userText('问')], context, loopConfig);
        const { messages } = await runCollect(stream);
        expect(model.consumedCount).toBe(1);
        expect(messages.filter((m) => m.role === 'assistant')).toHaveLength(1);
    });

    test('6 beforeToolCall 阻断：产出 error toolResult 且 loop 继续', async () => {
        const echo = makeEchoTool([]);
        const { context, loopConfig } = makeLoop(
            [
                { chunks: [{ toolCall: { index: 0, id: 'c1', name: 'echo', args: '{"value":"a"}' } }] },
                { chunks: [{ text: '收到' }] },
            ],
            {
                tools: [echo],
                beforeToolCall: () => ({ block: true, reason: '权限不足' }),
            },
        );
        const stream = runAgentLoop([userText('跑')], context, loopConfig);
        const { messages } = await runCollect(stream);
        const toolMsg = messages[2] as { isError: boolean; content: { text: string }[] };
        expect(toolMsg.isError).toBe(true);
        expect(toolMsg.content[0].text).toContain('权限不足');
    });

    test('7 afterToolCall 改写结果且 terminate 停在内层', async () => {
        const echo = makeEchoTool([]);
        const { model, context, loopConfig } = makeLoop(
            [{ chunks: [{ toolCall: { index: 0, id: 'c1', name: 'echo', args: '{"value":"a"}' } }] }],
            {
                tools: [echo],
                afterToolCall: () => ({ content: [{ type: 'text', text: '改写结果' }], terminate: true }),
            },
        );
        const stream = runAgentLoop([userText('跑')], context, loopConfig);
        const { messages } = await runCollect(stream);
        expect(model.consumedCount).toBe(1); // terminate 后不再请求 LLM
        const toolMsg = messages[2] as { content: { text: string }[] };
        expect(toolMsg.content[0].text).toBe('改写结果');
    });

    test('8 abort：预置中止信号仍收束完整事件序列并落兜底消息', async () => {
        const { context, loopConfig } = makeLoop([{ chunks: [{ text: '不应到达' }] }]);
        const controller = new AbortController();
        controller.abort();
        const stream = runAgentLoop([userText('hi')], context, loopConfig, controller.signal);
        const events = await collect(stream);
        expect(types(events)).toEqual([
            'agent_start',
            'turn_start',
            'message_start',
            'message_end',
            'message_start',
            'message_end',
            'turn_end',
            'agent_end',
        ]);
        // 标杆语义：abort 兜底消息只进 newMessages（agent_end.messages），不污染 context
        expect(context.messages).toEqual([]);
        const agentEnd = events[events.length - 1] as Extract<AgentEvent, { type: 'agent_end' }>;
        const abortedMsg = agentEnd.messages[agentEnd.messages.length - 1] as AssistantMessage;
        expect(abortedMsg.role).toBe('assistant');
        expect(abortedMsg.stopReason).toBe('aborted');
        expect(abortedMsg.errorMessage).toBeTruthy();
    });

    test('9 StreamFn 错误编码：异常不外抛，标杆语义收束（配对完整 + newMessages 全量）', async () => {
        const { context, loopConfig } = makeLoop([{ chunks: [{ text: '半截' }], error: new Error('网关 502') }]);
        const stream = runAgentLoop([userText('hi')], context, loopConfig);
        const events = await collect(stream);
        expect(events.filter((e) => e.type === 'agent_end')).toHaveLength(1);
        // 标杆语义：error 事件转为 stopReason=error 的定稿消息，走 runLoop 既有收束分支；
        // partial 的 message_start 由定稿消息的 message_end 配对，agent_end 携带全量 newMessages
        const agentEnd = events[events.length - 1] as Extract<AgentEvent, { type: 'agent_end' }>;
        const failed = agentEnd.messages[agentEnd.messages.length - 1] as AssistantMessage;
        expect(failed.stopReason).toBe('error');
        expect(failed.errorMessage).toContain('502');
        expect(context.messages).toEqual([]); // runAgentLoop 不回写调用方 context
        expect(agentEnd.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
        // message_start/end 配对完整：数量相等且 partial 的失败定稿有 message_end
        const starts = events.filter((e) => e.type === 'message_start').length;
        const ends = events.filter((e) => e.type === 'message_end').length;
        expect(starts).toBe(ends);
    });

    test('9b Continue 路径的流内错误：partial 被替换为 error 定稿消息，不污染上下文', async () => {
        const { context, loopConfig } = makeLoop([{ chunks: [{ text: '半截' }], error: new Error('网关 502') }]);
        context.messages.push(userText('hi'));
        const stream = runAgentLoopContinue(context, loopConfig);
        await collect(stream);
        // Continue 共享 messages 数组：partial 必须被替换为 error 定稿（标杆语义），
        // 否则一条 stopReason:'stop' 的半截消息会伪装成成功回复留在上下文
        const last = context.messages[context.messages.length - 1] as AssistantMessage;
        expect(last.role).toBe('assistant');
        expect(last.stopReason).toBe('error');
        expect(last.errorMessage).toContain('502');
    });

    test('10 parallel 模式：两工具真并发（完成序与声明序相反），结果消息按声明顺序且参数不错配', async () => {
        const order: string[] = [];
        const slowEcho: AgentToolLike = {
            name: 'echo',
            description: '回声',
            schema: z.object({ value: z.string() }),
            risk: 'read',
            execute: async (args) => {
                const value = (args as { value: string }).value;
                // 反转延迟：a 声明在前但延迟 30ms，b 延迟 1ms。
                // 完成序 ['b','a'] 证明真并发；结果消息仍须按声明序 [c1,c2]
                await new Promise((r) => setTimeout(r, value === 'a' ? 30 : 1));
                order.push(value);
                return [{ type: 'text', text: `回:${value}` }];
            },
        };
        const { context, loopConfig } = makeLoop(
            [
                {
                    chunks: [
                        { toolCall: { index: 0, id: 'c1', name: 'echo', args: '{"value":"a"}' } },
                        { toolCall: { index: 1, id: 'c2', name: 'echo', args: '{"value":"b"}' } },
                    ],
                },
                { chunks: [{ text: '完成' }] },
            ],
            { tools: [slowEcho], toolExecution: 'parallel' },
        );
        const stream = runAgentLoop([userText('跑')], context, loopConfig);
        const { messages } = await runCollect(stream);
        expect(order).toEqual(['b', 'a']); // 真并发：完成顺序与声明顺序相反
        const toolResults = messages.filter((m) => m.role === 'toolResult');
        expect(toolResults).toHaveLength(2);
        expect((toolResults[0] as { toolCallId: string }).toolCallId).toBe('c1');
        expect((toolResults[1] as { toolCallId: string }).toolCallId).toBe('c2');
        // 参数归属正确（终审 C1 回归）：c1 拿到 a，c2 拿到 b
        expect((toolResults[0] as { content: { text: string }[] }).content[0].text).toBe('回:a');
        expect((toolResults[1] as { content: { text: string }[] }).content[0].text).toBe('回:b');
    });
});
