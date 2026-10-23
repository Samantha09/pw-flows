/**
 * REPL 输入解析与交互循环。
 * feedLine 为纯函数，把「续行累积 / 内建命令识别 / 粘贴整块」逻辑与 I/O 解耦，便于单测；
 * runRepl 基于 Node readline 驱动会话。
 */
import * as readline from 'readline';
import type { AgentState } from '../state';
import type { ConfirmAnswer, ConfirmRequest } from './tool-guard';

export type { ConfirmAnswer } from './tool-guard';
import type { TurnHandlers, TurnOptions } from './runner';
import type { UiEvent } from './events';

/** REPL 依赖的会话接口（结构化匹配 ChatRunner）。 */
export interface ReplSession {
    readonly state: AgentState;
    readonly messages: { length: number };
    reset(): void;
    listTools(): { name: string; description: string }[];
    turn(input: string, opts?: TurnOptions & TurnHandlers): Promise<void>;
    /** 手动触发浏览器连接与登录（懒连接会话）；缺省表示不支持 */
    connect?(): Promise<void>;
    /** 设定会话目标站点（/target 命令）；缺省表示不支持 */
    setTarget?(url: string): void;
    /**
     * 统一事件流订阅（spec 2026-10-21 §4.1，OpenHands 模式）：TUI 状态栏/任务列表
     * 的驱动源；缺省表示会话不产生事件（旧实现，界面走默认值）。
     */
    events?: {
        subscribe(fn: (e: UiEvent) => void): () => void;
    };
}

export const MAIN_PROMPT = 'pw-flows> ';
export const CONT_PROMPT = '...> ';

/** 续行符 */
const CONTINUATION = '\\';
const COMMAND_RE = /^\/([A-Za-z]+)(?:\s+(.+))?$/;

export interface FeedResult {
    /** 累积到下一行的缓冲区（已剥离续行符） */
    nextBuffer: string;
    /** 提交给 ChatRunner 会话的整块文本 */
    submit?: string;
    /** 识别到的内建命令名（不含斜杠） */
    command?: string;
    /** 命令参数（如 /target <url> 的 URL 部分） */
    args?: string;
}

/**
 * 解析一行输入，决定「提交 / 续行 / 命令」。
 * - 含换行的整块（粘贴）→ 原样提交；
 * - 以续行符结尾 → 剥离后累积，不提交；
 * - 缓冲区为空且整行匹配 /xxx → 识别为内建命令；
 * - 其余 → 与已有缓冲区拼接后提交。
 */
export function feedLine(buffer: string, line: string): FeedResult {
    if (line.includes('\n')) {
        return { nextBuffer: '', submit: buffer ? `${buffer}\n${line}` : line };
    }

    if (line.endsWith(CONTINUATION)) {
        const piece = line.slice(0, -1);
        return { nextBuffer: buffer ? `${buffer}\n${piece}` : piece };
    }

    if (!buffer) {
        const matched = COMMAND_RE.exec(line.trim());
        if (matched) return { nextBuffer: '', command: matched[1].toLowerCase(), args: matched[2] };
    }

    return { nextBuffer: '', submit: buffer ? `${buffer}\n${line}` : line };
}

/** 回合进行中的提示符 */
export const RUNNING_PROMPT = '⏳ pw-flows> ';

/** 待发送队列上限 */
export const MAX_QUEUE = 50;

export type ReplMode = 'idle' | 'running' | 'confirming';

export type LineAction =
    | { kind: 'control'; command: 'stop' | 'clear' }
    | { kind: 'confirm'; answer: ConfirmAnswer }
    | { kind: 'enqueue'; text: string }
    | { kind: 'feed' }; // idle：交给 feedLine 处理

/** 依据 mode 决定一行输入的动作（纯函数，便于单测）。 */
export function decideLine(mode: ReplMode, line: string): LineAction {
    if (mode === 'running') {
        const t = line.trim();
        if (t === '/stop' || t === '/interrupt') return { kind: 'control', command: 'stop' };
        if (t === '/clear') return { kind: 'control', command: 'clear' };
        return { kind: 'enqueue', text: line };
    }
    if (mode === 'confirming') {
        const t = line.trim();
        if (/^y(es)?$/i.test(t)) return { kind: 'confirm', answer: true };
        if (t === 'a' || t === 'A') return { kind: 'confirm', answer: 'always' }; // 记住允许（持久化）
        return { kind: 'confirm', answer: false };
    }
    return { kind: 'feed' };
}

