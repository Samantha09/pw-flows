// deepseek-diag.model 单测：经 clientOptions.fetch 注入假响应，覆盖
// 400 reasoning_content 诊断、thinking 检测、非目标错误静默与请求结构摘要纯函数。
// 不写真实网络（探针 dbg20-24 已覆盖真实端点行为）。
import { test, expect } from '../../fixtures';
import { HumanMessage, AIMessage } from '@langchain/core/messages';
import { DeepseekDiagChatModel, summarizeAnthropicRequest, normalizeAssistantThinking, sealRequestTail } from './deepseek-diag.model';

/** 假 fetch：按谓词队列依次匹配（顺序消费），返回 200 JSON 或指定状态码错误体。 */
interface FakeReply {
    match?: (body: string) => boolean;
    status: number;
    payload: unknown;
}

function fakeFetch(replies: FakeReply[]): typeof fetch {
    let i = 0;
    return (async (_url: unknown, init?: RequestInit) => {
        const body = String(init?.body ?? '');
        const idx = replies.findIndex((r, j) => j >= i && (!r.match || r.match(body)));
        const reply = replies[idx === -1 ? replies.length - 1 : idx];
        i = (idx === -1 ? replies.length : idx) + 1;
        return new Response(JSON.stringify(reply.payload), {
            status: reply.status,
            headers: { 'content-type': 'application/json' },
        });
    }) as typeof fetch;
}

const FIELDS = {
    apiKey: 'test-key',
    anthropicApiUrl: 'https://gw.test',
    model: 'deepseek-flash-official',
    maxTokens: 2048,
};

const ERR_400_REASONING = {
    error: {
        type: 'invalid_request_error',
        message: "The 'reasoning_content' in the thinking mode must be passed back to the API",
    },
};

test('summarizeAnthropicRequest：数组 content 归并块类型，字符串 content 记 (str)', () => {
    const line = summarizeAnthropicRequest({
        model: 'm1',
        max_tokens: 4096,
        messages: [
            { role: 'user', content: '你好' },
            { role: 'assistant', content: [{ type: 'text', text: '好' }, { type: 'tool_use', id: 'c1', name: 't', input: {} }] },
            { role: 'assistant', content: '又一条' },
            { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'ok' }] },
        ],
    });
    expect(line).toContain('user(str):1');
    expect(line).toContain('assistant[text,tool_use]:1');
    expect(line).toContain('assistant(str):1');
    expect(line).toContain('user[tool_result]:1');
    expect(line).toContain('model=m1');
    expect(line).toContain('max_tokens=4096');
    expect(line).toContain('totalChars≈');
    expect(line).toContain('thinking块=0');
});

test('summarizeAnthropicRequest：thinking 块计数并置 ⚠️ 标记', () => {
    const line = summarizeAnthropicRequest({
        model: 'm1',
        messages: [{ role: 'assistant', content: [{ type: 'thinking', thinking: '...' }, { type: 'text', text: 'x' }] }],
    });
    expect(line).toContain('thinking块=1');
    expect(line).toContain('⚠️');
});

test('非流式 400 reasoning_content：diag 收到错误判定行与请求结构摘要', async () => {
    const lines: string[] = [];
    const model = new DeepseekDiagChatModel({
        ...FIELDS,
        streaming: false,
        clientOptions: { fetch: fakeFetch([{ status: 400, payload: ERR_400_REASONING }]) },
        diag: (line) => lines.push(line),
    });
    await expect(model.invoke([new HumanMessage('hi')])).rejects.toThrow(/reasoning_content/);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('reasoning_content');
    expect(lines[0]).toContain('user(str):1');
    expect(lines[0]).toContain('model=deepseek-flash-official');
});

test('非流式 400 非 reasoning_content 类：diag 静默', async () => {
    const lines: string[] = [];
    const model = new DeepseekDiagChatModel({
        ...FIELDS,
        streaming: false,
        clientOptions: {
            fetch: fakeFetch([{ status: 400, payload: { error: { message: 'max_tokens too large' } } }]),
        },
        diag: (line) => lines.push(line),
    });
    await expect(model.invoke([new HumanMessage('hi')])).rejects.toThrow(/max_tokens/);
    expect(lines).toEqual([]);
});

