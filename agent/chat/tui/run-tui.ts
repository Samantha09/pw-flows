/**
 * TUI 入口：装配 ReplController（无头状态机）与 ink 界面。
 * controller 的 out/onPrompt/turnHandlers 回调桥接到 React 状态；controller 内部的
 * mode/queueLength 变化无回调，用短间隔轮询同步到状态栏（TUI 场景 120ms 无感知）。
 * 注意：不用 JSX（原因见 app.ts 头注）；本目录为 ESM（嵌套 package.json type:module），
 * 相对导入必须带 .js 扩展名（Node16 ESM 解析约定，tsx 运行时会映射回 .ts）。
 */
import React from 'react';
import { once } from 'node:events';
import { render, Box } from 'ink';
import type { RenderOptions } from 'ink';
import { ReplController, MAIN_PROMPT } from '../repl.js';
import type { ConfirmAnswer, ReplSession } from '../repl.js';
import type { ReplMode } from '../repl.js';
import { App } from './app.js';
import type { DisplayMessage } from './messages.js';
import { appendMessage, appendStreamToken, endStream, rollOut } from './messages.js';
import { createInitialViewState, reduceUiEvent } from '../view-state.js';

export interface RunTuiOptions {
    onExit?: () => void;
    /**
     * 透出「经队列提交输入」的 submit（rerun_last_turn 的生产路径：重提交与在飞回合并串行，
     * 终审 I-2）；TUI 侧会先回显一条用户消息气泡再入队。在 ink render 前回调。
     */
    onController?: (submit: (text: string) => void) => void;
    /**
     * 透传给 ink render（测试注入 fake stdin/stdout 用）。
     * 注意：exitOnCtrlC 默认强制 false——Ctrl+C 必须走 InputBox → ReplController 的
     * 退出/打断路径，不能交给 ink 直接退出，否则 controller 的收尾（还原状态等）不执行。
     */
    inkOptions?: RenderOptions;
}

/** 轮询间隔（ms）：同步 controller 内部状态（mode/queue）到状态栏 */
const POLL_MS = 120;

/** 静态历史滚出（spec 2026-10-21 §4.4）：为状态栏/任务列表/输入框预留的行数 */
const RESERVED_LINES = 6;

/** 终端备用屏开关序列：进入后主屏帧被终端原样保留，退出即恢复（复制模式用） */
const ALT_SCREEN_ON = '\x1b[?1049h';
const ALT_SCREEN_OFF = '\x1b[?1049l';

const h = React.createElement;

/** 复制模式纯文本转录：头提示行 + 逐条原文（user 补 ❯ 前缀，tool 文本自带 ⚙）+ 尾提示行。 */
export function formatTranscript(messages: DisplayMessage[]): string {
    const lines = ['—— 复制模式：以下是历史消息纯文本，自由选择复制（更早历史见上方终端滚动缓冲）——'];
    for (const m of messages) {
        lines.push(m.role === 'user' ? `❯ ${m.text}` : m.text);
    }
    lines.push('—— 按任意键返回 TUI ——');
    return lines.join('\n');
}