export interface ReplIo {
    input: NodeJS.ReadableStream;
    output: NodeJS.WritableStream;
}

const HELP_TEXT = `可用命令：
  /help        显示本帮助
  /status      查看当前会话状态摘要（站点地图、产物、测试结果、目标站点）
  /target <url> 设定会话目标站点（http(s)://…，对话中给出的 URL 也会自动识别）
  /tools       列出当前可用工具
  /doctor      调 diagnoseAgent 排查当前问题（读运行日志与会话状态，出根因分析）
  /reset       清空对话历史（保留页面与环境）
  /login       手动连接浏览器并完成登录（通常工具调用时会自动连接）
  /stop        打断正在运行的回合（别名 /interrupt）
  /clear       清空待发送队列
  /exit        退出（别名 /quit）
提示：回合进行中仍可继续输入，提交的行会排队等待本轮结束后自动执行；以 \\ 结尾可续行；多行粘贴会整体作为一条输入。
提示：TUI 中按 Ctrl+O 进入复制模式，历史消息以纯文本输出供终端选择复制。`;

/**
 * /doctor 手动入口与回合失败后自动调起的诊断指令（spec 2026-10-20 diagnoseAgent §3）。
 * 两者都只是一条发给主管的用户消息——主管据文本里的「调 diagnoseAgent」转派。
 */
export const DOCTOR_INSTRUCTION =
    '（系统指令：请调 diagnoseAgent 排查当前问题：读运行日志与会话状态，给出根因分析与修复建议。）';
const AUTO_DIAGNOSE_INSTRUCTION =
    '（系统指令：上轮回合失败，错误如上。请调 diagnoseAgent 排查根因并给出修复建议。）';

/** 防连锁判定：本条输入本身就是诊断指令时，其失败不再触发自动调起。 */
function isDiagnoseInstruction(input: string): boolean {
    return input === DOCTOR_INSTRUCTION || input === AUTO_DIAGNOSE_INSTRUCTION;
}

/** 状态摘要，供 /status 展示。 */
function describeState(session: ReplSession): string {
    const { state } = session;
    const passed = state.testResults.filter((t) => t.success).length;
    return [
        '会话状态：',
        `  目标站点：${state.targetUrl ?? '未设置（用 /target <url> 指定，或在对话中给出站点 URL）'}`,
        `  站点地图：${state.sitemap.length} 个页面`,
        `  生成 page：${state.generatedPages.length} 个`,
        `  生成 route/spec：${state.generatedRoutes.length}/${state.generatedSpecs.length} 个`,
        `  测试结果：${state.testResults.length} 次（通过 ${passed}）`,
        `  当前计划：${state.currentPlan ? `${state.currentPlan.steps.length} 步` : '无'}`,
        `  对话历史：${session.messages.length} 条消息`,
    ].join('\n');
}

const QUEUE_PREVIEW_LEN = 40;

/** 队列回显用的单行预览（截断到 40 字符）。 */
function preview(text: string): string {
    const oneLine = text.replace(/\n/g, ' ');
    return oneLine.length > QUEUE_PREVIEW_LEN ? `${oneLine.slice(0, QUEUE_PREVIEW_LEN)}…` : oneLine;
}

export interface ReplControllerOptions {
    session: ReplSession;
    /** 回显一行文本 */
    out: (text: string) => void;
    /** 设置并重绘提示符 */
    onPrompt: (prompt: string) => void;
    /** /exit 触发 */
    onExit?: () => void;
    /** 流式回调透传：TUI 渲染打字机/工具活动行；缺省时行为不变（纯 readline REPL 无需传） */
    turnHandlers?: TurnHandlers;
    /** 单回合结束（含异常收束）通知；TUI 用它收尾流式气泡，比轮询 idle 可靠（队列连发时 mode 不经过 idle） */
    onTurnEnd?: () => void;
}

/**
 * REPL 交互状态机：三态 mode + 待发送队列 + 打断 + 确认门并入 readline。
 * 不依赖 readline/IO，out 与 onPrompt 由调用方注入，便于单测。
 */
export class ReplController {
    mode: ReplMode = 'idle';
    /** idle 续行缓冲区 */
    buffer = '';