test('非流式响应含 thinking 块：diag 记一次警告行', async () => {
    const lines: string[] = [];
    const model = new DeepseekDiagChatModel({
        ...FIELDS,
        streaming: false,
        clientOptions: {
            fetch: fakeFetch([
                {
                    status: 200,
                    payload: {
                        id: 'msg_1',
                        type: 'message',
                        role: 'assistant',
                        model: 'deepseek-flash-official',
                        content: [
                            { type: 'thinking', thinking: '让我想想' },
                            { type: 'text', text: '2' },
                        ],
                        stop_reason: 'end_turn',
                        usage: { input_tokens: 1, output_tokens: 2 },
                    },
                },
            ]),
        },
        diag: (line) => lines.push(line),
    });
    const res = await model.invoke([new HumanMessage('1+1=?')]);
    const text = (Array.isArray(res.content) ? res.content : [])
        .filter((b) => (b as { type?: string }).type === 'text')
        .map((b) => (b as { text?: string }).text ?? '')
        .join('');
    expect(text).toContain('2');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('thinking');
});

test('非流式普通文本响应：diag 无输出', async () => {
    const lines: string[] = [];
    const model = new DeepseekDiagChatModel({
        ...FIELDS,
        streaming: false,
        clientOptions: {
            fetch: fakeFetch([
                {
                    status: 200,
                    payload: {
                        id: 'msg_1',
                        type: 'message',
                        role: 'assistant',
                        model: 'deepseek-flash-official',
                        content: [{ type: 'text', text: '你好' }],
                        stop_reason: 'end_turn',
                        usage: { input_tokens: 1, output_tokens: 2 },
                    },
                },
            ]),
        },
        diag: (line) => lines.push(line),
    });
    await model.invoke([new HumanMessage('hi')]);
    expect(lines).toEqual([]);
});

/** 拼 SSE 响应体（流式路径用）。 */
function sse(events: [string, unknown][]): Response {
    const text = events.map(([ev, data]) => `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`).join('');
    return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

test('流式 400 reasoning_content：diag 记录且原始错误消息透传', async () => {
    const lines: string[] = [];
    // 流式路径的 fetch 需返回 SSE；message_start 后接 error 事件（SDK 迭代时抛出）
    const errSse = sse([
        [
            'error',
            { type: 'error', error: { type: 'invalid_request_error', message: ERR_400_REASONING.error.message } },
        ],
    ]);
    const model = new DeepseekDiagChatModel({
        ...FIELDS,
        clientOptions: { fetch: (async () => errSse) as typeof fetch },
        diag: (line) => lines.push(line),
    });
    // 与 runner 生产路径一致：graph.stream 驱动 model.stream()（非 invoke 的非流式路径）
    await expect(
        (async () => {
            for await (const _chunk of await model.stream([new HumanMessage('hi')])) {
                // 消费到 error 事件即抛
            }
        })()
    ).rejects.toThrow();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('reasoning_content');
    expect(lines[0]).toContain('user(str):1');
});

test('流式 thinking 块：diag 记一次警告行', async () => {
    const lines: string[] = [];
    const body = sse([
        [
            'message_start',
            {
                type: 'message_start',
                message: {
                    id: 'msg_1',
                    type: 'message',
                    role: 'assistant',
                    model: 'deepseek-flash-official',
                    content: [],
                    stop_reason: null,
                    usage: { input_tokens: 1, output_tokens: 0 },
                },
            },
        ],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '推理中' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '2' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 1 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } }],
        ['message_stop', { type: 'message_stop' }],
    ]);
    const model = new DeepseekDiagChatModel({
        ...FIELDS,
        clientOptions: { fetch: (async () => body) as typeof fetch },
        diag: (line) => lines.push(line),
    });
    let text = '';
    for await (const chunk of await model.stream([new HumanMessage('1+1=?')])) {
        if (typeof chunk.content === 'string') text += chunk.content;
    }
    expect(text).toContain('2');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('thinking');
});

