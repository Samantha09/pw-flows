import { test, expect } from '@playwright/test';
import { HumanMessage } from '@langchain/core/messages';
import { MockChatModel, type MockScript } from './mock-chat-model';

test.describe('MockChatModel 脚本化假模型', () => {
    test('纯文本脚本：stream 聚合为完整文本', async () => {
        const model = new MockChatModel([
            { chunks: [{ text: '你好' }, { text: '，世界' }] },
        ]);
        let text = '';
        for await (const chunk of await model.stream([new HumanMessage('hi')])) {
            text += typeof chunk.content === 'string' ? chunk.content : '';
        }
        expect(text).toBe('你好，世界');
    });

    test('toolCall 分片脚本：id/name/args 增量按索引聚合', async () => {
        const model = new MockChatModel([
            {
                chunks: [
                    { toolCall: { index: 0, id: 'call_1', name: 'read', args: '{"path"' } },
                    { toolCall: { index: 0, args: ':"a.ts"}' } },
                ],
            },
        ]);
        const chunks = [];
        for await (const chunk of await model.stream([new HumanMessage('读文件')])) {
            chunks.push(chunk);
        }
        const merged = chunks.reduce((acc, c) => acc.concat(c));
        const calls = merged.tool_calls;
        expect(calls).toHaveLength(1);
        expect(calls![0].id).toBe('call_1');
        expect(calls![0].name).toBe('read');
        expect(calls![0].args).toEqual({ path: 'a.ts' });
    });

    test('error 脚本：流迭代中途抛出该错误', async () => {
        const failure = new Error('连接被重置');
        const model = new MockChatModel([{ chunks: [{ text: '半截' }], error: failure }]);
        const seen: string[] = [];
        await expect(async () => {
            for await (const chunk of await model.stream([new HumanMessage('hi')])) {
                seen.push(String(chunk.content));
            }
        }).rejects.toBe(failure);
        expect(seen).toEqual(['半截']);
    });

    test('队列按序消费：多次调用各取脚本', async () => {
        const model = new MockChatModel([
            { chunks: [{ text: '第一答' }] },
            { chunks: [{ text: '第二答' }] },
        ]);
        const first = await model.invoke([new HumanMessage('q1')]);
        const second = await model.invoke([new HumanMessage('q2')]);
        expect(first.content).toBe('第一答');
        expect(second.content).toBe('第二答');
        expect(model.consumedCount).toBe(2);
    });

    test('invoke（非流式）路径同样消费脚本并聚合 toolCall', async () => {
        const model = new MockChatModel([
            { chunks: [{ text: '好的' }, { toolCall: { index: 0, id: 'c1', name: 'echo', args: '{}' } }] },
        ]);
        const reply = await model.invoke([new HumanMessage('hi')]);
        expect(reply.content).toBe('好的');
        expect(reply.tool_calls![0].name).toBe('echo');
        expect(model.consumedCount).toBe(1);
    });

    test('脚本耗尽后再次调用抛中文错', async () => {
        const model = new MockChatModel([{ chunks: [{ text: '唯一答' }] }]);
        await model.invoke([new HumanMessage('q1')]);
        await expect(model.invoke([new HumanMessage('q2')])).rejects.toThrow('MockChatModel 脚本已耗尽');
    });
});

test.describe('MockChatModel 扩展能力（适配器测试前置）', () => {
    test('thinking 块脚本：content 块带 thinking 类型', async () => {
        const model = new MockChatModel([{ chunks: [{ thinking: '让我想想' }] }]);
        const chunks = [];
        for await (const chunk of await model.stream([new HumanMessage('q')])) {
            chunks.push(chunk);
        }
        const merged = chunks.reduce((acc, c) => acc.concat(c));
        expect(merged.content).toEqual([{ type: 'thinking', thinking: '让我想想', index: 0 }]);
    });

    test('脚本级 usage 与 stopReason 挂在最后一个 chunk 的元数据上', async () => {
        const model = new MockChatModel([
            {
                chunks: [{ text: '答' }],
                usage: { input: 10, output: 5, cacheRead: 2, cacheWrite: 1 },
                stopReason: 'tool_use',
            },
        ]);
        const chunks = [];
        for await (const chunk of await model.stream([new HumanMessage('q')])) {
            chunks.push(chunk);
        }
        const last = chunks[chunks.length - 1];
        expect(last.usage_metadata).toMatchObject({
            input_tokens: 10,
            output_tokens: 5,
            input_token_details: { cache_read: 2, cache_creation: 1 },
        });
        expect(last.response_metadata.stop_reason).toBe('tool_use');
    });

    test('lastInput 记录规整后的入参消息', async () => {
        const model = new MockChatModel([{ chunks: [{ text: 'x' }] }]);
        await model.stream([new HumanMessage('hello')]);
        expect(model.lastInput).toHaveLength(1);
        expect(model.lastInput?.[0].getType()).toBe('human');
        expect((model.lastInput?.[0] as { content: string }).content).toBe('hello');
    });
});