    private readonly session: ReplSession;
    private readonly out: (text: string) => void;
    private readonly onPrompt: (prompt: string) => void;
    private readonly onExit?: () => void;
    private readonly turnHandlers?: TurnHandlers;
    private readonly onTurnEnd?: () => void;
    private queue: string[] = [];
    private currentAbort: AbortController | null = null;
    private pendingConfirm: ((answer: ConfirmAnswer) => void) | null = null;
    /** 最近一次确认请求是否可「记住允许」（透传 ConfirmRequest.rememberable，TUI 据此显示 a 选项） */
    private confirmRememberable = false;
    /** 本回合 onTurnError 是否已报告（catch 兜底判重，防止错误行双打）。 */
    private turnErrorReported = false;
    private pumping = false;
    private closed = false;

    constructor(options: ReplControllerOptions) {
        this.session = options.session;
        this.out = options.out;
        this.onPrompt = options.onPrompt;
        this.onExit = options.onExit;
        this.turnHandlers = options.turnHandlers;
        this.onTurnEnd = options.onTurnEnd;
    }

    get queueLength(): number {
        return this.queue.length;
    }

    /** 处理一行输入（readline 'line' 事件）。 */
    handleLine(line: string): void {
        if (this.closed) return;
        const action = decideLine(this.mode, line);
        switch (action.kind) {
            case 'confirm':
                this.resolveConfirm(action.answer);
                return;
            case 'control':
                if (action.command === 'stop') this.interrupt();
                else this.clearQueue();
                return;
            case 'enqueue':
                this.enqueue(action.text);
                return;
            case 'feed':
                this.feedIdle(line);
                return;
        }
    }

    /**
     * 外部提交入口（等价用户键入一行）：idle 直接启动回合，running 入队等本轮结束后执行。
     * diagnoseHooks.rerun_last_turn 的生产路径——经队列重提交与在飞回合并串行，
     * 不经此路径直接调 session.turn 会与诊断回合并发驱动同一 runner（终审 I-2）。
     */
    submit(text: string): void {
        this.handleLine(text);
    }

    /** 打断当前回合（Ctrl-C / /stop）。idle 语义由 runRepl 处理。 */
    interrupt(): void {
        if (this.mode === 'confirming') {
            // 拒绝该确认（不强杀回合），语义单一
            this.out('（已拒绝，本轮继续收尾）');
            this.resolveConfirm(false);
            return;
        }
        if (this.mode === 'running') {
            this.out('（正在打断本轮…）');
            this.currentAbort?.abort();
            return;
        }
        this.out('当前没有正在运行的回合。');
    }

    /** 放弃 idle 续行缓冲区（Ctrl-C）。 */
    abandonBuffer(): void {
        this.buffer = '';
    }

    /** 按当前 mode 设置提示符并重绘。 */
    syncPrompt(): void {
        if (this.mode === 'running') {
            this.onPrompt(RUNNING_PROMPT);
        } else if (this.mode === 'confirming') {
            // confirming 的提示符由 confirmHandler 发起时设置，这里不覆盖
        } else {
            this.onPrompt(this.buffer ? CONT_PROMPT : MAIN_PROMPT);
        }
    }

    private feedIdle(line: string): void {
        const parsed = feedLine(this.buffer, line);
        this.buffer = parsed.nextBuffer;
        if (parsed.command) {
            this.handleCommand(parsed.command, parsed.args);
            return;
        }
        if (parsed.submit === undefined) {
            this.syncPrompt();
            return;
        }
        this.enqueue(parsed.submit);
    }

    private enqueue(text: string): void {
        if (this.mode === 'confirming') return;
        if (text.trim() === '') return;
        if (this.queue.length >= MAX_QUEUE) {
            this.out(`待发送队列已满（${MAX_QUEUE} 条），本条未入队`);
            return;
        }
        this.queue.push(text);
        if (this.mode === 'running') {
            this.out(`已排队（第 ${this.queue.length} 条）：${preview(text)}`);
        }
        this.syncPrompt();
        void this.pump().catch((err) => {
            // pump 浮动 promise 的兜底：避免意外异常升级为 unhandled rejection
            this.out(`队列执行异常：${err instanceof Error ? err.message : String(err)}`);
        });
    }

    private clearQueue(): void {
        const n = this.queue.length;
        this.queue = [];
        this.out(`已清空待发送队列（丢弃 ${n} 条）`);
        this.syncPrompt();
    }

