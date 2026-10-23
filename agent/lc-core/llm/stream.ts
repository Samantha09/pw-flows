/**
 * 流式事件协议与通用事件流——对标 OpenClaw llm-core 的 AssistantMessageEvent + EventStream。
 * 事件覆盖一条 assistant 消息的完整生命周期：
 * start → (text_* | thinking_* | toolcall_*)* → done | error
 */
import type { AssistantMessage } from './message';

/** 一条 assistant 消息生命周期内的流式事件判别联合 */
export type AssistantMessageEvent =
    | { type: 'start'; partial: AssistantMessage }
    | { type: 'text_start'; contentIndex: number }
    | { type: 'text_delta'; contentIndex: number; delta: string }
    | { type: 'text_end'; contentIndex: number }
    | { type: 'thinking_start'; contentIndex: number }
    | { type: 'thinking_delta'; contentIndex: number; delta: string }
    | { type: 'thinking_end'; contentIndex: number }
    | { type: 'toolcall_start'; contentIndex: number; toolCallId: string; toolCallName: string }
    | { type: 'toolcall_delta'; contentIndex: number; delta: string }
    | { type: 'toolcall_end'; contentIndex: number }
    | { type: 'done'; message: AssistantMessage }
    | { type: 'error'; error: Error };

/**
 * 通用异步可迭代事件流，附带可独立 await 的终值。
 * 语义复刻标杆：push 事件给等待者或入队；isComplete 命中的事件同时收束流并解析终值；
 * end() 强制收束。先推送后迭代、先迭代后推送两种时序都保证顺序。
 */
export class EventStream<TEvent, TResult> implements AsyncIterable<TEvent> {
    private queue: TEvent[] = [];
    private waiting: ((value: IteratorResult<TEvent>) => void)[] = [];
    private done = false;
    private finalResultPromise: Promise<TResult>;
    private resolveFinalResult!: (result: TResult) => void;
    private rejectFinalResult!: (error: unknown) => void;
    private isComplete: (event: TEvent) => boolean;
    private extractResult: (event: TEvent) => TResult;

    constructor(isComplete: (event: TEvent) => boolean, extractResult: (event: TEvent) => TResult) {
        this.isComplete = isComplete;
        this.extractResult = extractResult;
        this.finalResultPromise = new Promise((resolve, reject) => {
            this.resolveFinalResult = resolve;
            this.rejectFinalResult = reject;
        });
    }

    push(event: TEvent): void {
        if (this.done) {
            return;
        }
        // 终止事件：先解析终值再投递，保证 result() 的等待者在事件消费前已可解除。
        // 提取器抛错（如 error 事件要求 result() 拒绝）转为终值拒绝，push 本身绝不外抛。
        if (this.isComplete(event)) {
            this.done = true;
            try {
                this.resolveFinalResult(this.extractResult(event));
            } catch (error) {
                this.rejectFinalResult(error);
            }
        }
        const waiter = this.waiting.shift();
        if (waiter) {
            waiter({ value: event, done: false });
        } else {
            this.queue.push(event);
        }
    }

    end(result?: TResult): void {
        this.done = true;
        if (result !== undefined) {
            this.resolveFinalResult(result);
        }
        while (this.waiting.length > 0) {
            const waiter = this.waiting.shift()!;
            waiter({ value: undefined as never, done: true });
        }
    }

    async *[Symbol.asyncIterator](): AsyncIterator<TEvent> {
        while (true) {
            if (this.queue.length > 0) {
                yield this.queue.shift()!;
            } else if (this.done) {
                return;
            } else {
                const result = await new Promise<IteratorResult<TEvent>>((resolve) => {
                    this.waiting.push(resolve);
                });
                if (result.done) {
                    return;
                }
                yield result.value;
            }
        }
    }

    /** 流的终值：由终止事件或 end() 显式值解析 */
    result(): Promise<TResult> {
        return this.finalResultPromise;
    }
}

/** 助手消息事件流：done/error 两种终止事件分别解析为定稿消息 / 拒绝 */
export class AssistantMessageEventStream extends EventStream<AssistantMessageEvent, AssistantMessage> {
    constructor() {
        super(
            (event) => event.type === 'done' || event.type === 'error',
            (event) => {
                if (event.type === 'done') {
                    return event.message;
                }
                if (event.type === 'error') {
                    throw event.error;
                }
                throw new Error(`非终止事件无法解析终值: ${(event as { type: string }).type}`);
            },
        );
    }
}

/** 供 provider 适配器与插件使用的工厂 */
export function createAssistantMessageEventStream(): AssistantMessageEventStream {
    return new AssistantMessageEventStream();
}
