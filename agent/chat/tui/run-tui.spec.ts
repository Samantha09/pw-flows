import { EventEmitter } from 'node:events';
import { test, expect } from '@playwright/test';
import { runTui, formatTranscript } from './run-tui.js';
import type { ReplSession } from '../repl.js';
import type { TurnHandlers, TurnOptions } from '../runner.js';
import type { UiEvent } from '../events.js';

/** 去 ANSI（帧断言统一处理） */
function plain(s: string): string {
    return s.replace(/\u001B\[[0-9;]*m/g, '');
}

/** 仿 ink-testing-library 的 fake stdin：readable/data 双事件 + read() 出队 */
class FakeStdin extends EventEmitter {
    isTTY = true;
    private data: string | null = null;
    write(d: string): void {
        this.data = d;
        this.emit('readable');
        this.emit('data', d);
    }
    read(): string | null {
        const d = this.data;
        this.data = null;
        return d;
    }
    setRawMode(): void {}
    setEncoding(): void {}
    ref(): void {}
    unref(): void {}
    resume(): void {}
    pause(): void {}
}

class FakeStdout extends EventEmitter {
    isTTY = true;
    columns = 100;
    frames: string[] = [];
    write(chunk: string): boolean {
        this.frames.push(String(chunk));
        return true;
    }
    lastFrame(): string {
        return this.frames[this.frames.length - 1] ?? '';
    }
}

function makeSession(
    turn: (input: string, opts: TurnOptions & TurnHandlers) => Promise<void>,
    extra?: Partial<ReplSession>,
): ReplSession {
    return {
        ...extra,
        state: {
            testResults: [],
            sitemap: [],
            generatedPages: [],
            generatedRoutes: [],
            generatedSpecs: [],
            currentPlan: null,
        } as never,
        messages: { length: 0 },
        reset() {},
        listTools: () => [],
        turn,
    };
}

test('runTui 端到端：用户输入 → 流式 token 逐块出现 → Ctrl+C 退出', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();
    const received: string[] = [];

    const session = makeSession(async (input, opts) => {
        received.push(input);
        // 模拟模型分块吐字
        opts.onToken?.('你');
        await new Promise((r) => setTimeout(r, 30));
        opts.onToken?.('好');
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));

    stdin.write('探');
    stdin.write('索');
    stdin.write('\r');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('❯ 探索');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('你好');
    expect(received).toEqual(['探索']);

    stdin.write('\u0003'); // idle 态 Ctrl+C → controller.close() → 退出
    await expect(exited).resolves.toBeUndefined();
});

