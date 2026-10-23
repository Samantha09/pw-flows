import { test, expect } from '@playwright/test';
import { userText, type AssistantMessage } from './message';
import { EventStream, AssistantMessageEventStream, createAssistantMessageEventStream } from './stream';

/** 生成一条最小可用的 assistant 定稿消息 */
function makeAssistant(text: string): AssistantMessage {
    return {
        role: 'assistant',
        content: [{ type: 'text', text }],
        provider: 'test',
        model: 'mock',
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
        stopReason: 'stop',
        timestamp: 0,
    };
}

test.describe('消息类型工厂', () => {
    test('userText 生成 user 消息且时间戳为当前毫秒', async () => {
        const before = Date.now();
        const msg = userText('你好');
        const after = Date.now();
        expect(msg.role).toBe('user');
        expect(msg.content).toEqual([{ type: 'text', text: '你好' }]);
        expect(msg.timestamp).toBeGreaterThanOrEqual(before);
        expect(msg.timestamp).toBeLessThanOrEqual(after);
    });
});

test.describe('EventStream 通用事件流', () => {
    test('按推送顺序迭代全部事件', async () => {
        const stream = new EventStream<string, string>(
            (e) => e === 'end',
            () => 'final',
        );
        stream.push('a');
        stream.push('b');
        stream.push('end');
        const seen: string[] = [];
        for await (const event of stream) {
            seen.push(event);
        }
        expect(seen).toEqual(['a', 'b', 'end']);
    });

    test('result() 由终止事件解析出终值', async () => {
        const stream = new EventStream<string, number>(
            (e) => e === 'done',
            () => 42,
        );
        stream.push('working');
        stream.push('done');
        await expect(stream.result()).resolves.toBe(42);
    });

    test('end() 收束迭代且 result() 以显式终值解析', async () => {
        const stream = new EventStream<string, string>(
            () => false,
            () => 'never',
        );
        stream.push('x');
        stream.end('explicit');
        const seen: string[] = [];
        for await (const event of stream) {
            seen.push(event);
        }
        expect(seen).toEqual(['x']);
        await expect(stream.result()).resolves.toBe('explicit');
    });

    test('先迭代等待、后推送的事件也能按序收到', async () => {
        const stream = new EventStream<number, number>(
            (e) => e === 0,
            () => 0,
        );
        const iterator = stream[Symbol.asyncIterator]();
        const firstPromise = iterator.next();
        stream.push(1);
        expect((await firstPromise).value).toBe(1);
        const secondPromise = iterator.next();
        stream.push(0);
        expect((await secondPromise).value).toBe(0);
        expect((await iterator.next()).done).toBe(true);
    });

    test('收束后 push 被忽略', async () => {
        const stream = new EventStream<string, string>(
            (e) => e === 'end',
            () => 'final',
        );
        stream.push('end');
        stream.push('late');
        const seen: string[] = [];
        for await (const event of stream) {
            seen.push(event);
        }
        expect(seen).toEqual(['end']);
    });
});

test.describe('AssistantMessageEventStream 助手消息事件流', () => {
    test('done 事件后 result() 返回定稿消息', async () => {
        const stream = createAssistantMessageEventStream();
        const final = makeAssistant('完成');
        stream.push({ type: 'start', partial: final });
        stream.push({ type: 'done', message: final });
        await expect(stream.result()).resolves.toEqual(final);
    });

    test('error 事件后 result() 以该错误拒绝', async () => {
        const stream = new AssistantMessageEventStream();
        const failure = new Error('网络中断');
        stream.push({ type: 'error', error: failure });
        await expect(stream.result()).rejects.toBe(failure);
    });
});
