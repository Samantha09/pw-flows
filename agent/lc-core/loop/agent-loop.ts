/**
 * agent-loop——对标 OpenClaw agent-core 的双层循环核心。
 *
 * 结构逐条对照标杆（/usr/local/data/Projects/agent-core/src/agent-core/agent-loop.ts）：
 * - runAgentLoop/runAgentLoopContinue：入口，事件流收束保证（错误一律 pushLoopFailure）
 * - runLoop：外层循环（follow-up 续跑）+ 内层循环（steering 注入 → 流式回复 → 工具批处理）
 * - streamAssistantResponse：透传 assistant 事件流为 message_start/update/end 序列
 * - executeToolCalls：sequential/parallel 两路，parallel 下 start/prepare 按声明顺序、execute 并发、结果按声明顺序
 * - terminate 语义：一批工具结果全部 terminate=true 才提前终止内层循环
 */
import {
    EMPTY_USAGE,
    type AgentMessage,
    type AssistantMessage,
    type ContentBlock,
    type ToolResultMessage,
} from '../llm/message';
import { EventStream } from '../llm/stream';
import { validateToolArguments } from '../tools/tool';
import type { AgentEvent } from './events';
import {
    type AgentContext,
    type AgentLoopConfig,
    type AgentToolLike,
    type AfterToolCallResult,
    type ToolCallBlock,
} from './config';

/** 事件出口：loop 内部统一通过它发射事件（直接绑定到流） */
type AgentEventSink = (event: AgentEvent) => Promise<void>;

/** 以新的 prompt 消息启动 agent 循环，返回 AgentEvent 异步流（agent_end 收束） */
export function runAgentLoop(
    prompts: AgentMessage[],
    context: AgentContext,
    config: AgentLoopConfig,
    signal?: AbortSignal,
): EventStream<AgentEvent, AgentMessage[]> {
    if (!config.streamFn) {
        throw new Error('AgentLoopConfig 缺少 streamFn：请通过 streamWithLangChain(chatModel) 注入');
    }
    const stream = createAgentStream();
    void runAgentLoopInner(prompts, context, config, async (event) => {
        stream.push(event);
    }, signal).catch((error: unknown) => {
        pushLoopFailure(stream, config, error, signal?.aborted === true);
    });
    return stream;
}

/** 从当前上下文继续循环（重试场景）：末条消息必须是 user/toolResult */
export function runAgentLoopContinue(
    context: AgentContext,
    config: AgentLoopConfig,
    signal?: AbortSignal,
): EventStream<AgentEvent, AgentMessage[]> {
    if (context.messages.length === 0) {
        throw new Error('无法继续：上下文中没有消息');
    }
    if (context.messages[context.messages.length - 1].role === 'assistant') {
        throw new Error('无法从 assistant 消息继续循环');
    }
    if (!config.streamFn) {
        throw new Error('AgentLoopConfig 缺少 streamFn：请通过 streamWithLangChain(chatModel) 注入');
    }
    const stream = createAgentStream();
    void runAgentLoopContinueInner(context, config, async (event) => {
        stream.push(event);
    }, signal).catch((error: unknown) => {
        pushLoopFailure(stream, config, error, signal?.aborted === true);
    });
    return stream;
}

/** 运行以 prompt 启动的循环，事件经 sink 发射，返回新增消息 */
async function runAgentLoopInner(
    prompts: AgentMessage[],
    context: AgentContext,
    config: AgentLoopConfig,
    emit: AgentEventSink,
    signal?: AbortSignal,
): Promise<AgentMessage[]> {
    const newMessages: AgentMessage[] = [...prompts];
    const currentContext: AgentContext = {
        ...context,
        messages: [...context.messages, ...prompts],
    };

    await emit({ type: 'agent_start' });
    await emit({ type: 'turn_start' });
    for (const prompt of prompts) {
        await emit({ type: 'message_start', message: prompt });
        await emit({ type: 'message_end', message: prompt });
    }

    await runLoop(currentContext, newMessages, config, signal, emit);
    return newMessages;
}

/** 在既有上下文上继续循环，只发射新产生的消息 */
async function runAgentLoopContinueInner(
    context: AgentContext,
    config: AgentLoopConfig,
    emit: AgentEventSink,
    signal?: AbortSignal,
): Promise<AgentMessage[]> {
    const newMessages: AgentMessage[] = [];
    const currentContext: AgentContext = { ...context };

    await emit({ type: 'agent_start' });
    await emit({ type: 'turn_start' });

    await runLoop(currentContext, newMessages, config, signal, emit);
    return newMessages;
}

