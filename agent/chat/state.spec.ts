/**
 * ChatStateAnnotation 与并发 reducer 测试。
 * reducer 以纯函数钉死合并语义；另用最小双分支图验证 errors 通道 concat 在扇写下不丢条目。
 */
import { test, expect } from '../../fixtures';
import { Annotation, StateGraph, MessagesAnnotation } from '@langchain/langgraph';
import { HumanMessage } from '@langchain/core/messages';
import type { PageInfo } from '../state';
import {
    ChatStateAnnotation,
    DOMAIN_STATE_KEYS,
    mergePagesByUrl,
    concatReducer,
    concatUniqueBy,
    mergeRecordReducer,
} from './state';

test('mergePagesByUrl：按 url 去重，后者覆盖前者', () => {
    const a: PageInfo = { title: '旧', url: 'http://x/1', hasPageEntity: false };
    const b: PageInfo = { title: '新', url: 'http://x/1', hasPageEntity: true };
    const c: PageInfo = { title: '其它', url: 'http://x/2', hasPageEntity: false };
    expect(mergePagesByUrl([a, c], [b])).toEqual([b, c]);
});

test('concatReducer：前后拼接不去重', () => {
    expect(concatReducer([1, 2], [3])).toEqual([1, 2, 3]);
});

test('concatUniqueBy：拼接后按 key 去重，后者覆盖前者', () => {
    const dedupe = concatUniqueBy((f: { filePath: string; content: string }) => f.filePath);
    const prev = [{ filePath: 'a.ts', content: '旧' }];
    const next = [
        { filePath: 'a.ts', content: '新' },
        { filePath: 'b.ts', content: 'x' },
    ];
    expect(dedupe(prev, next)).toEqual([
        { filePath: 'a.ts', content: '新' },
        { filePath: 'b.ts', content: 'x' },
    ]);
});

test('mergeRecordReducer：后者键覆盖前者，其余保留', () => {
    expect(mergeRecordReducer({ a: '1', b: '2' }, { b: '3' })).toEqual({ a: '1', b: '3' });
});

test('errors 通道 reducer = concat：并发分支各自写入不丢条目', async () => {
    const probe = Annotation.Root({
        ...MessagesAnnotation.spec,
        errors: Annotation<{ url: string; message: string }[]>({
            reducer: (a, b) => [...a, ...b],
            default: () => [],
        }),
    });
    const fail = (url: string) => async () => ({ errors: [{ url, message: 'boom' }] });
    const graph = new StateGraph(probe)
        .addNode('f1', fail('u1'))
        .addNode('f2', fail('u2'))
        .addEdge('__start__', 'f1')
        .addEdge('__start__', 'f2')
        .compile();
    const out = (await graph.invoke({ messages: [new HumanMessage('x')] })) as { errors: { url: string }[] };
    expect(out.errors.map((e) => e.url).sort()).toEqual(['u1', 'u2']);
});

test('ChatStateAnnotation：领域通道齐备且 messages 来自 MessagesAnnotation', () => {
    const spec = ChatStateAnnotation.spec as Record<string, unknown>;
    for (const key of DOMAIN_STATE_KEYS) {
        expect(spec[key], `缺通道 ${key}`).toBeDefined();
    }
    expect(spec.messages).toBeDefined();
});
