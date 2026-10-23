import { test, expect } from '@playwright/test';
import { AIMessage, HumanMessage, ToolMessage } from '@langchain/core/messages';
import { MockChatModel } from './mock-chat-model';
import { userText, toolResult, EMPTY_USAGE, type AssistantMessage } from './message';
import { agentMessagesToLangChain, streamWithLangChain } from './adapter';

/** 收集事件流里的所有事件类型序列 */
async function collectEvents(stream: AsyncIterable<{ type: string }>): Promise<string[]> {
    const types: string[] = [];
    for await (const event of stream) {
        types.push(event.type);
    }
    return types;
}

test.describe('LangChain 适配器：chunk 流 → 标杆事件协议', () => {
    test('纯文本流：start → text_* → done，定稿消息带全量文本', async () => {
        const chatModel = new MockChatModel([{ chunks: [{ text: '你' }, { text: '好' }] }]);
        const streamFn = streamWithLangChain(chatModel);
        const stream = streamFn(
            { provider: 'test', model: 'mock' },
            { messages: [userText('hi')], tools: [] },
            {},
        );
        const types = await collectEvents(stream);
        expect(types).toEqual(['start', 'text_start', 'text_delta', 'text_delta', 'text_end', 'done']);

        const final = await stream.result();
        expect(final.content).toEqual([{ type: 'text', text: '你好' }]);
        expect(final.stopReason).toBe('stop');
        expect(final.usage).toEqual(EMPTY_USAGE);
        expect(final.provider).toBe('test');
    });

    test('toolCall 流：toolcall_start/delta/end，arguments 由 JSON 增量拼合解析', async () => {
        const chatModel = new MockChatModel([
            {
                chunks: [
                    { toolCall: { index: 0, id: 'call_9', name: 'read', args: '{"path"' } },
                    { toolCall: { index: 0, args: ':"a.ts"}' } },
                ],
            },
        ]);
        const streamFn = streamWithLangChain(chatModel);
        const stream = streamFn({ provider: 'test', model: 'mock' }, { messages: [], tools: [] }, {});
        const types = await collectEvents(stream);
        expect(types).toEqual(['start', 'toolcall_start', 'toolcall_delta', 'toolcall_delta', 'toolcall_end', 'done']);

        const final = await stream.result();
        expect(final.content[0]).toEqual({
            type: 'toolCall',
            id: 'call_9',
            name: 'read',
            arguments: { path: 'a.ts' },
        });
        expect(final.stopReason).toBe('toolUse');
    });

    test('文本与 toolCall 混合：contentIndex 按内容块递增', async () => {
        const chatModel = new MockChatModel([
            {
                chunks: [
                    { text: '我先读文件' },
                    { toolCall: { index: 0, id: 'c1', name: 'read', args: '{}' } },
                ],
            },
        ]);
        const stream = streamWithLangChain(chatModel)(
            { provider: 't', model: 'm' },
            { messages: [], tools: [] },
            {},
        );
        const indices: number[] = [];
        for await (const event of stream) {
            if ('contentIndex' in event) {
                indices.push(event.contentIndex);
            }
        }
        // 文本块 index 0，其后 toolCall 块 index 1
        expect(indices).toEqual([0, 0, 0, 1, 1, 1]);
    });

    test('usage 元数据映射：input/output/cacheRead/cacheWrite 进入定稿消息', async () => {
        const chatModel = new MockChatModel([
            {
                chunks: [{ text: '答' }],
                usage: { input: 100, output: 20, cacheRead: 30, cacheWrite: 10 },
            },
        ]);
        const stream = streamWithLangChain(chatModel)(
            { provider: 't', model: 'm' },
            { messages: [], tools: [] },
            {},
        );
        await collectEvents(stream);
        const final = await stream.result();
        expect(final.usage).toEqual({
            input: 100,
            output: 20,
            cacheRead: 30,
            cacheWrite: 10,
            totalTokens: 120,
        });
    });

    test('模型流中途抛错：编码为 error 事件且 result() 拒绝，不外抛', async () => {
        const failure = new Error('网关 502');
        const chatModel = new MockChatModel([{ chunks: [{ text: '半截' }], error: failure }]);
        const stream = streamWithLangChain(chatModel)(
            { provider: 't', model: 'm' },
            { messages: [], tools: [] },
            {},
        );
        const types = await collectEvents(stream);
        expect(types[types.length - 1]).toBe('error');
        await expect(stream.result()).rejects.toBe(failure);
    });
});