    private async pump(): Promise<void> {
        if (this.pumping) return;
        this.pumping = true;
        while (!this.closed && this.queue.length > 0) {
            const input = this.queue.shift() as string;
            // 出队时按 idle 语义再解析一次：running 下押入的内建命令（/exit、/help 等）
            // 应在轮次之间就地执行，而不是当作一条用户消息发给模型（spec §3.1）。
            const parsed = feedLine('', input);
            if (parsed.command) {
                this.handleCommand(parsed.command, parsed.args);
                continue;
            }
            if (this.queue.length > 0) {
                this.out(`接下来执行队列中的第 1 条：${preview(input)}`);
            }
            await this.executeTurn(input);
        }
        this.pumping = false;
        if (!this.closed) {
            this.mode = 'idle';
            this.syncPrompt();
        }
    }

    private async executeTurn(input: string): Promise<void> {
        this.mode = 'running';
        this.syncPrompt();
        const controller = new AbortController();
        this.currentAbort = controller;
        // 默认 onTurnError 打出带出错位置的错误行；用户 turnHandlers 可覆盖（见下方合并）。
        // 标志位用于 catch 兜底判重：默认/自定义 handler 已报过就不再打印旧「执行出错」。
        this.turnErrorReported = false;
        // 回合失败标记：onTurnError 回调或 catch 兜底置位，finally 里据此自动补诊断指令
        let turnFailed = false;
        const formatError = (info: { message: string; where?: string }): string =>
            `⛔ ${info.where ? `${info.where} ` : ''}调用失败：${info.message}`;
        // 自定义 onTurnError 被包装而非替换：标志位置位保证 catch 不再兜底，自定义抛错退回默认格式
        const customOnTurnError = this.turnHandlers?.onTurnError;
        const handlers: TurnHandlers = { ...this.turnHandlers };
        handlers.onTurnError = (info) => {
            this.turnErrorReported = true;
            turnFailed = true;
            if (!customOnTurnError) {
                this.out(formatError(info));
                return;
            }
            try {
                customOnTurnError(info);
            } catch {
                // 自定义透出回调炸了：退回默认格式，错误不可 invisible
                this.out(formatError(info));
            }
        };
        try {
            await this.session.turn(input, { signal: controller.signal, confirm: this.confirmHandler, ...handlers });
        } catch (err) {
            turnFailed = true;
            // 仅当 onTurnError 未报告过（如非 runner 实现的 session）才兜底打印
            if (!this.turnErrorReported) {
                this.out(`执行出错：${err instanceof Error ? err.message : String(err)}`);
            }
        } finally {
            this.currentAbort = null;
            // 回合异常结束（含 confirm 未决时抛错）也要复位，避免卡在 confirming：
            // 仍有未答复的确认回调时，把 mode 拉回 running（不改确认结果）
            if (this.pendingConfirm) {
                this.pendingConfirm = null;
                this.mode = 'running';
            }
            this.onTurnEnd?.();
            // 失败自动调起 diagnoseAgent（防连锁：诊断指令回合自身失败/用户已打断都不再触发）
            if (turnFailed && !isDiagnoseInstruction(input) && !controller.signal.aborted) {
                this.out('回合失败，已自动调起 diagnoseAgent 排查根因…');
                this.enqueue(AUTO_DIAGNOSE_INSTRUCTION);
            }
        }
    }

    private readonly confirmHandler = (request: ConfirmRequest): Promise<ConfirmAnswer> =>
        new Promise<ConfirmAnswer>((resolve) => {
            this.mode = 'confirming';
            this.pendingConfirm = resolve;
            this.confirmRememberable = request.rememberable;
            this.onPrompt(request.question);
        });

    private resolveConfirm(answer: ConfirmAnswer): void {
        const resolve = this.pendingConfirm;
        this.pendingConfirm = null;
        this.mode = 'running';
        this.syncPrompt();
        resolve?.(answer);
    }

    /** 当前确认请求能否「记住允许」（TUI 确认框提示用；非 confirming 态无意义）。 */
    get currentConfirmRememberable(): boolean {
        return this.confirmRememberable;
    }

