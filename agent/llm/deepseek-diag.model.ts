/**
 * DeepseekDiagChatModel：deepseek_company 端点的诊断埋点子类。
 * 背景：TUI 实测主管移交 exploreAgent 后子 Agent 内部调用报
 * 400 "The 'reasoning_content' in the thinking mode must be passed back to the API"，
 * 但 6 组合成探针（dbg20-24）均无法复现——端点似乎在某些真实条件下才进入 thinking 模式。
 * 因此在两个网络接缝（completionWithRetry / createStreamWithRetry，均为 protected，源码实证）
 * 埋点：响应出现 thinking 块即记警告；请求被判 reasoning_content 类 400 时落请求结构摘要，
 * 下次复现时直接拿到根因证据。诊断只记录、不干预调用，sink 自身抛错被吞（spec §3）。
 */
import { ChatAnthropic } from '@langchain/anthropic';
import { AgentLogger } from '../utils/logger';

/** 诊断输出行；测试注入替换，默认写 agent-run.log（与 runner 同文件名）。 */
export type DiagSink = (line: string) => void;

/** 模块级默认 sink：cwd 下 agent-run.log；调用方以 outputRoot 运行 runner 时两处各写各的（spec §5 已知限制）。 */
const defaultLogger = new AgentLogger();

const defaultSink: DiagSink = (line) => {
    try {
        defaultLogger.log(line);
    } catch {
        // 诊断不得影响主流程
    }
};

/** 构造参数：与 ChatAnthropic 完全一致，另加可选 diag sink（测试注入替换）。 */
export type DeepseekDiagFields = ConstructorParameters<typeof ChatAnthropic>[0] & { diag?: DiagSink };

/** 请求结构摘要格式（spec §2.3）：
 * `user(str):1 assistant[text,tool_use]:1 | model=m max_tokens=4096 totalChars≈123 ⚠️ thinking块=1` */
export function summarizeAnthropicRequest(request: {
    model?: string;
    max_tokens?: number;
    messages?: unknown[];
}): string {
    const messages = Array.isArray(request.messages) ? request.messages : [];
    // 按 role+内容形状签名聚合计数，保持首次出现顺序
    const order: string[] = [];
    const counts = new Map<string, number>();
    let totalChars = 0;
    let thinkingBlocks = 0;
    for (const raw of messages) {
        const m = raw as { role?: string; content?: unknown; reasoning_content?: unknown };
        const role = typeof m.role === 'string' ? m.role : '?';
        let shape: string;
        if (Array.isArray(m.content)) {
            const types = [...new Set(m.content.map((b) => (b as { type?: string })?.type ?? '?'))];
            shape = `[${types.join(',')}]`;
            if (m.content.some((b) => (b as { type?: string })?.type === 'thinking')) thinkingBlocks++;
            totalChars += JSON.stringify(m.content).length;
        } else {
            shape = '(str)';
            totalChars += String(m.content ?? '').length;
        }
        if (m.reasoning_content) thinkingBlocks++;
        const sig = `${role}${shape}`;
        if (!counts.has(sig)) order.push(sig);
        counts.set(sig, (counts.get(sig) ?? 0) + 1);
    }
    const parts = order.map((sig) => `${sig}:${counts.get(sig)}`);
    const flag = thinkingBlocks > 0 ? '⚠️ ' : '';
    return (
        `${parts.join(' ') || '(无消息)'} | model=${request.model ?? '?'} ` +
        `max_tokens=${request.max_tokens ?? '?'} totalChars≈${totalChars} ${flag}thinking块=${thinkingBlocks}`
    );
}

/** reasoning_content 类 400 判定：消息含 reasoning_content 且（无 status 或 status=400）。
 * 流式 SSE error 事件不带 HTTP status，只对消息内容判定。 */
export function isReasoningContentError(err: unknown): boolean {
    const status = (err as { status?: number })?.status;
    const msg = err instanceof Error ? err.message : String(err);
    return msg.includes('reasoning_content') && (status === undefined || status === 400);
}

/**
 * 发送前变换：历史 assistant 消息里的 thinking 块转写为 DeepSeek 原生 reasoning_content 字段。
 * 背景（埋点实证，spec 2026-10-20）：deepseek 网关要求 thinking 模式的 assistant 消息必须带
 * reasoning_content 回传，Anthropic 风格 content 块不认 → 400。
 * 纯函数、幂等：浅拷贝消息对象，不改动入参引用；检查点里的 langchain 消息保持原样。
 */