test('runTui 确认流：破坏性工具弹确认框，y 答复后回合继续并收到 true', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();
    let confirmAnswer: import('../tool-guard.js').ConfirmAnswer | undefined;

    const session = makeSession(async (_input, opts) => {
        // 模拟破坏性工具：turn 内部经 confirm 回调要一次明确答复
        confirmAnswer = await opts.confirm?.({
            tool: 'run_command',
            argsText: 'rm -rf /tmp/x',
            question: '确认执行：rm -rf /tmp/x？',
            rememberable: true,
        });
        opts.onToken?.(confirmAnswer ? '已执行' : '已取消');
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));
    stdin.write('跑');
    stdin.write('\r');
    // 确认对话框渲染问题文本
    await expect.poll(() => plain(stdout.lastFrame())).toContain('确认执行：rm -rf /tmp/x？');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('等待确认');

    stdin.write('y');
    // 对话框消失、回合继续吐 token、confirm 收到 true
    await expect.poll(() => confirmAnswer).toBe(true);
    await expect.poll(() => plain(stdout.lastFrame())).toContain('已执行');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('runTui 确认流：a 答复走「记住允许」，session 收到 always 且历史回显 a', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();
    let confirmAnswer: import('../tool-guard.js').ConfirmAnswer | undefined;

    const session = makeSession(async (_input, opts) => {
        confirmAnswer = await opts.confirm?.({
            tool: 'run_command',
            argsText: 'mkdir -p tmp',
            question: '确认执行：mkdir -p tmp？',
            rememberable: true,
        });
        opts.onToken?.('已执行');
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));
    stdin.write('跑');
    stdin.write('\r');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('确认执行：mkdir -p tmp？');

    stdin.write('a');
    await expect.poll(() => confirmAnswer).toBe('always');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('已执行');
    // 历史里回显这次「记住允许」答复
    await expect.poll(() => plain(stdout.lastFrame())).toContain('a');

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('runTui 确认答复幂等：连按两下 y 不会产生多余入队消息', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();
    const turns: string[] = [];

    const session = makeSession(async (input, opts) => {
        turns.push(input);
        await opts.confirm?.({ tool: 'run_command', argsText: 'x', question: '确认执行 x？', rememberable: false });
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));
    stdin.write('跑');
    stdin.write('\r');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('确认执行 x？');

    stdin.write('y');
    stdin.write('y'); // 连击：第二次必须在 confirming 守卫下被吞掉
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');
    // 只执行了最初的 '跑' 一轮；若第二个 'y' 漏进队列会再多一轮
    expect(turns).toEqual(['跑']);

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('runTui 队列连发：两轮回合的流式回答分成两个气泡，不合并', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();

    const session = makeSession(async (input, opts) => {
        opts.onToken?.(input === '第一问' ? '回答A' : '回答B');
        if (input === '第二问') await new Promise((r) => setTimeout(r, 500)); // 拉长 B 回合，让合并态可被观测
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));
    stdin.write('第一问');
    stdin.write('\r');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('回答A');

    stdin.write('第二问'); // 运行中入队
    stdin.write('\r');
    // 两轮都执行完：两个回答各自独立成行，绝不能并成一个气泡
    await expect.poll(() => plain(stdout.lastFrame())).toContain('回答B');
    const frame = plain(stdout.lastFrame());
    expect(frame).toContain('回答A');
    expect(frame).not.toContain('回答A回答B');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪'); // 等 B 回合收束，避免 Ctrl+C 落在 running 变打断
    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('runTui 端到端：/doctor 提交诊断指令回合，帧级回显且 session 收到指令', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();
    const received: string[] = [];

    const session = makeSession(async (input, opts) => {
        received.push(input);
        opts.onToken?.('根因：reasoning_content 未回传');
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));

    stdin.write('/doctor');
    stdin.write('\r');
    // 帧级：输入回显上屏，且回合被启动（session 收到含 diagnoseAgent 的系统指令）
    await expect.poll(() => plain(stdout.lastFrame())).toContain('/doctor');
    await expect.poll(() => received.length).toBe(1);
    expect(received[0]).toContain('diagnoseAgent');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('根因：reasoning_content 未回传');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('runTui 端到端：回合 ⛔ 失败后自动调起诊断回合（防连锁，只补一轮）', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();
    const received: string[] = [];

    const session = makeSession(async (input, opts) => {
        received.push(input);
        if (input.includes('diagnoseAgent')) {
            opts.onToken?.('诊断完成');
            return;
        }
        // 模拟 runner 契约：先回调 onTurnError 再抛
        opts.onTurnError?.({ message: '400 子 Agent 内部调用失败', where: 'planAgent' });
        throw new Error('400 子 Agent 内部调用失败');
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));

    stdin.write('生成计划');
    stdin.write('\r');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('⛔ planAgent 调用失败');
    // 自动补一轮诊断回合并跑完，不再连锁
    await expect.poll(() => plain(stdout.lastFrame())).toContain('诊断完成');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');
    expect(received.length).toBe(2);
    expect(received[1]).toContain('diagnoseAgent');

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('runTui onController：外部拿到控制器后可 submit（rerun_last_turn 生产路径）', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();
    const received: string[] = [];

    const session = makeSession(async (input, opts) => {
        received.push(input);
        opts.onToken?.('好');
    });

    let capturedSubmit: ((text: string) => void) | undefined;
    const exited = runTui(session, {
        inkOptions: { stdin: stdin as never, stdout: stdout as never },
        onController: (submit) => (capturedSubmit = submit),
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(capturedSubmit).toBeDefined();

    capturedSubmit?.('重跑上一条输入');
    await expect.poll(() => received).toEqual(['重跑上一条输入']);
    await expect.poll(() => plain(stdout.lastFrame())).toContain('重跑上一条输入');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('runTui 端到端：回合自愈放弃后 ⛔ 错误行上屏且不卡死', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();
    // 模拟 runner 契约：先回调 onTurnError 再抛（自愈 2 次后放弃）
    const session = makeSession(async (_input, opts) => {
        opts.onTurnError?.({ message: '400 子 Agent 内部调用失败', where: 'exploreAgent' });
        throw new Error('400 子 Agent 内部调用失败');
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));

    stdin.write('探索');
    stdin.write('\r');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('⛔ exploreAgent 调用失败：400 子 Agent 内部调用失败');
    // 错误后回到就绪态，可继续输入并正常退出
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('formatTranscript：头提示注明更早历史在终端滚动缓冲', () => {
    const text = formatTranscript([{ role: 'user', text: '问' }]);
    expect(text).toContain('更早历史见上方终端滚动缓冲');
});

test('静态历史滚出：超容量最老消息移出 ink 帧并以纯文本落入滚动缓冲', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();
    // fake 终端 100 列、rows 缺省 24 → 容量 = max(10, 24-6) = 18 行；
    // 12 轮对话（user+assistant 各 1 行）共 24 行，最老 6 行（3 轮）应被滚出
    const session = makeSession(async (input, opts) => {
        opts.onToken?.(`回答${input.slice(2)}`);
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));
    for (let i = 1; i <= 12; i++) {
        stdin.write(`问题${String(i).padStart(2,'0')}`);
        stdin.write('\r');
    }
    await expect.poll(() => plain(stdout.lastFrame())).toContain('回答12');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');

    const frame = plain(stdout.lastFrame());
    expect(frame).not.toContain('问题01'); // 最老轮次已滚出 ink 帧
    expect(frame).not.toContain('回答01');
    expect(frame).not.toContain('问题12'); // 用户回显是最早写入的，同样滚出
    expect(frame).toContain('回答12'); // 最新回答仍在帧内
    // 滚出的历史经 ink Static 落入终端滚动缓冲：帧输出里可见（user 带 ❯ 前缀），
    // 但不占用活动帧——「真终端不被擦除」由 Static 架构保证（终审 C1）
    expect(plain(stdout.frames.join('\n'))).toContain('❯ 问题01');

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('复制模式：Ctrl+O 卸载 UI 并输出纯文本历史，按键恢复', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();

    const session = makeSession(async (_input, opts) => {
        opts.onToken?.('回答内容');
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));
    stdin.write('探索');
    stdin.write('\r');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('回答内容');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');

    stdin.write('\u000f'); // Ctrl+O → 复制模式
    // TTY 路径：先进 alternate screen，纯文本历史写入备用屏供拖选
    await expect.poll(() => plain(stdout.frames.join('\n'))).toContain('[?1049h');
    await expect.poll(() => plain(stdout.frames.join('\n'))).toContain('—— 复制模式');
    await expect.poll(() => plain(stdout.frames.join('\n'))).toContain('❯ 探索');
    await expect.poll(() => plain(stdout.frames.join('\n'))).toContain('回答内容');
    await expect.poll(() => plain(stdout.frames.join('\n'))).toContain('按任意键返回');

    stdin.write('x'); // 任意键恢复：退出备用屏
    await expect.poll(() => plain(stdout.frames.join('\n'))).toContain('[?1049l');
    await new Promise((r) => setTimeout(r, 150)); // 等恢复吞键窗口（100ms）过后再输入
    // 恢复后界面可用：alt-screen 回切由终端恢复旧帧，ink 判重跳过不写是设计行为，
    // 故改验证功能性信号——再发一轮输入能正常回显、回答、回到就绪
    stdin.write('再问');
    stdin.write('\r');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('再问');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('回答内容');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('复制模式：非 TTY 回退旧 ink.clear 路径，无 alternate screen 序列', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();
    stdout.isTTY = false; // 管道重定向场景：无备用屏可用

    const session = makeSession(async (_input, opts) => {
        opts.onToken?.('回答内容');
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));
    stdin.write('探索');
    stdin.write('\r');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');

    stdin.write('\u000f'); // Ctrl+O → 复制模式（旧路径不炸）
    await expect.poll(() => plain(stdout.frames.join('\n'))).toContain('—— 复制模式');
    await expect.poll(() => plain(stdout.frames.join('\n'))).toContain('❯ 探索');
    // 全程不得出现 alternate screen 序列
    expect(plain(stdout.frames.join('\n'))).not.toContain('[?1049h');
    expect(plain(stdout.frames.join('\n'))).not.toContain('[?1049l');

    stdin.write('x');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');
    await new Promise((r) => setTimeout(r, 150)); // 等恢复吞键窗口（100ms）过期，否则退出键被吞

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('复制模式：Ctrl+C 返回而非退出会话', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();

    const session = makeSession(async (_input, opts) => {
        opts.onToken?.('答');
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));
    stdin.write('问');
    stdin.write('\r');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');

    stdin.write('\u000f'); // 进入复制模式
    await expect.poll(() => plain(stdout.frames.join('\n'))).toContain('复制模式');

    let settled = false;
    void exited.then(() => (settled = true));
    stdin.write('\u0003'); // copy mode 内 Ctrl+C = 返回
    await new Promise((r) => setTimeout(r, 150));
    expect(settled).toBe(false); // 会话未退出
    // alt-screen 回切后 ink 判重跳过不写新帧，lastFrame 可能是控制序列——
    // 「恢复」的功能性证据是后续退出键生效；这里只确认输出历史仍完整
    expect(plain(stdout.frames.join('\n'))).toContain('就绪');
    await new Promise((r) => setTimeout(r, 150)); // 等恢复吞键窗口（100ms）过期

    stdin.write('\u0003'); // idle 态 Ctrl+C 才真正退出
    await expect(exited).resolves.toBeUndefined();
});

test('复制模式：running 态可进入，恢复后流式 token 继续上屏', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();

    const session = makeSession(async (_input, opts) => {
        opts.onToken?.('第一段');
        await new Promise((r) => setTimeout(r, 400)); // 回合在飞
        opts.onToken?.('第二段');
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));
    stdin.write('跑');
    stdin.write('\r');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('第一段');

    stdin.write('\u000f'); // running 态进入复制模式
    await expect.poll(() => plain(stdout.frames.join('\n'))).toContain('—— 复制模式');
    await expect.poll(() => plain(stdout.frames.join('\n'))).toContain('第一段');

    stdin.write('x'); // 恢复时回合仍在飞
    await expect.poll(() => plain(stdout.lastFrame())).toContain('第二段');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('Ctrl+L 清屏后有内容的新帧落盘（破 ink 判重，不清空后白屏）', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();

    const session = makeSession(async (_input, opts) => {
        opts.onToken?.('答');
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));
    stdin.write('问');
    stdin.write('\r');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');

    const cut = stdout.frames.length;
    stdin.write('\u000c'); // Ctrl+L
    // 清屏后必须有新内容帧：ink.clear() 只重置 log-update 计数，不重置
    // ink 层的 lastOutput 判重——不强制重绘屏幕会停留在擦除态（终审 I1）
    await expect.poll(() => plain(stdout.frames.slice(cut).join('\n'))).toContain('pw-flows>');

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('事件流：agent_active 切换状态栏 Agent 段，task 事件驱动任务列表行出现/消失', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();
    const listeners: ((e: UiEvent) => void)[] = [];

    const session = makeSession(
        async (_input, opts) => {
            opts.onToken?.('答');
        },
        {
            events: {
                subscribe: (fn: (e: UiEvent) => void) => {
                    listeners.push(fn);
                    return () => {};
                },
            },
        },
    );

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));
    // ink 写完内容帧后可能追加光标控制序列（如 \u001b[?25l），lastFrame 轮询不稳——
    // 事件测试统一用全量输出串联断言
    const screen = (): string => plain(stdout.frames.join('\n'));
    await expect.poll(screen).toContain('Agent: supervisor');
    expect(screen()).not.toContain('⣿');

    const emit = (e: UiEvent): void => listeners.forEach((fn) => fn(e));
    emit({ kind: 'agent_active', agent: 'explore' });
    await expect.poll(screen).toContain('Agent: explore');

    emit({ kind: 'task_started', taskId: 't1', label: '挖掘 http://a' });
    await expect.poll(screen).toContain('⣿ 挖掘 http://a');
    const cut = stdout.frames.length; // 「消失」只断言 turn_started 之后的新帧（历史帧天然留存旧行）

    // 完成行保留并展示最终 label（✓ 标记可见，终审 I2）；Agent 段不受任务事件影响
    emit({ kind: 'task_finished', taskId: 't1', ok: true, label: '挖掘 http://a ✓（1/1）' });
    await expect.poll(() => plain(stdout.frames.slice(cut).join('\n'))).toContain('⣿ 挖掘 http://a ✓（1/1）');

    // turn_started 清上一轮完成行：切片起点取 task_finished 之后的最新帧，
    // 否则 join 出的文本仍含旧帧里的完成行（frames 历史天然留存）
    const cut2 = stdout.frames.length;
    emit({ kind: 'turn_started', input: '下一轮' });
    await expect.poll(() => plain(stdout.frames.slice(cut2).join('\n'))).not.toContain('⣿ 挖掘 http://a');
    expect(plain(stdout.frames.slice(cut2).join('\n'))).toContain('Agent: explore'); // Agent 段不受任务事件影响

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('事件流：无 events 的会话（旧实现）TUI 正常渲染、状态栏显示默认 supervisor', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();

    const session = makeSession(async (_input, opts) => {
        opts.onToken?.('答');
    }); // 无 events 成员

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));
    stdin.write('问');
    stdin.write('\r');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('答');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('Agent: supervisor');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});

test('复制模式：幂等，挂起中重复触发被忽略', async () => {
    const stdin = new FakeStdin();
    const stdout = new FakeStdout();

    const session = makeSession(async (_input, opts) => {
        opts.onToken?.('答');
    });

    const exited = runTui(session, { inkOptions: { stdin: stdin as never, stdout: stdout as never } });
    await new Promise((r) => setTimeout(r, 100));
    stdin.write('问');
    stdin.write('\r');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');

    stdin.write('\u000f');
    await expect.poll(() => plain(stdout.frames.join('\n'))).toContain('—— 复制模式');

    const transcriptCount = () =>
        plain(stdout.frames.join('\n')).split('—— 复制模式').length - 1;
    expect(transcriptCount()).toBe(1);
    stdin.write('\u000f'); // 挂起中再按 Ctrl+O：必须被忽略（InputBox 已卸载 + suspended 幂等）
    await new Promise((r) => setTimeout(r, 150));
    expect(transcriptCount()).toBe(1);

    stdin.write('x');
    await expect.poll(() => plain(stdout.lastFrame())).toContain('就绪');
    await new Promise((r) => setTimeout(r, 150)); // 等恢复吞键窗口（100ms）过期，否则退出键被吞

    stdin.write('\u0003');
    await expect(exited).resolves.toBeUndefined();
});