    /** /login：手动触发懒连接；浮动 promise 自带 catch，失败只输出不升级 unhandled rejection。 */
    private connectBrowser(): void {
        if (!this.session.connect) {
            this.out('当前会话不支持手动连接浏览器。');
            return;
        }
        void Promise.resolve(this.session.connect()).then(
            () => this.out('浏览器已连接并完成登录。'),
            (err: unknown) => this.out(`连接失败：${err instanceof Error ? err.message : String(err)}`)
        );
    }

    private handleCommand(name: string, args?: string): void {
        switch (name) {
            case 'help':
                this.out(HELP_TEXT);
                break;
            case 'status':
                this.out(describeState(this.session));
                break;
            case 'target': {
                // 显式设定会话目标站点（spec 2026-10-20 session-target-url §3.2 入口②，最高优先）
                if (!this.session.setTarget) {
                    this.out('当前会话不支持 /target 命令。');
                    break;
                }
                try {
                    this.session.setTarget((args ?? '').trim());
                    this.out(
                        `目标站点已设为：${this.session.state.targetUrl}（若浏览器已连接旧站，请 /login 重连后再操作）`
                    );
                } catch (err) {
                    this.out(err instanceof Error ? err.message : String(err));
                }
                break;
            }
            case 'tools':
                this.out(this.session.listTools().map((t) => `  ${t.name} — ${t.description}`).join('\n'));
                break;
            case 'reset':
                this.session.reset();
                this.out('已清空对话历史。');
                break;
            case 'login':
                this.connectBrowser();
                return;
            case 'doctor':
                // 手动诊断入口：提交固定指令，主管据「调 diagnoseAgent」转派（spec §3）
                this.enqueue(DOCTOR_INSTRUCTION);
                return;
            case 'stop':
            case 'interrupt':
                this.interrupt();
                return;
            case 'clear':
                this.clearQueue();
                return;
            case 'exit':
            case 'quit':
                this.close();
                return;
            default:
                this.out(`未知命令 /${name}，输入 /help 查看可用命令。`);
                break;
        }
        this.syncPrompt();
    }

    /** 关闭控制器：停止队列、中止在飞回合、拒绝未决确认。`/exit` 与 readline 关闭（EOF/Ctrl-D）都走这里。 */
    close(): void {
        if (this.closed) return;
        this.closed = true;
        // 关闭即停：中止进行中的回合，并拒绝未决的确认，避免回合悬空、避免对已关闭的 readline 重绘
        this.currentAbort?.abort();
        if (this.pendingConfirm) {
            const resolve = this.pendingConfirm;
            this.pendingConfirm = null;
            resolve(false);
        }
        this.onExit?.();
    }
}

/** 启动交互式 REPL，直至 /exit、Ctrl-C 或输入流结束。 */
export async function runRepl(
    session: ReplSession,
    io: ReplIo = { input: process.stdin, output: process.stdout },
    opts: { onController?: (submit: (text: string) => void) => void } = {}
): Promise<void> {
    const rl = readline.createInterface({ input: io.input, output: io.output, terminal: true });
    const out = (text: string) => io.output.write(`${text}\n`);
    let rlClosed = false;
    const controller = new ReplController({
        session,
        out,
        onPrompt: (prompt) => {
            if (rlClosed) return; // readline 已关闭（EOF/Ctrl-D），不再重绘，避免 ERR_USE_AFTER_CLOSE
            rl.setPrompt(prompt);
            rl.prompt(true); // preserveCursor：重绘当前输入行
        },
        onExit: () => rl.close(),
    });
    // 把「经队列提交输入」的能力透出给调用方（diagnoseHooks.rerun_last_turn 的重提交路径），
    // 在挂载输入监听前回调
    opts.onController?.((text) => controller.submit(text));

    rl.on('line', (rawLine) => controller.handleLine(rawLine));

    // readline 关闭（EOF/Ctrl-D 或 /exit）时同步关闭控制器：停止队列、中止在飞回合并拒绝未决确认
    rl.on('close', () => {
        rlClosed = true;
        controller.close();
    });

    rl.on('SIGINT', () => {
        if (controller.mode !== 'idle') {
            controller.interrupt();
            return;
        }
        // idle 语义保持现状：缓冲区非空则放弃续行，否则退出
        if (controller.buffer) {
            controller.abandonBuffer();
            out('（已放弃当前续行）');
            controller.syncPrompt();
            return;
        }
        out('');
        rl.close();
    });

    controller.syncPrompt();
    await new Promise<void>((resolve) => rl.on('close', resolve));
}
