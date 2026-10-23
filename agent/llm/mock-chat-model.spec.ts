import { test, expect } from '../../fixtures';
import { HumanMessage } from '@langchain/core/messages';
import { MockChatModel } from './mock-chat-model';

test('按轮次产出 AIMessage 与 tool_calls，耗尽后返回空文本', async () => {
    const model = new MockChatModel([
        { toolCalls: [{ id: 't1', name: 'explore_sitemap', args: {} }] },
        { text: '完成' },
    ]);

    const first = await model.invoke([new HumanMessage('hi')]);
    expect(first.getType()).toBe('ai');
    expect(first.tool_calls?.[0]).toMatchObject({ id: 't1', name: 'explore_sitemap' });

    const second = await model.invoke([new HumanMessage('again')]);
    expect(second.text).toBe('完成');
    expect(second.tool_calls ?? []).toHaveLength(0);

    const third = await model.invoke([new HumanMessage('more')]);
    expect(third.text).toBe('');
});

test('函数式响应按消息推导（可返回文本或带 tool_calls 的轮次）', async () => {
    const textModel = new MockChatModel((msgs) => `看到 ${msgs.length} 条消息`);
    expect((await textModel.invoke([new HumanMessage('a'), new HumanMessage('b')])).text).toBe('看到 2 条消息');

    const toolModel = new MockChatModel(() => ({ toolCalls: [{ id: 'x', name: 'echo', args: {} }] }));
    expect((await toolModel.invoke([new HumanMessage('a')])).tool_calls?.[0].name).toBe('echo');
});

test('字符串响应等价于单轮文本；bindTools 返回自身以便工具绑定', async () => {
    const model = new MockChatModel('{"steps":[]}');
    expect((await model.invoke([new HumanMessage('x')])).text).toBe('{"steps":[]}');
    expect(model.bindTools([])).toBe(model);
    expect(model._llmType()).toBe('mock-chat-model');
});

test('流式：文本按两块 chunk 吐出，tool_calls 单块携带且与 invoke 共用脚本队列', async () => {
    const model = new MockChatModel([
        { text: 'abcd' },
        { toolCalls: [{ id: 't1', name: 'echo', args: { a: 1 } }] },
    ]);

    const chunks = [];
    for await (const chunk of await model.stream([new HumanMessage('hi')])) {
        chunks.push(chunk);
    }
    expect(chunks).toHaveLength(2);
    expect(chunks[0].text).toBe('ab');
    expect(chunks[1].text).toBe('cd');

    const toolChunks = [];
    for await (const chunk of await model.stream([new HumanMessage('tool')])) {
        toolChunks.push(chunk);
    }
    expect(toolChunks).toHaveLength(1);
    expect(toolChunks[0].tool_calls?.[0]).toMatchObject({ id: 't1', name: 'echo', args: { a: 1 } });

    // 与 invoke 共用队列：流式消费两轮后 invoke 应拿到耗尽兜底
    const after = await model.invoke([new HumanMessage('more')]);
    expect(after.text).toBe('');
});
