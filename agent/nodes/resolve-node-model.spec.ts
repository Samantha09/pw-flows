import { test, expect } from '../../fixtures';
import { MockChatModel } from '../llm/mock-chat-model';
import { resolveNodeModel } from '../llm/chat-model';

test('注入 llm 时用注入（测试注入 MockChatModel）', () => {
    const injected = new MockChatModel('');
    expect(resolveNodeModel({ configurable: { llm: injected } } as never, 8192)).toBe(injected);
});

test('未注入时按调用点 maxTokens 自建（page-miner/route-coder 需 8192，非默认 2048）', () => {
    process.env.ANTHROPIC_AUTH_TOKEN_KIMI ??= 'test-token';
    const built = resolveNodeModel(undefined, 8192) as unknown as { maxTokens: number };
    expect(built.maxTokens).toBe(8192);
});