test('流式路径初始 HTTP 400 reasoning_content：diag 记录（请求创建期错误，终审 C1）', async () => {
    const lines: string[] = [];
    // fetch 直接返回 HTTP 400（非 200+SSE error 事件）——SDK 在构造 Stream 之前即抛 APIError，
    // 这是生产路径（runner graph.stream）上 reasoning_content 400 的真实形态
    const model = new DeepseekDiagChatModel({
        ...FIELDS,
        clientOptions: {
            fetch: (async () =>
                new Response(JSON.stringify(ERR_400_REASONING), {
                    status: 400,
                    headers: { 'content-type': 'application/json' },
                })) as typeof fetch,
        },
        diag: (line) => lines.push(line),
    });
    await expect(
        (async () => {
            for await (const _chunk of await model.stream([new HumanMessage('hi')])) {
                // 不会到达
            }
        })()
    ).rejects.toThrow();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('reasoning_content');
    expect(lines[0]).toContain('user(str):1');
});

test('流式包装保留 SDK Stream 的 controller（终审 M2：abort 可中止底层连接）', async () => {
    const body = sse([
        [
            'message_start',
            {
                type: 'message_start',
                message: {
                    id: 'msg_1',
                    type: 'message',
                    role: 'assistant',
                    model: 'deepseek-flash-official',
                    content: [],
                    stop_reason: null,
                    usage: { input_tokens: 1, output_tokens: 0 },
                },
            },
        ],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hi' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }],
        ['message_stop', { type: 'message_stop' }],
    ]);
    const model = new DeepseekDiagChatModel({
        ...FIELDS,
        clientOptions: { fetch: (async () => body) as typeof fetch },
    });
    const wrapped = await (
        model as unknown as {
            createStreamWithRetry: (req: unknown) => Promise<{ controller?: unknown }>;
        }
    ).createStreamWithRetry({ model: 'm', messages: [], max_tokens: 1 } as never);
    // 缺 controller 时 langchain 的 signal.aborted 分支会 undefined.abort() 抛 TypeError
    expect(wrapped.controller).toBeDefined();
});

// ── thinking 块 → reasoning_content 发送前变换（spec 2026-10-20 §2）──

test('normalizeAssistantThinking：thinking 块转为 reasoning_content 字段', () => {
    const out = normalizeAssistantThinking([
        { role: 'user', content: '你好' },
        {
            role: 'assistant',
            content: [
                { type: 'thinking', thinking: '第一步' },
                { type: 'text', text: '回答' },
                { type: 'tool_use', id: 'c1', name: 't', input: {} },
            ],
            tool_calls: [],
        },
    ]) as { role: string; content: { type: string }[]; reasoning_content?: string }[];
    expect(out[1].reasoning_content).toBe('第一步');
    expect(out[1].content.map((b) => b.type)).toEqual(['text', 'tool_use']);
    expect(out[0]).toEqual({ role: 'user', content: '你好' });
});

test('normalizeAssistantThinking：多 thinking 块按序拼接、纯 text 消息不动、幂等', () => {
    const assistant = {
        role: 'assistant',
        content: [
            { type: 'thinking', thinking: '甲' },
            { type: 'text', text: '答' },
            { type: 'thinking', thinking: '乙' },
        ],
    };
    const plain = { role: 'assistant', content: [{ type: 'text', text: '无思考' }] };
    const once = normalizeAssistantThinking([assistant, plain]) as { reasoning_content?: string }[];
    expect(once[0].reasoning_content).toBe('甲\n乙');
    expect(once[1]).toBe(plain); // 无 thinking 块原样返回（引用不变）
    const twice = normalizeAssistantThinking(once);
    expect(twice).toEqual(once); // 二次变换为空操作
});

// ── 请求尾部封尾（探针 2026-10-20 九阶段实证：网关拒绝以 assistant/tool_result 结尾的请求）──

test('sealRequestTail：尾 assistant 纯 text → 追加占位 user 消息', () => {
    const out = sealRequestTail([
        { role: 'user', content: '你好' },
        { role: 'assistant', content: [{ type: 'text', text: '好的' }] },
    ]) as { role: string; content?: unknown }[];
    expect(out).toHaveLength(3);
    expect(out[2].role).toBe('user');
    expect(typeof out[2].content).toBe('string');
});