export function normalizeAssistantThinking(messages: unknown[]): unknown[] {
    return messages.map((raw) => {
        const m = raw as { role?: string; content?: unknown; reasoning_content?: unknown };
        if (m?.role !== 'assistant' || !Array.isArray(m.content)) return raw;
        const thinkingTexts: string[] = [];
        const rest = m.content.filter((b) => {
            const block = b as { type?: string; thinking?: unknown };
            if (block?.type !== 'thinking') return true;
            thinkingTexts.push(String(block.thinking ?? ''));
            return false;
        });
        if (thinkingTexts.length === 0) return raw;
        const prev = typeof m.reasoning_content === 'string' ? m.reasoning_content : '';
        const content = rest.length > 0 ? rest : [{ type: 'text', text: '' }];
        return { ...m, content, reasoning_content: [prev, ...thinkingTexts].filter(Boolean).join('\n') };
    });
}

/**
 * 请求尾部封尾（探针 2026-10-20 八/九阶段实证）：
 * deepseek 网关拒绝「以 assistant 消息或 tool_result 消息结尾」的请求——
 * 即使尾 assistant 已带 reasoning_content 也报
 * 400 "The `reasoning_content` in the thinking mode must be passed back to the API"（T1/T2 10/10 复现）；
 * 补合成 tool_result 后仍以 tool_result 结尾同样 400（F2），必须再补占位 user（F3 5/5 通过）。
 * 背景：LangGraph 主管移交子 Agent 时，子 Agent 首请求的历史尾部常是主管的最后一条
 * assistant 消息（生产 12/12 次 400 的请求尾角色均为 assistant）。
 * 纯函数、不改动入参引用：
 * 1. assistant 消息里未被任何后续 tool_result 应答的 tool_use → 紧跟一条合成 tool_result；
 * 2. 转换后若尾消息不是「user 且 content 为字符串或含 text 块」→ 追加占位 user 消息。
 */
export function sealRequestTail(messages: unknown[]): unknown[] {
    // 收集全请求已应答的 tool_use_id（应答判定是全局的：出现在任意后续 user 消息即算应答）
    const answered = new Set<string>();
    for (const raw of messages) {
        const m = raw as { role?: string; content?: unknown };
        if (m?.role !== 'user' || !Array.isArray(m.content)) continue;
        for (const b of m.content as { type?: string; tool_use_id?: unknown }[]) {
            if (b?.type === 'tool_result' && typeof b.tool_use_id === 'string') answered.add(b.tool_use_id);
        }
    }
    // 第一遍：为未应答 tool_use 的合成 tool_result 登记，避免同 id 重复合成
    const synthesized = new Set<string>();
    const out: unknown[] = [];
    for (const raw of messages) {
        out.push(raw);
        const m = raw as { role?: string; content?: unknown };
        if (m?.role !== 'assistant' || !Array.isArray(m.content)) continue;
        const pending = (m.content as { type?: string; id?: unknown }[])
            .filter((b) => b?.type === 'tool_use' && typeof b.id === 'string' && !answered.has(b.id) && !synthesized.has(b.id))
            .map((b) => b.id as string);
        if (pending.length === 0) continue;
        for (const id of pending) synthesized.add(id);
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
                (tail.content as { type?: string }[]).some((b) => b?.type === 'text')));
    if (!tailOk) {
        out.push({ role: 'user', content: '（接续上文，请继续）' });
    }
    return out;
}
function eventHasThinking(event: unknown): boolean {
    const e = event as { type?: string; content_block?: { type?: string }; delta?: { type?: string } };
    return (
        (e.type === 'content_block_start' && e.content_block?.type === 'thinking') ||
        (e.type === 'content_block_delta' && e.delta?.type === 'thinking_delta')
    );
}

/** 非流式响应是否携带 thinking 块或 reasoning_content 字段。 */
function responseHasThinking(content: unknown, extra: unknown): boolean {
    if (extra && typeof extra === 'object' && 'reasoning_content' in (extra as Record<string, unknown>)) return true;
    return (
        Array.isArray(content) &&
        content.some((b) => (b as { type?: string })?.type === 'thinking')
    );
}