test.describe('convertToLlm：AgentMessage → LangChain 消息映射', () => {
    test('user/assistant(toolCall)/toolResult 映射为 Human/AIMessage/ToolMessage', () => {
        const assistant: AssistantMessage = {
            role: 'assistant',
            content: [
                { type: 'text', text: '好的' },
                { type: 'toolCall', id: 'c1', name: 'read', arguments: { path: 'a.ts' } },
            ],
            provider: 't',
            model: 'm',
            usage: EMPTY_USAGE,
            stopReason: 'toolUse',
            timestamp: 1,
        };
        const mapped = agentMessagesToLangChain([
            userText('读一下文件'),
            assistant,
            toolResult('c1', 'read', '文件内容'),
        ]);
        expect(mapped).toHaveLength(3);
        expect(mapped[0]).toBeInstanceOf(HumanMessage);

        const ai = mapped[1] as AIMessage;
        expect(ai).toBeInstanceOf(AIMessage);
        expect(ai.tool_calls).toEqual([{ id: 'c1', name: 'read', args: { path: 'a.ts' } }]);

        const tool = mapped[2] as ToolMessage;
        expect(tool).toBeInstanceOf(ToolMessage);
        expect(tool.tool_call_id).toBe('c1');
        expect(tool.content).toBe('文件内容');
    });
});

test.describe('终审修复回归（C1/I1）', () => {
    test('C1 同名并行 toolCall：两个调用的 arguments 各自独立（按分片 index 归属）', async () => {
        const chatModel = new MockChatModel([
            {
                chunks: [
                    { toolCall: { index: 0, id: 'c1', name: 'echo', args: '{"value":"a"}' } },
                    { toolCall: { index: 1, id: 'c2', name: 'echo', args: '{"value":"b"}' } },
                ],
            },
        ]);
        const streamFn = streamWithLangChain(chatModel);
        const stream = streamFn({ provider: 'test', model: 'mock' }, { messages: [], tools: [] }, {});
        await collectEvents(stream);

        const final = await stream.result();
        const blocks = final.content.filter((b) => b.type === 'toolCall');
        expect(blocks).toHaveLength(2);
        expect(blocks[0]).toEqual({ type: 'toolCall', id: 'c1', name: 'echo', arguments: { value: 'a' } });
        expect(blocks[1]).toEqual({ type: 'toolCall', id: 'c2', name: 'echo', arguments: { value: 'b' } });
    });

    test('C1 交错分片：toolcall_delta 的 contentIndex 指向各自的内容块', async () => {
        const chatModel = new MockChatModel([
            {
                chunks: [
                    { toolCall: { index: 0, id: 'c1', name: 'echo', args: '{"value"' } },
                    { toolCall: { index: 1, id: 'c2', name: 'echo', args: '{"value"' } },
                    { toolCall: { index: 0, args: ':"a"}' } },
                    { toolCall: { index: 1, args: ':"b"}' } },
                ],
            },
        ]);
        const streamFn = streamWithLangChain(chatModel);
        const stream = streamFn({ provider: 'test', model: 'mock' }, { messages: [], tools: [] }, {});
        const events: { type: string; contentIndex?: number }[] = [];
        for await (const event of stream) {
            events.push(event as { type: string; contentIndex?: number });
        }
        // 每个 delta 的 contentIndex 必须与所属调用的内容块一致
        const deltas = events.filter((e) => e.type === 'toolcall_delta');
        expect(deltas.map((d) => d.contentIndex)).toEqual([0, 1, 0, 1]);

        const final = await stream.result();
        const blocks = final.content.filter((b) => b.type === 'toolCall');
        expect((blocks[0] as { arguments: unknown }).arguments).toEqual({ value: 'a' });
        expect((blocks[1] as { arguments: unknown }).arguments).toEqual({ value: 'b' });
    });

    test('I1 thinking→text 过渡：补发 thinking_end，start/end 配对完整', async () => {
        const chatModel = new MockChatModel([{ chunks: [{ thinking: '先想' }, { text: '再答' }] }]);
        const streamFn = streamWithLangChain(chatModel);
        const stream = streamFn({ provider: 'test', model: 'mock' }, { messages: [], tools: [] }, {});
        const types = await collectEvents(stream);
        expect(types).toEqual([
            'start',
            'thinking_start',
            'thinking_delta',
            'thinking_end',
            'text_start',
            'text_delta',
            'text_end',
            'done',
        ]);

        const final = await stream.result();
        expect(final.content).toEqual([
            { type: 'thinking', thinking: '先想' },
            { type: 'text', text: '再答' },
        ]);
    });
});