test('sealRequestTail：尾 assistant 含未应答 tool_use → 紧跟合成 tool_result 再补占位 user', () => {
    const out = sealRequestTail([
        { role: 'user', content: '探索' },
        {
            role: 'assistant',
            content: [
                { type: 'text', text: '继续' },
                { type: 'tool_use', id: 'c2', name: 't', input: {} },
            ],
        },
    ]) as { role: string; content?: { type: string; tool_use_id?: string }[] }[];
    expect(out).toHaveLength(4);
    expect(out[2].role).toBe('user');
    expect(out[2].content?.[0].type).toBe('tool_result');
    expect(out[2].content?.[0].tool_use_id).toBe('c2');
    expect(out[3].role).toBe('user');
    expect(typeof out[3].content).toBe('string');
});

test('sealRequestTail：尾 user[tool_result]（悬空封尾形态）→ 补占位 user', () => {
    const out = sealRequestTail([
        { role: 'user', content: '探索' },
        {
            role: 'assistant',
            content: [
                { type: 'text', text: '继续' },
                { type: 'tool_use', id: 'c1', name: 't', input: {} },
            ],
        },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '结果' }] },
    ]) as { role: string; content?: unknown }[];
    expect(out).toHaveLength(4);
    expect(typeof out[3].content).toBe('string');
});

test('sealRequestTail：尾已是普通 user(str) → 原样不动', () => {
    const messages = [
        { role: 'user', content: '你好' },
        { role: 'assistant', content: [{ type: 'text', text: '好的' }] },
        { role: 'user', content: '继续' },
    ];
    const out = sealRequestTail(messages);
    expect(out).toEqual(messages);
    expect(out).toHaveLength(3);
});

test('sealRequestTail：tool_use 已被后续 tool_result 应答 → 不补合成结果', () => {
    const out = sealRequestTail([
        { role: 'user', content: '探索' },
        {
            role: 'assistant',
            content: [
                { type: 'text', text: '第一步' },
                { type: 'tool_use', id: 'c1', name: 't', input: {} },
            ],
        },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '结果' }] },
        { role: 'assistant', content: [{ type: 'text', text: '总结' }] },
    ]) as { role: string; content?: unknown }[];
    // 只有尾 assistant 的占位 user 一条追加，不重复合成 c1 的 tool_result
    expect(out).toHaveLength(5);
    expect((out[4] as { role: string }).role).toBe('user');
});

test('sealRequestTail：中间 assistant 未应答 + 尾 assistant text → 中间补 tool_result、尾补占位 user', () => {
    const out = sealRequestTail([
        { role: 'user', content: '探索' },
        {
            role: 'assistant',
            content: [
                { type: 'text', text: '第一步' },
                { type: 'tool_use', id: 'c1', name: 't', input: {} },
            ],
        },
        { role: 'user', content: '换个思路' },
        { role: 'assistant', content: [{ type: 'text', text: '好的' }] },
    ]) as { role: string; content?: { type: string; tool_use_id?: string }[] }[];
    expect(out).toHaveLength(6);
    expect(out[2].role).toBe('user');
    expect(out[2].content?.[0].type).toBe('tool_result');
    expect(out[2].content?.[0].tool_use_id).toBe('c1');
    expect(out[3].content).toBe('换个思路');
    expect(typeof (out[5] as { content?: unknown }).content).toBe('string');
});

