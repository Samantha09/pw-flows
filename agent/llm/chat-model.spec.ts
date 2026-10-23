import { test, expect } from '../../fixtures';
import { buildChatModel, DEFAULT_MAX_TOKENS } from './chat-model';
import { MockChatModel } from './mock-chat-model';
import { resolveNodeModel } from './chat-model';

// @langchain/anthropic 0.3.34：构造参数为 anthropicApiUrl，实例字段为 apiUrl
type Probe = { model: string; maxTokens: number; apiUrl?: string };

test('buildChatModel 按 provider 选择端点与模型，maxTokens 经构造函数传入', () => {
    const kimi = buildChatModel({ ANTHROPIC_AUTH_TOKEN_KIMI: 'k' } as NodeJS.ProcessEnv) as unknown as Probe;
    expect(kimi.model).toBe('kimi-k2.5');
    // 未设 ANTHROPIC_BASE_URL_KIMI 时回落默认端点（Review Focus #3）
    expect(kimi.apiUrl).toBe('https://api.kimi.com/coding/');
    expect(kimi.maxTokens).toBe(DEFAULT_MAX_TOKENS);

    const kimiCustom = buildChatModel(
        { ANTHROPIC_AUTH_TOKEN_KIMI: 'k', ANTHROPIC_BASE_URL_KIMI: 'https://x/y/', ANTHROPIC_MODEL_KIMI: 'm1' } as NodeJS.ProcessEnv
    ) as unknown as Probe;
    expect(kimiCustom.apiUrl).toBe('https://x/y/');
    expect(kimiCustom.model).toBe('m1');

    const claude = buildChatModel({ ANTHROPIC_API_KEY: 'c' } as NodeJS.ProcessEnv, 'claude') as unknown as Probe;
    expect(claude.model).toBe('claude-3-5-sonnet-20241022');

    const claudeCustom = buildChatModel(
        { ANTHROPIC_API_KEY: 'c', AGENT_LLM_MODEL: 'm2' } as NodeJS.ProcessEnv,
        'claude',
        8192
    ) as unknown as Probe;
    expect(claudeCustom.model).toBe('m2');
    expect(claudeCustom.maxTokens).toBe(8192);
});

test('buildChatModel 缺凭据抛中文错误', () => {
    expect(() => buildChatModel({} as NodeJS.ProcessEnv, 'claude')).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => buildChatModel({} as NodeJS.ProcessEnv, 'kimi')).toThrow(/ANTHROPIC_AUTH_TOKEN_KIMI/);
});

test('buildChatModel deepseek_company 按三环境变量构造端点与模型', () => {
    const ds = buildChatModel(
        {
            ANTHROPIC_AUTH_TOKEN_DEEPSEEK_COMPANY: 'd',
            ANTHROPIC_BASE_URL_DEEPSEEK_COMPANY: 'https://gw.example.com',
            ANTHROPIC_MODEL_DEEPSEEK_COMPANY: 'deepseek-flash-official[1M]',
        } as NodeJS.ProcessEnv,
        'deepseek_company'
    ) as unknown as Probe;
    expect(ds.apiUrl).toBe('https://gw.example.com');
    expect(ds.model).toBe('deepseek-flash-official[1M]');
    expect(ds.maxTokens).toBe(DEFAULT_MAX_TOKENS);
    // 与 kimi/claude 一致：不携带 top_p/top_k，避免兼容端点 400
    const body = JSON.parse(JSON.stringify((ds as unknown as { invocationParams(): object }).invocationParams()));
    expect(body).not.toHaveProperty('top_p');
    expect(body).not.toHaveProperty('top_k');
});

test('buildChatModel deepseek_company 缺变量抛中文错误并点名变量名', () => {
    expect(() => buildChatModel({} as NodeJS.ProcessEnv, 'deepseek_company')).toThrow(
        /ANTHROPIC_AUTH_TOKEN_DEEPSEEK_COMPANY/
    );
    expect(() =>
        buildChatModel({ ANTHROPIC_AUTH_TOKEN_DEEPSEEK_COMPANY: 'd' } as NodeJS.ProcessEnv, 'deepseek_company')
    ).toThrow(/ANTHROPIC_BASE_URL_DEEPSEEK_COMPANY/);
    expect(() =>
        buildChatModel(
            {
                ANTHROPIC_AUTH_TOKEN_DEEPSEEK_COMPANY: 'd',
                ANTHROPIC_BASE_URL_DEEPSEEK_COMPANY: 'https://gw.example.com',
            } as NodeJS.ProcessEnv,
            'deepseek_company'
        )
    ).toThrow(/ANTHROPIC_MODEL_DEEPSEEK_COMPANY/);
});

test('buildChatModel 经 AGENT_LLM_PROVIDER 环境变量选中 deepseek_company 分支', () => {
    const ds = buildChatModel(
        {
            AGENT_LLM_PROVIDER: 'deepseek_company',
            ANTHROPIC_AUTH_TOKEN_DEEPSEEK_COMPANY: 'd',
            ANTHROPIC_BASE_URL_DEEPSEEK_COMPANY: 'https://gw.example.com',
            ANTHROPIC_MODEL_DEEPSEEK_COMPANY: 'm',
        } as NodeJS.ProcessEnv
    ) as unknown as Probe;
    expect(ds.apiUrl).toBe('https://gw.example.com');
    expect(ds.model).toBe('m');
});

test('构造出的请求体不携带 top_p/top_k 哨兵，避免 Anthropic 兼容端点 400', () => {
    // @langchain/anthropic 把 topP/topK 默认成 -1 并总是写进请求体；
    // Kimi 等兼容端点会以 `top_p must be in (0, 1], got -1.000000` 拒绝。
    const models = [
        buildChatModel({ ANTHROPIC_AUTH_TOKEN_KIMI: 'k' } as NodeJS.ProcessEnv),
        buildChatModel({ ANTHROPIC_API_KEY: 'c' } as NodeJS.ProcessEnv, 'claude'),
    ];
    for (const model of models) {
        // 取自实际下发到 HTTP 的形态：值为 undefined 的键会被 JSON.stringify 丢弃
        const body = JSON.parse(JSON.stringify(model.invocationParams()));
        expect(body).not.toHaveProperty('top_p');
        expect(body).not.toHaveProperty('top_k');
    }
});

test('resolveNodeModel 优先用注入模型，未注入时按 maxTokens 自建', () => {
    const injected = new MockChatModel('');
    expect(resolveNodeModel({ configurable: { llm: injected } } as never, 8192)).toBe(injected);

    process.env.ANTHROPIC_AUTH_TOKEN_KIMI ??= 'test-token';
    const built = resolveNodeModel(undefined, 8192) as unknown as Probe;
    expect(built.maxTokens).toBe(8192);
});
