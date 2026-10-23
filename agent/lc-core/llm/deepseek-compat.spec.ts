import { test, expect } from '@playwright/test';
import { normalizeAssistantThinking, sealRequestTail } from './deepseek-compat';

/** 构造 wire 格式 assistant 消息（Anthropic 协议原始结构） */
function assistant(content: unknown[]): Record<string, unknown> {
    return { role: 'assistant', content };
}

test.describe('normalizeAssistantThinking：历史 thinking 块转 reasoning_content', () => {
    test('thinking 块移出 content 并入 reasoning_content', () => {
        const out = normalizeAssistantThinking([
            assistant([{ type: 'thinking', thinking: '第一步' }, { type: 'text', text: '结论' }]),
        ]);
        const m = out[0] as { content: { type: string }[]; reasoning_content: string };
        expect(m.content).toEqual([{ type: 'text', text: '结论' }]);
        expect(m.reasoning_content).toBe('第一步');
    });

    test('已存在 reasoning_content 时按换行拼接，且不改动入参引用', () => {
        const original = assistant([{ type: 'thinking', thinking: '新思考' }]);
        (original as { reasoning_content: string }).reasoning_content = '旧思考';
        const out = normalizeAssistantThinking([original]);
        const m = out[0] as { reasoning_content: string };
        expect(m.reasoning_content).toBe('旧思考\n新思考');
        // 入参的 content 未被改动（浅拷贝语义）
        expect((original.content as { type: string }[])[0].type).toBe('thinking');
    });

    test('thinking 块清空 content 时补空 text 块占位', () => {
        const out = normalizeAssistantThinking([assistant([{ type: 'thinking', thinking: '只想' }])]);
        const m = out[0] as { content: { type: string; text: string }[] };
        expect(m.content).toEqual([{ type: 'text', text: '' }]);
    });

    test('无 thinking 块的 assistant 与非 assistant 消息原样返回（同引用）', () => {
        const plain = assistant([{ type: 'text', text: 'hi' }]);
        const human = { role: 'user', content: '你好' };
        const out = normalizeAssistantThinking([plain, human]);
        expect(out[0]).toBe(plain);
        expect(out[1]).toBe(human);
    });
});

test.describe('sealRequestTail：请求尾部封尾', () => {
    test('尾消息是 assistant：追加占位 user', () => {
        const out = sealRequestTail([{ role: 'user', content: '问' }, assistant([{ type: 'text', text: '答' }])]);
        expect(out[out.length - 1]).toEqual({ role: 'user', content: '（接续上文，请继续）' });
    });

    test('assistant 含未应答 tool_use：紧跟合成 tool_result，且结尾仍补占位 user', () => {
        const out = sealRequestTail([
            { role: 'user', content: '问' },
            assistant([{ type: 'tool_use', id: 't1', name: 'read', input: {} }]),
        ]);
        expect(out[2]).toEqual({
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: 't1', content: '（该工具调用未执行，已跳过）' }],
        });
        expect(out[3]).toEqual({ role: 'user', content: '（接续上文，请继续）' });
    });

    test('已被后续 tool_result 应答的 tool_use 不重复合成', () => {
        const out = sealRequestTail([
            { role: 'user', content: '问' },
            assistant([{ type: 'tool_use', id: 't1', name: 'read', input: {} }]),
            { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '结果' }] },
        ]);
        const synthesized = out.filter(
            (m) => JSON.stringify(m).includes('该工具调用未执行'),
        );
        expect(synthesized).toHaveLength(0);
        // 尾消息虽是 user 但只含 tool_result 块（实证同样 400）→ 仍补占位 user
        expect(out[out.length - 1]).toEqual({ role: 'user', content: '（接续上文，请继续）' });
    });

    test('尾消息是字符串 user：原样不追加', () => {
        const messages = [{ role: 'user', content: '最后是我' }];
        const out = sealRequestTail(messages);
        expect(out).toHaveLength(1);
    });
});
