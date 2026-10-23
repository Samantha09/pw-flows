/**
 * deepseek 公司网关兼容层——纯函数复刻。
 * 思路来源：agent/llm/deepseek-diag.model.ts（pw-flows 生产实证，spec 2026-10-20；
 * 根治见提交 f70392a / 20271e7）。本文件为学习性重新实现，操作 wire 格式消息
 * （Anthropic 协议的 role/content 块结构），不依赖 langchain 类型。
 *
 * 接线方式：这两个变换在出网前作用于请求体（ChatAnthropic 的 buildRequest 挂钩），
 * 仅 provider 为 deepseek 时启用；真实冒烟阶段接入。
 */

type WireMessage = Record<string, unknown>;
type WireBlock = { type?: string; [key: string]: unknown };

/**
 * 发送前变换：历史 assistant 消息里的 thinking 块转写为 DeepSeek 原生 reasoning_content 字段。
 * 背景（埋点实证）：deepseek 网关要求 thinking 模式的 assistant 消息必须带
 * reasoning_content 回传，Anthropic 风格 content 块不认 → 400。
 * 纯函数、幂等：浅拷贝消息对象，不改动入参引用。
 */
export function normalizeAssistantThinking(messages: unknown[]): unknown[] {
    return messages.map((raw) => {
        const m = raw as { role?: string; content?: unknown; reasoning_content?: unknown };
        if (m?.role !== 'assistant' || !Array.isArray(m.content)) {
            return raw;
        }
        const thinkingTexts: string[] = [];
        const rest = (m.content as WireBlock[]).filter((b) => {
            if (b?.type !== 'thinking') {
                return true;
            }
            thinkingTexts.push(String(b.thinking ?? ''));
            return false;
        });
        if (thinkingTexts.length === 0) {
            return raw;
        }
        const prev = typeof m.reasoning_content === 'string' ? m.reasoning_content : '';
        const content = rest.length > 0 ? rest : [{ type: 'text', text: '' }];
        return { ...m, content, reasoning_content: [prev, ...thinkingTexts].filter(Boolean).join('\n') };
    });
}

/**
 * 请求尾部封尾（探针八/九阶段实证）：
 * deepseek 网关拒绝「以 assistant 消息或 tool_result 消息结尾」的请求——
 * 即使尾 assistant 已带 reasoning_content 也报 400；补合成 tool_result 后仍以
 * tool_result 结尾同样 400，必须再补占位 user。
 * 纯函数、不改动入参引用：
 * 1. assistant 消息里未被任何后续 tool_result 应答的 tool_use → 紧跟一条合成 tool_result；
 * 2. 转换后若尾消息不是「user 且 content 为字符串或含 text 块」→ 追加占位 user 消息。
 */
export function sealRequestTail(messages: unknown[]): unknown[] {
    // 收集全请求已应答的 tool_use_id（应答判定是全局的：出现在任意后续 user 消息即算应答）
    const answered = new Set<string>();
    for (const raw of messages) {
        const m = raw as { role?: string; content?: unknown };
        if (m?.role !== 'user' || !Array.isArray(m.content)) {
            continue;
        }
        for (const b of m.content as WireBlock[]) {
            if (b?.type === 'tool_result' && typeof b.tool_use_id === 'string') {
                answered.add(b.tool_use_id);
            }
        }
    }
    // 第一遍：为未应答 tool_use 补合成 tool_result（同 id 不重复合成）
    const synthesized = new Set<string>();
    const out: unknown[] = [];
    for (const raw of messages) {
        out.push(raw);
        const m = raw as { role?: string; content?: unknown };
        if (m?.role !== 'assistant' || !Array.isArray(m.content)) {
            continue;
        }
        const pending = (m.content as WireBlock[])
            .filter(
                (b) =>
                    b?.type === 'tool_use' &&
                    typeof b.id === 'string' &&
                    !answered.has(b.id) &&
                    !synthesized.has(b.id),
            )
            .map((b) => b.id as string);
        if (pending.length === 0) {
            continue;
        }
        for (const id of pending) {
            synthesized.add(id);
        }
        out.push({
            role: 'user',
            content: pending.map((id) => ({
                type: 'tool_result',
                tool_use_id: id,
                content: '（该工具调用未执行，已跳过）',
            })),
        });
    }
    // 第二遍：尾消息必须为「user 且字符串 content 或含 text 块」，否则补占位 user
    const tail = out[out.length - 1] as { role?: string; content?: unknown } | undefined;
    const tailOk =
        tail?.role === 'user' &&
        (typeof tail.content === 'string' ||
            (Array.isArray(tail.content) &&
                (tail.content as WireBlock[]).some((b) => b?.type === 'text')));
    if (!tailOk) {
        out.push({ role: 'user', content: '（接续上文，请继续）' });
    }
    return out;
}