type CompletionArgs = Parameters<ChatAnthropic['completionWithRetry']>;
type StreamArgs = Parameters<ChatAnthropic['createStreamWithRetry']>;
// 用基类方法自身的返回类型，避免深导入 anthropic SDK 内部路径（package exports 未对外暴露，tsc 解析不到）
type CompletionResult = Awaited<ReturnType<ChatAnthropic['completionWithRetry']>>;
type StreamResult = Awaited<ReturnType<ChatAnthropic['createStreamWithRetry']>>;

export class DeepseekDiagChatModel extends ChatAnthropic {
    private readonly sink: DiagSink;

    constructor(fields: DeepseekDiagFields) {
        const { diag, ...rest } = fields;
        super(rest);
        this.sink = diag ?? defaultSink;
    }

    /** 诊断输出统一出口：sink 抛错吞掉，绝不影响主调用。 */
    private emit(line: string): void {
        try {
            this.sink(line);
        } catch {
            // 诊断不得影响主流程
        }
    }

    protected override async completionWithRetry(...args: CompletionArgs): Promise<CompletionResult> {
        const [request] = args;
        // 发送前变换：历史 thinking 块 → reasoning_content 字段 + 请求尾部封尾（诊断 emit 仍按原始结构计数）
        const normalized = {
            ...request,
            messages: Array.isArray(request.messages)
                ? sealRequestTail(normalizeAssistantThinking(request.messages))
                : request.messages,
        } as CompletionArgs[0];
        const forwarded = [normalized, ...args.slice(1)] as unknown as CompletionArgs;
        try {
            const response = await super.completionWithRetry(...forwarded);
            if (responseHasThinking(response.content, response)) {
                this.emit(`⚠️ deepseek 非流式响应出现 thinking：${summarizeAnthropicRequest(request)}`);
            }
            return response;
        } catch (err) {
            if (isReasoningContentError(err)) {
                const msg = err instanceof Error ? err.message : String(err);
                this.emit(`❌ deepseek reasoning_content 400：${summarizeAnthropicRequest(request)} | 错误：${msg.slice(0, 200)}`);
            }
            throw err;
        }
    }

    protected override async createStreamWithRetry(
        ...args: StreamArgs
    ): Promise<StreamResult> {
        const [request] = args;
        // 发送前变换：历史 thinking 块 → reasoning_content 字段 + 请求尾部封尾（诊断 emit 仍按原始结构计数）
        const normalized = {
            ...request,
            messages: Array.isArray(request.messages)
                ? sealRequestTail(normalizeAssistantThinking(request.messages))
                : request.messages,
        } as StreamArgs[0];
        const forwarded = [normalized, ...args.slice(1)] as unknown as StreamArgs;
        // 创建期的 HTTP 400（如 reasoning_content）在 Stream 构造前即抛——必须包进 try/catch，否则埋点漏掉生产故障形态（终审 C1）
        let raw: StreamResult;
        try {
            raw = await super.createStreamWithRetry(...forwarded);
        } catch (err) {
            if (isReasoningContentError(err)) {
                const msg = err instanceof Error ? err.message : String(err);
                this.emit(`❌ deepseek reasoning_content 400：${summarizeAnthropicRequest(request)} | 错误：${msg.slice(0, 200)}`);
            }
            throw err;
        }
        const emit = (line: string): void => this.emit(line);
        const wrapped = (async function* (): AsyncGenerator<never> {
            let thinkingReported = false;
            try {
                for await (const event of raw as unknown as AsyncIterable<unknown>) {
                    if (!thinkingReported && eventHasThinking(event)) {
                        thinkingReported = true;
                        emit(`⚠️ deepseek 流式响应出现 thinking：${summarizeAnthropicRequest(request)}`);
                    }
                    yield event as never;
                }
            } catch (err) {
                if (isReasoningContentError(err)) {
                    const msg = err instanceof Error ? err.message : String(err);
                    emit(`❌ deepseek reasoning_content 400：${summarizeAnthropicRequest(request)} | 错误：${msg.slice(0, 200)}`);
                }
                throw err;
            }
        })();
        // 包装生成器逐事件透传、错误原样重抛（引用不变）——runner 依赖错误类型分支（spec Review Focus 5）
        // 透传 SDK Stream 的 controller，否则 langchain 的 signal.aborted 分支 undefined.abort() 抛 TypeError 且底层连接不断（终审 M2）
        (wrapped as { controller?: unknown }).controller = (raw as { controller?: unknown }).controller;
        return wrapped as unknown as StreamResult;
    }
}