function createAgentStream(): EventStream<AgentEvent, AgentMessage[]> {
    return new EventStream<AgentEvent, AgentMessage[]>(
        (event) => event.type === 'agent_end',
        (event) => (event.type === 'agent_end' ? event.messages : []),
    );
}

/** 失败/中止兜底消息（标杆 createLoopFailureMessage） */
function createLoopFailureMessage(config: AgentLoopConfig, error: unknown, aborted: boolean): AssistantMessage {
    return {
        role: 'assistant',
        content: [{ type: 'text', text: '' }],
        provider: config.model.provider,
        model: config.model.model,
        usage: { ...EMPTY_USAGE },
        stopReason: aborted ? 'aborted' : 'error',
        errorMessage: error instanceof Error ? error.message : String(error),
        timestamp: Date.now(),
    };
}

/**
 * 失败收束（标杆 pushLoopFailure）：与 abort 收束同理，补齐
 * message_start/message_end/turn_end/agent_end 完整序列，消费端一定能等到 agent_end。
 */
function pushLoopFailure(
    stream: EventStream<AgentEvent, AgentMessage[]>,
    config: AgentLoopConfig,
    error: unknown,
    aborted: boolean,
): void {
    const failureMessage = createLoopFailureMessage(config, error, aborted);
    stream.push({ type: 'message_start', message: failureMessage });
    stream.push({ type: 'message_end', message: failureMessage });
    stream.push({ type: 'turn_end', message: failureMessage, toolResults: [] });
    stream.push({ type: 'agent_end', messages: [failureMessage] });
}

/** 把 text_delta 增量落到 assistant 消息快照（标杆 appendTextDeltaToAssistantMessage） */
function appendTextDeltaToAssistantMessage(
    message: AssistantMessage,
    contentIndex: number,
    delta: string,
): AssistantMessage {
    const content = [...message.content];
    const current = content[contentIndex];
    content[contentIndex] =
        current?.type === 'text' ? { ...current, text: current.text + delta } : { type: 'text', text: delta };
    return { ...message, content };
}

/** 事件 → 消息快照更新：标杆只有 text_delta 需要特殊处理，其余沿用 partial */
function resolveAssistantMessageUpdate(
    event: import('../llm/stream').AssistantMessageEvent,
    currentMessage: AssistantMessage,
): AssistantMessage {
    if (event.type === 'text_delta') {
        return appendTextDeltaToAssistantMessage(currentMessage, event.contentIndex, event.delta);
    }
    return currentMessage;
}

/**
 * 主循环（标杆 runLoop）：外层循环处理 follow-up 续跑，
 * 内层循环一轮 = LLM 回复 + 工具批处理，期间穿插 steering 注入。
 */