test('端到端（非流式）：上一次响应含 thinking 块 → 下一次请求带 reasoning_content 且无 thinking 块', async () => {
    const bodies: string[] = [];
    const fetchCapture = (async (_url: unknown, init?: RequestInit) => {
        bodies.push(String(init?.body ?? ''));
        if (bodies.length === 1) {
            return new Response(
                JSON.stringify({
                    id: 'msg_1',
                    type: 'message',
                    role: 'assistant',
                    model: 'deepseek-flash-official',
                    content: [
                        { type: 'thinking', thinking: '推理内容' },
                        { type: 'text', text: '回答' },
                    ],
                    stop_reason: 'end_turn',
                    usage: { input_tokens: 1, output_tokens: 2 },
                }),
                { status: 200, headers: { 'content-type': 'application/json' } }
            );
        }
        return new Response(
            JSON.stringify({
                id: 'msg_2',
                type: 'message',
                role: 'assistant',
                model: 'deepseek-flash-official',
                content: [{ type: 'text', text: '好' }],
                stop_reason: 'end_turn',
                usage: { input_tokens: 1, output_tokens: 1 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
        );
    }) as typeof fetch;
    const model = new DeepseekDiagChatModel({ ...FIELDS, clientOptions: { fetch: fetchCapture } });
    await model.invoke([new HumanMessage('hi')]);
    await model.invoke([
        new HumanMessage('hi'),
        new AIMessage({ content: [{ type: 'thinking', thinking: '推理内容' }, { type: 'text', text: '回答' }] }),
    ]);
    const second = JSON.parse(bodies[1]) as {
        messages: { role: string; content: { type: string }[]; reasoning_content?: string }[];
    };
    const asst = second.messages.find((m) => m.role === 'assistant')!;
    expect(asst.reasoning_content).toBe('推理内容');
    expect(asst.content.some((b) => b.type === 'thinking')).toBe(false);
});

test('端到端（流式）：生产路径 stream 同样变换 thinking 块', async () => {
    const bodies: string[] = [];
    const body = sse([
        ['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } }],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }],
        ['message_stop', { type: 'message_stop' }],
    ]);
    const fetchCapture = (async (_url: unknown, init?: RequestInit) => {
        bodies.push(String(init?.body ?? ''));
        return body;
    }) as typeof fetch;
    const model = new DeepseekDiagChatModel({ ...FIELDS, clientOptions: { fetch: fetchCapture } });
    for await (const _chunk of await model.stream([
        new HumanMessage('hi'),
        new AIMessage({ content: [{ type: 'thinking', thinking: '流式推理' }, { type: 'text', text: '答' }] }),
    ])) {
        // 消费即可
    }
    const req = JSON.parse(bodies[0]) as {
        messages: { role: string; content: { type: string }[]; reasoning_content?: string }[];
    };
    const asst = req.messages.find((m) => m.role === 'assistant')!;
    expect(asst.reasoning_content).toBe('流式推理');
    expect(asst.content.some((b) => b.type === 'thinking')).toBe(false);
});

test('端到端（流式）：历史尾悬空 assistant（主管移交形态）→ 线上自动补合成 tool_result + 占位 user', async () => {
    const bodies: string[] = [];
    const body = sse([
        ['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } }],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }],
        ['message_stop', { type: 'message_stop' }],
    ]);
    const fetchCapture = (async (_url: unknown, init?: RequestInit) => {
        bodies.push(String(init?.body ?? ''));
        return body;
    }) as typeof fetch;
    const model = new DeepseekDiagChatModel({ ...FIELDS, clientOptions: { fetch: fetchCapture } });
    for await (const _chunk of await model.stream([
        new HumanMessage('探索这个站点'),
        new AIMessage({
            content: [
                { type: 'thinking', thinking: '移交前推理' },
                { type: 'text', text: '交给你了' },
                { type: 'tool_use', id: 'call_x', name: 'explore_sitemap', input: {} },
            ],
        }),
    ])) {
        // 消费即可
    }
    const req = JSON.parse(bodies[0]) as {
        messages: { role: string; content: { type: string; tool_use_id?: string }[] | string; reasoning_content?: string }[];
    };
    // thinking 已转 reasoning_content，content 不再含 thinking 块
    const asst = req.messages.find((m) => m.role === 'assistant')!;
    expect(asst.reasoning_content).toBe('移交前推理');
    expect(asst.content).not.toContainEqual(expect.objectContaining({ type: 'thinking' }));
    // 悬空 tool_use 已补合成 tool_result 紧跟其后
    const trIdx = req.messages.findIndex(
        (m) => m.role === 'user' && Array.isArray(m.content) && m.content[0]?.type === 'tool_result'
    );
    expect(trIdx).toBeGreaterThan(-1);
    expect((req.messages[trIdx].content as { tool_use_id?: string }[])[0].tool_use_id).toBe('call_x');
    // 尾消息是占位 user（字符串 content），线上不会以 assistant/tool_result 结尾
    const last = req.messages[req.messages.length - 1];
    expect(last.role).toBe('user');
    expect(typeof last.content).toBe('string');
    expect(last.content as string).toContain('接续上文');
});