export async function runTui(session: ReplSession, opts: RunTuiOptions = {}): Promise<void> {
    const view: { messages: DisplayMessage[]; archived: DisplayMessage[]; prompt: string } = {
        messages: [],
        archived: [],
        prompt: MAIN_PROMPT,
    };
    let exited = false;
    let paint: () => void = () => {};
    // 退出只认 controller.onExit 一条路（不用 ink 的 waitUntilExit——fake 流环境下
    // 实测它会自发 resolve，导致界面刚挂载就被拆；真实退出路径是 Ctrl+C → close()）。
    let resolveExit: () => void = () => {};
    const exitPromise = new Promise<void>((resolve) => {
        resolveExit = resolve;
    });

    const apply = (patch: Partial<typeof view>): void => {
        Object.assign(view, patch);
        paint();
    };

    /** 流式 token 缓冲：tick / 工具行 / 回合收束时统一冲刷，避免每 token 全量重绘 */
    let pendingTokens = '';
    const flushPending = (): void => {
        if (!pendingTokens) return;
        const text = pendingTokens;
        pendingTokens = '';
        apply({ messages: appendStreamToken(view.messages, text) });
    };

    const controller = new ReplController({
        session,
        out: (text) => apply({ messages: appendMessage(view.messages, 'system', text) }),
        onPrompt: (prompt) => apply({ prompt }),
        onExit: () => {
            if (exited) return;
            exited = true;
            cleanup();
            opts.onExit?.();
            resolveExit();
        },
        // 回合收束即刻收尾流式气泡：队列连发时 mode 不经过 idle，轮询会漏（评审 finding I3）；
        // 先冲刷残留 token 再收尾，保证最后一个气泡文本完整
        onTurnEnd: () => {
            flushPending();
            apply({ messages: endStream(view.messages) });
        },
        turnHandlers: {
            // token 先入缓冲，由 120ms tick 统一 flush：每个 token 一次全量 rerender +
            // 全部历史消息 Markdown 重解析是 O(n²)，评审 finding I5——8fps 限帧人眼无感
            onToken: (t) => {
                pendingTokens += t;
            },
            onToolCall: (i) => {
                flushPending();
                apply({ messages: appendMessage(view.messages, 'tool', `⚙ ${i.name} ${i.argsSummary}`) });
            },
        },
    });

    const submit = (line: string): void => {
        apply({ messages: appendMessage(view.messages, 'user', line.replace(/\n$/, '')) });
        controller.handleLine(line);
    };

    // 透出 submit（rerun_last_turn 重提交路径）：先回显用户消息气泡再入队，
    // 与在飞回合并串行；须在 render 前回调（终审 I-2）
    opts.onController?.((text) => submit(text));

    // 确认答复换算成一行 'y'/'n'/'a' 走 handleLine（decideLine confirming 分支），
    // 同时回显一条用户消息，让对话历史里看得见这次答复（a=记住允许）。
    // 幂等守卫：答复后 mode 已被 resolveConfirm 同步拉回 running，对话框卸载前
    // 的连击/长按必须在此吞掉，否则 'y' 会被当普通输入入队发给模型（评审 finding I4）
    const confirm = (answer: ConfirmAnswer): void => {
        if (controller.mode !== 'confirming') return;
        const line = answer === 'always' ? 'a' : answer ? 'y' : 'n';
        apply({ messages: appendMessage(view.messages, 'user', line) });
        controller.handleLine(line);
    };

    const ctrlC = (): void => {
        if (controller.mode === 'idle') controller.close();
        else controller.interrupt();
    };

    // 复制模式挂起标志：paint 短路 + 输入组件按键守卫共用。
    // 注意必须在 paintApp 之前声明（paintApp 闭包捕获，初始 render 即执行）。
    let suspended = false;
    // 恢复后按键吞掉窗口截止（ms）：ink 的输入处理走 reconciler.batchedUpdates 异步派发，
    // 挂起期到达的键可能在恢复后才被 InputBox 处理——窗口内继续吞掉，避免迟到的
    // Ctrl+O 重入复制模式 / Ctrl+C 误退出（实测竞态）。
    let resumeGuardUntil = 0;
    const inputSwallowed = (): boolean => suspended || Date.now() < resumeGuardUntil;

    // 前向声明：paintApp 在 render 前定义、enterCopyMode 在 render 后定义，闭包衔接
    let enterCopyMode: () => Promise<void> = async () => {};
    // 视图状态（状态栏 Agent 段/任务列表）：事件流驱动（spec 2026-10-21 §4.1），
    // 无事件源的会话保持初始值（activeAgent=supervisor、tasks=[]）
    let viewState = createInitialViewState();

    const paintApp = (): React.JSX.Element =>
        h(App, {
            messages: view.messages,
            archived: view.archived,
            prompt: view.prompt,
            mode: controller.mode,
            queueLength: controller.queueLength,
            activeAgent: viewState.activeAgent,
            tasks: viewState.tasks,
            targetUrl: session.state.targetUrl,
            onSubmit: submit,
            onCtrlC: ctrlC,
            onConfirm: confirm,
            // 活体输入门：键到达时读 controller.mode——防确认框/输入框切换时
            // 旧 useInput 监听器未卸载消费错键（React 被动 effect 清理晚于 commit）
            isLineInputActive: () => controller.mode !== 'confirming',
            onClearScreen: () => {
                ink.clear();
                // ink.clear() 只重置 log-update 计数，ink 层 lastOutput 判重仍在；
                // 先渲染空帧把 lastOutput 打破（终审 I1）。正式帧必须等空帧提交后再画：
                // 本回调运行在按键的 batchedUpdates 里，同帧两次 rerender 会被 React
                // 合并成一次提交，空帧白画（复制模式 finally 在 promise 上下文，天然分开）
                ink.rerender(h(Box, null));
                setImmediate(() => paint());
            },
            isSuspended: inputSwallowed,
            onCopyMode: () => {
                void enterCopyMode().catch(() => undefined);
            },
        });

    const inkOptions: RenderOptions = { exitOnCtrlC: false, ...opts.inkOptions };
    const ttyOut = (inkOptions.stdout ?? process.stdout) as NodeJS.WriteStream;
    const ttyIn = (inkOptions.stdin ?? process.stdin) as NodeJS.ReadStream;

    /**
     * 静态历史滚出（spec §4.4）：ink 帧的消息量随对话无限增长，全量重绘 + 逐条
     * Markdown 重解析是 O(n²)（评审 finding I5）。帧内只保留「最新且装得下」的尾部，
     * 超容量的最老消息移入 archived——经 ink Static 增量落入终端滚动缓冲（真终端可
     * 向上滚动查看），帧重绘成本有界。非 TTY（无 rows/columns，如管道重定向）跳过。
     * 注意绝不直写 ttyOut：log-update 的 eraseLines 会按当前光标向上擦除，把刚写入的
     * 纯文本连同旧帧底部一起抹掉（终审 C1 实证 ink 源码）。
     */
    const rollOutToScrollback = (): void => {
        if (!ttyOut.columns && !ttyOut.rows) return;
        const width = ttyOut.columns || 80;
        const capacity = Math.max(10, (ttyOut.rows || 24) - RESERVED_LINES);
        const { keep, dropped } = rollOut(view.messages, capacity, width);
        if (dropped.length === 0) return;
        view.archived = [...view.archived, ...dropped];
        view.messages = keep;
    };

    let ink = render(paintApp(), inkOptions);

    // 事件流接线：统一事件 reduce 成视图状态（状态栏 Agent 段/任务列表），
    // 每次事件即时重绘；退出时退订（并入 cleanup）
    const unsubscribeEvents = session.events?.subscribe((e) => {
        viewState = reduceUiEvent(viewState, e);
        paint();
    });

    paint = (): void => {
        if (exited || suspended) return;
        ink.rerender(paintApp());
    };

    let timer: ReturnType<typeof setInterval> | undefined;
    const startTimer = (): void => {
        timer = setInterval(() => {
            if (exited || suspended) return;
            flushPending();
            rollOutToScrollback();
            // 回合收束（回到 idle）时收尾流式气泡，避免下一条消息气泡并错
            if (controller.mode === 'idle' && view.messages.some((m) => m.streaming)) {
                view.messages = endStream(view.messages);
            }
            paint();
        }, POLL_MS);
    };
    startTimer();

    /** 复制模式等键：第一个 'data' 块即返回（Ctrl+C 同义=返回）。
     *  挂起期间 ink 保持挂载、stdin 订阅不断（见 enterCopyMode 头注），按键由
     *  InputBox/ConfirmDialog 的 isSuspended 守卫吞掉，这里只管等第一块。 */
    const waitCopyModeKey = async (): Promise<void> => {
        await once(ttyIn, 'data');
    };

    /**
     * 复制模式（spec 2026-10-20 copy mode §3.1 + 2026-10-21 §4.5）：挂起重绘 → 纯文本历史
     * 供原生拖选复制 → 任意键恢复。挂起期间 controller/回合照常运行，token 累积在缓冲，
     * 恢复时统一冲刷；suspended 标志幂等，重复触发被忽略。
     *
     * TTY 走 alternate screen：进入备用屏写纯文本（主屏帧由终端保留），退出序列回切后
     * 屏幕天然恢复旧帧——ink 判重跳过写入在这里反而正确，无需空 Box 破判重补丁。
     * 非 TTY（管道重定向无备用屏语义）回退旧 ink.clear() 路径，保留空 Box 补丁。
     *
     * 实现上不卸载 ink：卸载→重挂载会让 useInput 的 stdin 订阅（useEffect）走
     * reconciler 异步 flush，重建窗口内到达的键被丢（实测恢复后立刻按 Ctrl+C 必现
     * 60s 挂起）。保持挂载则订阅全程有效，按键由输入组件的 isSuspended 守卫吞掉，
     * 天然无竞态。
     */
    enterCopyMode = async (): Promise<void> => {
        if (inputSwallowed() || exited) return;
        suspended = true;
        flushPending();
        if (ttyOut.isTTY) {
            ttyOut.write(`${ALT_SCREEN_ON}\n${formatTranscript(view.messages)}\n按任意键返回 TUI…\n`);
            try {
                await waitCopyModeKey();
            } finally {
                ttyOut.write(ALT_SCREEN_OFF);
                suspended = false;
                resumeGuardUntil = Date.now() + 100; // 吞掉 ink 异步派发积压的挂起期按键
                flushPending(); // 挂起期间累积的流式 token 恢复后统一上屏
                // 终端回切已恢复主屏旧帧；即便 ink 判重跳过写入，屏幕状态也一致
                ink.rerender(paintApp());
            }
            return;
        }
        // 非 TTY 回退：擦除界面帧让纯文本独占输出，恢复时空 Box 破判重后重绘
        ink.clear();
        ttyOut.write(`${formatTranscript(view.messages)}\n`);
        try {
            await waitCopyModeKey();
        } finally {
            suspended = false;
            resumeGuardUntil = Date.now() + 100;
            flushPending();
            ink.rerender(h(Box, null));
            paint();
        }
    };

    const cleanup = (): void => {
        if (timer) clearInterval(timer);
        unsubscribeEvents?.();
        ink.unmount();
    };

    await exitPromise;
}

export type { ReplMode };