async function runLoop(
    initialContext: AgentContext,
    newMessages: AgentMessage[],
    initialConfig: AgentLoopConfig,
    signal: AbortSignal | undefined,
    emit: AgentEventSink,
): Promise<void> {
    let currentContext = initialContext;
    let config = initialConfig;
    let firstTurn = true;
    let turnOpen = true;
    // 循环开始时先轮询 steering（用户可能在等待期间输入了新内容）
    let pendingMessages: AgentMessage[] = (await config.getSteeringMessages?.()) || [];

    /** abort 收束：落一条 aborted 兜底消息进 newMessages（标杆刻意不进 context，
     * 避免会话后处理基于它做压缩/续跑），补齐完整事件序列后返回 true */
    const stopIfAborted = async (): Promise<boolean> => {
        if (!signal?.aborted) {
            return false;
        }
        const abortedMessage = createLoopFailureMessage(
            config,
            signal.reason instanceof Error ? signal.reason : new Error('Agent 运行被中止'),
            true,
        );
        newMessages.push(abortedMessage);
        if (!turnOpen) {
            await emit({ type: 'turn_start' });
            turnOpen = true;
        }
        await emit({ type: 'message_start', message: abortedMessage });
        await emit({ type: 'message_end', message: abortedMessage });
        await emit({ type: 'turn_end', message: abortedMessage, toolResults: [] });
        turnOpen = false;
        await emit({ type: 'agent_end', messages: newMessages });
        return true;
    };

    // 外层循环：agent 本要停止、但队列里又来了后续消息时继续跑
    for (;;) {
        let hasMoreToolCalls = true;

        // 内层循环
        while (hasMoreToolCalls || pendingMessages.length > 0) {
            if (await stopIfAborted()) {
                return;
            }

            if (!firstTurn) {
                await emit({ type: 'turn_start' });
                turnOpen = true;
            } else {
                firstTurn = false;
            }

            // 注入待处理消息（在下一次 assistant 回复前进入上下文）
            if (pendingMessages.length > 0) {
                for (const message of pendingMessages) {
                    await emit({ type: 'message_start', message });
                    await emit({ type: 'message_end', message });
                    currentContext.messages.push(message);
                    newMessages.push(message);
                }
            }

            if (await stopIfAborted()) {
                return;
            }

            // 流式获取 assistant 回复
            const message = await streamAssistantResponse(currentContext, config, signal, emit);
            newMessages.push(message);

            if (message.stopReason === 'error' || message.stopReason === 'aborted') {
                await emit({ type: 'turn_end', message, toolResults: [] });
                await emit({ type: 'agent_end', messages: newMessages });
                return;
            }

            // 工具批处理
            const toolCalls = message.content.filter((c) => c.type === 'toolCall');
            const toolResults: ToolResultMessage[] = [];
            hasMoreToolCalls = false;
            if (toolCalls.length > 0) {
                const executedToolBatch = await executeToolCalls(currentContext, message, toolCalls, config, signal, emit);
                toolResults.push(...executedToolBatch.messages);
                hasMoreToolCalls = !executedToolBatch.terminate;

                for (const result of toolResults) {
                    currentContext.messages.push(result);
                    newMessages.push(result);
                }
            }

            await emit({ type: 'turn_end', message, toolResults });
            turnOpen = false;
            if (await stopIfAborted()) {
                return;
            }

            const nextTurnContext = { message, toolResults, context: currentContext, newMessages };
            const nextTurnSnapshot = await config.prepareNextTurn?.(nextTurnContext);
            if (nextTurnSnapshot) {
                currentContext = nextTurnSnapshot.context ?? currentContext;
                config = { ...config, model: nextTurnSnapshot.model ?? config.model };
            }
            if (await stopIfAborted()) {
                return;
            }

            if (await config.shouldStopAfterTurn?.(nextTurnContext)) {
                await emit({ type: 'agent_end', messages: newMessages });
                return;
            }

            pendingMessages = (await config.getSteeringMessages?.()) || [];
            if (await stopIfAborted()) {
                return;
            }
        }

        const followUpMessages = (await config.getFollowUpMessages?.()) || [];
        if (followUpMessages.length > 0) {
            // 后续消息在某轮本应结束时才到达；走与 steering 相同的注入路径，保证事件顺序一致
            pendingMessages = followUpMessages;
            continue;
        }

        break;
    }

    await emit({ type: 'agent_end', messages: newMessages });
}

/**
 * 从 LLM 流式获取 assistant 回复（标杆 streamAssistantResponse）。
 * AgentMessage[] → 发给 LLM 的消息转换就发生在这里。
 * 流内 error 事件向外抛（由入口 catch 走 pushLoopFailure），事件序列由顶层补齐。
 */
async function streamAssistantResponse(
    context: AgentContext,
    config: AgentLoopConfig,
    signal: AbortSignal | undefined,
    emit: AgentEventSink,
): Promise<AssistantMessage> {
    let messages = context.messages;
    if (config.transformContext) {
        messages = await config.transformContext(messages, signal);
    }

    // convertToLlm 缺省时用恒等转换：StreamFn（如 LangChain 适配器）直接消费 AgentMessage[]
    const convertToLlm = config.convertToLlm ?? ((m: AgentMessage[]) => m as unknown[]);
    const llmMessages = await convertToLlm(messages);

    const llmContext = {
        systemPrompt: context.systemPrompt,
        messages: llmMessages as AgentMessage[],
        tools: (context.tools ?? []).map((t) => ({ name: t.name, description: t.description })),
    };

    const response = config.streamFn!(config.model, llmContext, { signal });

    // error 事件会使 result() 拒绝；本函数走事件流消费，不 await result()，
    // 预先挂一个吞错处理器避免 unhandled rejection（直接 await result() 的消费者仍收到拒绝）
    void response.result().catch(() => undefined);

    let partialMessage: AssistantMessage | null = null;
    let addedPartial = false;

    for await (const event of response) {
        switch (event.type) {
            case 'start': {
                const message = event.partial;
                partialMessage = message;
                context.messages.push(message);
                addedPartial = true;
                await emit({ type: 'message_start', message: { ...message } });
                break;
            }
            case 'text_start':
            case 'text_delta':
            case 'text_end':
            case 'thinking_start':
            case 'thinking_delta':
            case 'thinking_end':
            case 'toolcall_start':
            case 'toolcall_delta':
            case 'toolcall_end': {
                if (partialMessage) {
                    const message = resolveAssistantMessageUpdate(event, partialMessage);
                    partialMessage = message;
                    context.messages[context.messages.length - 1] = message;
                    await emit({ type: 'message_update', assistantMessageEvent: event, message: { ...message } });
                }
                break;
            }
            case 'done': {
                const finalMessage = event.message;
                if (addedPartial) {
                    context.messages[context.messages.length - 1] = finalMessage;
                } else {
                    context.messages.push(finalMessage);
                    await emit({ type: 'message_start', message: { ...finalMessage } });
                }
                await emit({ type: 'message_end', message: finalMessage });
                return finalMessage;
            }
            case 'error': {
                // 标杆语义：error 事件转为 stopReason=error 的定稿消息，替换 partial 并走
                // runLoop 既有的 error 收束分支——message_start/end 配对完整、
                // agent_end 携带全量 newMessages、Continue 路径的共享 messages 不留半截假成功消息
                const failureMessage = createLoopFailureMessage(config, event.error, false);
                if (addedPartial) {
                    context.messages[context.messages.length - 1] = failureMessage;
                } else {
                    context.messages.push(failureMessage);
                    await emit({ type: 'message_start', message: { ...failureMessage } });
                }
                await emit({ type: 'message_end', message: failureMessage });
                return failureMessage;
            }
        }
    }

    // 流异常终止（无 done/error）：防御性兜底，保持契约「必有定稿消息」
    const finalMessage = partialMessage ?? createLoopFailureMessage(config, new Error('LLM 流异常终止'), false);
    if (addedPartial) {
        context.messages[context.messages.length - 1] = finalMessage;
    } else {
        context.messages.push(finalMessage);
        await emit({ type: 'message_start', message: { ...finalMessage } });
    }
    await emit({ type: 'message_end', message: finalMessage });
    return finalMessage;
}

/** 工具批处理结果 */
interface ExecutedToolCallBatch {
    messages: ToolResultMessage[];
    terminate: boolean;
}

/** 定稿的工具调用结果：terminate 仅来自 afterToolCall 钩子 */
interface FinalizedToolCallOutcome {
    toolCall: ToolCallBlock;
    content: ContentBlock[];
    isError: boolean;
    terminate: boolean;
}

type FinalizedToolCallEntry = FinalizedToolCallOutcome | (() => Promise<FinalizedToolCallOutcome>);

/**
 * terminate 语义（标杆 shouldTerminateToolBatch）：一批中只要有一条未标记 terminate
 * 就返回 false；全部 terminate=true 才终止内层循环（典型场景：/exit 类工具要求立即收尾）。
 */
function shouldTerminateToolBatch(finalizedCalls: FinalizedToolCallOutcome[]): boolean {
    return finalizedCalls.length > 0 && finalizedCalls.every((finalized) => finalized.terminate === true);
}

/** 构造错误 toolResult 内容块 */
function createErrorToolContent(message: string): ContentBlock[] {
    return [{ type: 'text', text: message }];
}

/**
 * 执行 assistant 消息中的工具调用（标杆 executeToolCalls）。
 * 复刻版无 deferred tool 解析；parallel 模式的降级规则（遇 sequential 工具整批转串行）
 * 在复刻版中不实现——AgentToolLike 无 executionMode 字段，ledger 有记录。
 */
async function executeToolCalls(
    currentContext: AgentContext,
    assistantMessage: AssistantMessage,
    toolCalls: ToolCallBlock[],
    config: AgentLoopConfig,
    signal: AbortSignal | undefined,
    emit: AgentEventSink,
): Promise<ExecutedToolCallBatch> {
    if (config.toolExecution === 'sequential') {
        return executeToolCallsSequential(currentContext, assistantMessage, toolCalls, config, signal, emit);
    }
    return executeToolCallsParallel(currentContext, assistantMessage, toolCalls, config, signal, emit);
}

/** prepare 结果：immediate 直接给错误 outcome；prepared 进入执行阶段 */
type PrepareOutcome =
    | { kind: 'prepared'; toolCall: ToolCallBlock; tool: AgentToolLike; args: unknown }
    | { kind: 'immediate'; content: ContentBlock[]; isError: true };

async function prepareToolCall(
    currentContext: AgentContext,
    assistantMessage: AssistantMessage,
    toolCall: ToolCallBlock,
    config: AgentLoopConfig,
    signal: AbortSignal | undefined,
): Promise<PrepareOutcome> {
    try {
        const tool = currentContext.tools?.find((t) => t.name === toolCall.name);
        if (!tool) {
            return { kind: 'immediate', content: createErrorToolContent(`工具未找到: ${toolCall.name}`), isError: true };
        }
        const validatedArgs = validateToolArguments(tool, toolCall.arguments);
        if (config.beforeToolCall) {
            const beforeResult = await config.beforeToolCall({
                assistantMessage,
                toolCall,
                args: validatedArgs,
                context: currentContext,
            });
            if (signal?.aborted) {
                return { kind: 'immediate', content: createErrorToolContent('操作被中止'), isError: true };
            }
            if (beforeResult?.block) {
                return {
                    kind: 'immediate',
                    content: createErrorToolContent(beforeResult.reason || '工具调用被阻断'),
                    isError: true,
                };
            }
        }
        if (signal?.aborted) {
            return { kind: 'immediate', content: createErrorToolContent('操作被中止'), isError: true };
        }
        return { kind: 'prepared', toolCall, tool, args: validatedArgs };
    } catch (error) {
        return {
            kind: 'immediate',
            content: createErrorToolContent(error instanceof Error ? error.message : String(error)),
            isError: true,
        };
    }
}

/** 执行阶段结果 */
interface ExecutedToolCallOutcome {
    content: ContentBlock[];
    isError: boolean;
}

async function executePreparedToolCall(prepared: Extract<PrepareOutcome, { kind: 'prepared' }>, signal?: AbortSignal): Promise<ExecutedToolCallOutcome> {
    try {
        const content = await prepared.tool.execute(prepared.args, { signal });
        return { content, isError: false };
    } catch (error) {
        return {
            content: createErrorToolContent(error instanceof Error ? error.message : String(error)),
            isError: true,
        };
    }
}

/** afterToolCall 钩子：逐字段覆盖（无深合并），terminate 记录在定稿结果上 */
async function finalizeExecutedToolCall(
    currentContext: AgentContext,
    assistantMessage: AssistantMessage,
    prepared: Extract<PrepareOutcome, { kind: 'prepared' }>,
    executed: ExecutedToolCallOutcome,
    config: AgentLoopConfig,
): Promise<FinalizedToolCallOutcome> {
    let content = executed.content;
    let isError = executed.isError;
    let terminate = false;

    if (config.afterToolCall) {
        try {
            const afterResult: AfterToolCallResult | void = await config.afterToolCall({
                assistantMessage,
                toolCall: prepared.toolCall,
                args: prepared.args,
                result: {
                    role: 'toolResult',
                    toolCallId: prepared.toolCall.id,
                    toolName: prepared.toolCall.name,
                    content,
                    isError,
                    timestamp: Date.now(),
                },
                isError,
                context: currentContext,
            });
            if (afterResult) {
                content = afterResult.content ?? content;
                isError = afterResult.isError ?? isError;
                terminate = afterResult.terminate ?? false;
            }
        } catch (error) {
            content = createErrorToolContent(error instanceof Error ? error.message : String(error));
            isError = true;
        }
    }

    return { toolCall: prepared.toolCall, content, isError, terminate };
}

/** 定稿结果 → toolResult 消息 */
function createToolResultMessage(finalized: FinalizedToolCallOutcome): ToolResultMessage {
    return {
        role: 'toolResult',
        toolCallId: finalized.toolCall.id,
        toolName: finalized.toolCall.name,
        content: finalized.content,
        isError: finalized.isError,
        timestamp: Date.now(),
    };
}

async function emitToolExecutionEnd(
    assistantMessage: AssistantMessage,
    finalized: FinalizedToolCallOutcome,
    emit: AgentEventSink,
): Promise<void> {
    await emit({
        type: 'tool_execution_end',
        assistantMessage,
        toolCall: finalized.toolCall,
        result: createToolResultMessage(finalized),
        isError: finalized.isError,
    });
}

async function emitToolResultMessage(toolResultMessage: ToolResultMessage, emit: AgentEventSink): Promise<void> {
    await emit({ type: 'message_start', message: toolResultMessage });
    await emit({ type: 'message_end', message: toolResultMessage });
}

/** 串行执行：按声明顺序逐个 prepare → execute → finalize */
async function executeToolCallsSequential(
    currentContext: AgentContext,
    assistantMessage: AssistantMessage,
    toolCalls: ToolCallBlock[],
    config: AgentLoopConfig,
    signal: AbortSignal | undefined,
    emit: AgentEventSink,
): Promise<ExecutedToolCallBatch> {
    const finalizedCalls: FinalizedToolCallOutcome[] = [];
    const messages: ToolResultMessage[] = [];

    for (const toolCall of toolCalls) {
        await emit({ type: 'tool_execution_start', assistantMessage, toolCall });

        const preparation = await prepareToolCall(currentContext, assistantMessage, toolCall, config, signal);
        let finalized: FinalizedToolCallOutcome;
        if (preparation.kind === 'immediate') {
            finalized = { toolCall, content: preparation.content, isError: preparation.isError, terminate: false };
        } else {
            const executed = await executePreparedToolCall(preparation, signal);
            finalized = await finalizeExecutedToolCall(currentContext, assistantMessage, preparation, executed, config);
        }

        await emitToolExecutionEnd(assistantMessage, finalized, emit);
        const toolResultMessage = createToolResultMessage(finalized);
        await emitToolResultMessage(toolResultMessage, emit);
        finalizedCalls.push(finalized);
        messages.push(toolResultMessage);

        if (signal?.aborted) {
            break;
        }
    }

    return { messages, terminate: shouldTerminateToolBatch(finalizedCalls) };
}

/**
 * 并发执行（标杆 executeToolCallsParallel）：
 * tool_execution_start / prepare 仍按工具调用声明顺序逐个同步走完，
 * 真正的 execute 在循环结束后才并发启动（Promise.all 保持入参顺序），
 * 因此 tool_result 消息与工具调用声明顺序一致，事件序列确定。
 */
async function executeToolCallsParallel(
    currentContext: AgentContext,
    assistantMessage: AssistantMessage,
    toolCalls: ToolCallBlock[],
    config: AgentLoopConfig,
    signal: AbortSignal | undefined,
    emit: AgentEventSink,
): Promise<ExecutedToolCallBatch> {
    const finalizedCalls: FinalizedToolCallEntry[] = [];

    for (const toolCall of toolCalls) {
        await emit({ type: 'tool_execution_start', assistantMessage, toolCall });

        const preparation = await prepareToolCall(currentContext, assistantMessage, toolCall, config, signal);
        if (preparation.kind === 'immediate') {
            const finalized: FinalizedToolCallOutcome = {
                toolCall,
                content: preparation.content,
                isError: preparation.isError,
                terminate: false,
            };
            await emitToolExecutionEnd(assistantMessage, finalized, emit);
            finalizedCalls.push(finalized);
            if (signal?.aborted) {
                break;
            }
            continue;
        }

        finalizedCalls.push(async () => {
            const executed = await executePreparedToolCall(preparation, signal);
            const finalized = await finalizeExecutedToolCall(currentContext, assistantMessage, preparation, executed, config);
            await emitToolExecutionEnd(assistantMessage, finalized, emit);
            return finalized;
        });
        if (signal?.aborted) {
            break;
        }
    }

    const orderedFinalizedCalls = await Promise.all(
        finalizedCalls.map((entry) => (typeof entry === 'function' ? entry() : Promise.resolve(entry))),
    );
    const messages: ToolResultMessage[] = [];
    for (const finalized of orderedFinalizedCalls) {
        const toolResultMessage = createToolResultMessage(finalized);
        await emitToolResultMessage(toolResultMessage, emit);
        messages.push(toolResultMessage);
    }

    return { messages, terminate: shouldTerminateToolBatch(orderedFinalizedCalls) };
}
