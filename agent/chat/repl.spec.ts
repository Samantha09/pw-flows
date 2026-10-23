import { PassThrough } from 'stream';
import { test, expect } from '../../fixtures';
import { feedLine, decideLine, ReplController, MAX_QUEUE, runRepl } from './repl';
import type { ReplSession } from './repl';
import type { TurnHandlers } from './runner';

test('普通整行直接提交，缓冲区清空', () => {
    const r = feedLine('', '帮我探索站点');
    expect(r.submit).toBe('帮我探索站点');
    expect(r.nextBuffer).toBe('');
    expect(r.command).toBeUndefined();
});

test('以反斜杠结尾进入续行，累积到缓冲区，无 submit', () => {
    const r1 = feedLine('', '第一段 \\');
    expect(r1.submit).toBeUndefined();
    expect(r1.nextBuffer).toBe('第一段 ');

    const r2 = feedLine(r1.nextBuffer, '第二段');
    expect(r2.submit).toBe('第一段 \n第二段');
    expect(r2.nextBuffer).toBe('');
});

test('缓冲区为空时整行 /status 识别为命令', () => {
    const r = feedLine('', '/status');
    expect(r.command).toBe('status');
    expect(r.submit).toBeUndefined();

    expect(feedLine('', '  /tools  ').command).toBe('tools');
});

test('缓冲区非空时 /status 当作普通文本', () => {
    const r = feedLine('累积', '/status');
    expect(r.command).toBeUndefined();
    expect(r.submit).toBe('累积\n/status');
});

test('粘贴整块含换行的输入原样提交', () => {
    const block = '第一步\n第二步\n第三步';
    const r = feedLine('', block);
    expect(r.submit).toBe(block);
    expect(r.nextBuffer).toBe('');
});

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** 可控假会话：turn 返回可手动 resolve 的 promise，并记录 input / signal。 */
function makeControlledSession() {
    const started: { input: string; signal?: AbortSignal; resolve: () => void }[] = [];
    const session: ReplSession = {
        state: {} as never,
        messages: { length: 0 },
        reset() {},
        listTools() {
            return [];
        },
        turn(input, opts) {
            return new Promise<void>((resolve) => {
                started.push({ input, signal: opts?.signal, resolve });
            });
        },
    };
    return { session, started };
}

function makeController(session: ReplSession, extra: { turnHandlers?: TurnHandlers } = {}) {
    const lines: string[] = [];
    const controller = new ReplController({
        session,
        out: (t: string) => lines.push(t),
        onPrompt: () => {},
        onExit: () => {},
        ...extra,
    });
    return { controller, lines };
}

test('decideLine：running 下只识别 /stop /interrupt /clear，其余原样入队', () => {
    expect(decideLine('running', '随便说点什么')).toEqual({ kind: 'enqueue', text: '随便说点什么' });
    expect(decideLine('running', '/stop')).toEqual({ kind: 'control', command: 'stop' });
    expect(decideLine('running', '  /stop  ')).toEqual({ kind: 'control', command: 'stop' });
    expect(decideLine('running', '/interrupt')).toEqual({ kind: 'control', command: 'stop' });
    expect(decideLine('running', '/clear')).toEqual({ kind: 'control', command: 'clear' });
    expect(decideLine('running', '/status')).toEqual({ kind: 'enqueue', text: '/status' });
});

test('decideLine：confirming 下 y/yes 接受，其余拒绝', () => {
    expect(decideLine('confirming', 'y')).toEqual({ kind: 'confirm', answer: true });
    expect(decideLine('confirming', 'YES')).toEqual({ kind: 'confirm', answer: true });
    expect(decideLine('confirming', 'a')).toEqual({ kind: 'confirm', answer: 'always' }); // 记住允许
    expect(decideLine('confirming', 'n')).toEqual({ kind: 'confirm', answer: false });
    expect(decideLine('confirming', '')).toEqual({ kind: 'confirm', answer: false });
});

test('decideLine：idle 一律交给 feedLine', () => {
    expect(decideLine('idle', '你好')).toEqual({ kind: 'feed' });
    expect(decideLine('idle', '/status')).toEqual({ kind: 'feed' });
});

test('队列 FIFO：running 中提交入队，回合结束后自动逐条执行', async () => {
    const { session, started } = makeControlledSession();
    const { controller } = makeController(session);

    controller.handleLine('A');
    await tick();
    expect(started.map((s) => s.input)).toEqual(['A']);
    expect(controller.mode).toBe('running');

    controller.handleLine('B');
    controller.handleLine('C');
    await tick();
    expect(started.map((s) => s.input)).toEqual(['A']); // B/C 未启动
    expect(controller.queueLength).toBe(2);

    started[0].resolve();
    await tick();
    expect(started.map((s) => s.input)).toEqual(['A', 'B']);

    started[1].resolve();
    await tick();
    expect(started.map((s) => s.input)).toEqual(['A', 'B', 'C']);

    started[2].resolve();
    await tick();
    expect(controller.mode).toBe('idle');
});

test('打断：/stop 令当前回合 signal.aborted，队列保留并继续执行', async () => {
    const { session, started } = makeControlledSession();
    const { controller } = makeController(session);

    controller.handleLine('A');
    await tick();
    controller.handleLine('B');
    await tick();
    expect(started[0].signal?.aborted).toBe(false);

    controller.handleLine('/stop');
    expect(started[0].signal?.aborted).toBe(true);
    expect(controller.queueLength).toBe(1); // 队列保留

    started[0].resolve();
    await tick();
    expect(started.map((s) => s.input)).toEqual(['A', 'B']); // 打断后下一条仍被执行
});

test('Ctrl-C（interrupt）在 running 下等价 /stop', async () => {
    const { session, started } = makeControlledSession();
    const { controller } = makeController(session);

    controller.handleLine('A');
    await tick();
    controller.interrupt();
    expect(started[0].signal?.aborted).toBe(true);
});

test('/clear 清空待发送队列，已排队项永不启动', async () => {
    const { session, started } = makeControlledSession();
    const { controller } = makeController(session);

    controller.handleLine('A');
    await tick();
    controller.handleLine('B');
    controller.handleLine('C');
    await tick();

    controller.handleLine('/clear');
    expect(controller.queueLength).toBe(0);

    started[0].resolve();
    await tick();
    expect(started.map((s) => s.input)).toEqual(['A']); // B/C 永不启动
    expect(controller.mode).toBe('idle');
});

test('队列上限：第 MAX_QUEUE 条成功、第 MAX_QUEUE+1 条被拒', async () => {
    const { session } = makeControlledSession();
    const { controller, lines } = makeController(session);

    controller.handleLine('A');
    await tick();
    for (let i = 0; i < MAX_QUEUE; i++) controller.handleLine(`第${i}条`);
    expect(controller.queueLength).toBe(MAX_QUEUE);

    controller.handleLine('溢出');
    expect(controller.queueLength).toBe(MAX_QUEUE);
    expect(lines.some((l) => l.includes('已满'))).toBe(true);
});

test('running 下空行不入队', async () => {
    const { session } = makeControlledSession();
    const { controller } = makeController(session);

    controller.handleLine('A');
    await tick();
    controller.handleLine('');
    controller.handleLine('   ');
    expect(controller.queueLength).toBe(0);
});

test('确认门并入 readline：y 接受、空行拒绝', async () => {
    const results: (boolean | 'always')[] = [];
    const session: ReplSession = {
        state: {} as never,
        messages: { length: 0 },
        reset() {},
        listTools() {
            return [];
        },
        async turn(_input, opts) {
            results.push(await opts!.confirm!({ tool: 'x', argsText: '{}', question: '是否继续？[y 确认 / n 取消] ', rememberable: false }));
        },
    };

    const c1 = makeController(session).controller;
    c1.handleLine('删除');
    await tick();
    expect(c1.mode).toBe('confirming');
    c1.handleLine('y');
    await tick();
    expect(results).toEqual([true]);

    const c2 = makeController(session).controller;
    c2.handleLine('删除');
    await tick();
    c2.handleLine('');
    await tick();
    expect(results).toEqual([true, false]);
});

test('confirming 下 Ctrl-C = 拒绝该确认，不强杀回合', async () => {
    const results: (boolean | 'always')[] = [];
    const session: ReplSession = {
        state: {} as never,
        messages: { length: 0 },
        reset() {},
        listTools() {
            return [];
        },
        async turn(_input, opts) {
            results.push(await opts!.confirm!({ tool: 'x', argsText: '{}', question: '是否继续？[y 确认 / n 取消] ', rememberable: false }));
        },
    };
    const { controller } = makeController(session);
    controller.handleLine('删除');
    await tick();
    expect(controller.mode).toBe('confirming');

    controller.interrupt();
    await tick();
    expect(results).toEqual([false]);
});

test('confirm 未决时回合抛错：控制器不卡在 confirming，队列继续', async () => {
    const session: ReplSession = {
        state: {} as never,
        messages: { length: 0 },
        reset() {},
        listTools() {
            return [];
        },
        async turn(input, opts) {
            // 诊断指令回合直接成功：隔离自动调起的连锁，让本测试只验证 confirm 复位语义
            if (input.includes('diagnoseAgent')) return;
            await opts!.confirm!({ tool: 'x', argsText: '{}', question: 'q [y 确认 / n 取消] ', rememberable: false });
            // 模拟 runner 契约：自愈放弃时先回调 onTurnError 再抛
            opts!.onTurnError?.({ message: '回合炸了', where: 'exploreAgent' });
            throw new Error('回合炸了');
        },
    };
    const { controller, lines } = makeController(session);
    controller.handleLine('删除');
    await tick();
    expect(controller.mode).toBe('confirming');

    controller.handleLine('y'); // 放行后回合抛错
    await tick();
    expect(controller.mode).toBe('idle'); // finally 复位，未卡死
    // 新格式：带出错位置的错误行；不再出现旧「执行出错」兜底（已报告过）
    expect(lines.some((l) => l.includes('⛔ exploreAgent 调用失败：回合炸了'))).toBe(true);
    expect(lines.some((l) => l.includes('执行出错'))).toBe(false);
});

test('非 runner session 抛错且不回调 onTurnError：旧「执行出错」兜底仍打印', async () => {
    const session: ReplSession = {
        state: {} as never,
        messages: [],
        connect: undefined,
        reset() {},
        listTools() {
            return [];
        },
        async turn() {
            throw new Error('原始错误');
        },
    };
    const { controller, lines } = makeController(session);
    controller.handleLine('hi');
    await tick();
    expect(controller.mode).toBe('idle');
    expect(lines.some((l) => l.includes('执行出错：原始错误'))).toBe(true);
});

test('用户自定义 onTurnError 覆盖默认：自定义被调、默认 ⛔ 行与兜底都不出现', async () => {
    const session: ReplSession = {
        state: {} as never,
        messages: [],
        connect: undefined,
        reset() {},
        listTools() {
            return [];
        },
        async turn(input, opts) {
            // 诊断指令回合直接成功：隔离自动调起的连锁，让本测试只验证自定义 onTurnError 语义
            if (input.includes('diagnoseAgent')) return;
            opts!.onTurnError?.({ message: '炸了', where: 'supervisor' });
            throw new Error('炸了');
        },
    };
    const custom: { message: string; where?: string }[] = [];
    const { controller, lines } = makeController(session, { turnHandlers: { onTurnError: (i) => custom.push(i) } });
    controller.handleLine('hi');
    await tick();
    expect(custom).toEqual([{ message: '炸了', where: 'supervisor' }]);
    expect(lines.some((l) => l.includes('⛔'))).toBe(false);
    expect(lines.some((l) => l.includes('执行出错'))).toBe(false);
});

test('running 下押入的内建命令在出队时按命令执行，不当作用户消息发给模型', async () => {
    const { session, started } = makeControlledSession();
    const { controller } = makeController(session);

    controller.handleLine('A');
    await tick();
    expect(started.map((s) => s.input)).toEqual(['A']);

    controller.handleLine('/exit'); // running 下按普通文本入队
    await tick();
    expect(controller.queueLength).toBe(1);

    started[0].resolve();
    await tick();
    // 修复前：'/exit' 会作为一条回合启动（started 变为 ['A', '/exit']）；
    // 修复后：出队时就地执行退出命令，不启动回合
    expect(started.map((s) => s.input)).toEqual(['A']);
});

test('runRepl：回合进行中 EOF（Ctrl-D）→ 中止在飞回合，不产生未处理拒绝', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const started: { signal?: AbortSignal }[] = [];
    let finishTurn!: () => void;
    const session: ReplSession = {
        state: {} as never,
        messages: { length: 0 },
        reset() {},
        listTools() {
            return [];
        },
        turn(_input, opts) {
            started.push({ signal: opts?.signal });
            return new Promise<void>((resolve) => {
                finishTurn = resolve;
            });
        },
    };

    const done = runRepl(session, { input, output });
    input.write('第一句\n');
    await tick();
    expect(started.length).toBe(1);
    expect(started[0].signal?.aborted).toBe(false);

    input.end(); // 模拟 Ctrl-D / EOF
    await done; // runRepl 随 readline 关闭而结束
    expect(started[0].signal?.aborted).toBe(true); // 修复前为 false
    finishTurn(); // 收尾，避免悬挂的回合
    await tick();
});

// ---- /login 懒连接命令 ----

test('/login 调用 session.connect 并输出成功文案', async () => {
    let connected = 0;
    const session: ReplSession = {
        ...makeControlledSession().session,
        connect: async () => {
            connected += 1;
        },
    };
    const { lines, controller } = makeController(session);
    controller.handleLine('/login');
    await tick();
    expect(connected).toBe(1);
    expect(lines.some((l) => l.includes('已连接'))).toBe(true);
    controller.close();
});

test('/login 失败时输出错误且 REPL 继续可用', async () => {
    const session: ReplSession = {
        ...makeControlledSession().session,
        state: {
            sitemap: [],
            generatedPages: [],
            generatedRoutes: [],
            generatedSpecs: [],
            testResults: [],
        } as never,
        connect: async () => {
            throw new Error('登录失败：密码错误');
        },
    };
    const { lines, controller } = makeController(session);
    controller.handleLine('/login');
    await tick();
    expect(lines.some((l) => l.includes('登录失败：密码错误'))).toBe(true);
    controller.handleLine('/status');
    await tick();
    expect(lines.some((l) => l.includes('会话状态'))).toBe(true);
    controller.close();
});

// ---- /doctor 与回合失败后自动调起 diagnoseAgent（spec 2026-10-20 diagnoseAgent §3）----

/** 假会话：除诊断指令外一律按 runner 契约失败（onTurnError + throw）。 */
function makeFailingSession() {
    const started: string[] = [];
    const session: ReplSession = {
        state: {} as never,
        messages: { length: 0 },
        reset() {},
        listTools() {
            return [];
        },
        async turn(input, opts) {
            started.push(input);
            if (input.includes('diagnoseAgent')) return; // 诊断回合本身成功
            opts?.onTurnError?.({ message: '400 子 Agent 内部调用失败', where: 'planAgent' });
            throw new Error('400 子 Agent 内部调用失败');
        },
    };
    return { session, started };
}

test('/doctor 提交固定诊断指令回合（含 diagnoseAgent 字样）', async () => {
    const { session, started } = makeFailingSession();
    const { controller, lines } = makeController(session);

    controller.handleLine('/doctor');
    await tick();
    expect(started.length).toBe(1);
    expect(started[0]).toContain('diagnoseAgent');
    expect(started[0]).toContain('系统指令');
    expect(lines.some((l) => l.includes('未知命令'))).toBe(false);
    await tick();
    expect(controller.mode).toBe('idle');
    controller.close();
});

test('普通回合失败后自动提交诊断指令（读日志/会话状态、排查根因）', async () => {
    const { session, started } = makeFailingSession();
    const { controller } = makeController(session);

    controller.handleLine('生成测试计划');
    await tick();
    await tick();
    // 第一轮回合失败 → 队列自动补一条诊断指令并被 pump 执行
    expect(started.length).toBe(2);
    expect(started[1]).toContain('diagnoseAgent');
    expect(started[1]).toContain('上轮回合失败');
    await tick();
    expect(controller.mode).toBe('idle');
    controller.close();
});

test('防连锁：诊断指令回合自身失败不再触发自动调起', async () => {
    const started: string[] = [];
    const session: ReplSession = {
        state: {} as never,
        messages: { length: 0 },
        reset() {},
        listTools() {
            return [];
        },
        async turn(input, opts) {
            started.push(input);
            // 所有回合都失败，包括诊断指令回合本身
            opts?.onTurnError?.({ message: '排查也炸了', where: 'diagnoseAgent' });
            throw new Error('排查也炸了');
        },
    };
    const { controller } = makeController(session);

    controller.handleLine('随便聊聊');
    await tick();
    await tick();
    // 只应产生两轮：原回合 + 自动诊断回合；诊断回合失败后不得再连锁
    expect(started.length).toBe(2);
    expect(started[1]).toContain('diagnoseAgent');
    await tick();
    expect(controller.queueLength).toBe(0);
    expect(controller.mode).toBe('idle');
    controller.close();
});

// ---- controller.submit 与 onController（终审 I-2：rerun_last_turn 经队列重提交的生产路径）----

test('controller.submit：等价用户键入提交；running 下入队等本轮结束后执行', async () => {
    const { session, started } = makeControlledSession();
    const { controller } = makeController(session);

    controller.submit('第一条');
    await tick();
    expect(started.map((s) => s.input)).toEqual(['第一条']);

    controller.submit('第二条'); // running 下 → 入队
    await tick();
    expect(controller.queueLength).toBe(1);

    started[0].resolve();
    await tick();
    expect(started.map((s) => s.input)).toEqual(['第一条', '第二条']);
    started[1].resolve();
    await tick();
    expect(controller.mode).toBe('idle');
    controller.close();
});

test('runRepl：onController 回调拿到 submit，从外部提交输入（rerun 重提交路径）', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const started: string[] = [];
    const session: ReplSession = {
        state: {} as never,
        messages: { length: 0 },
        reset() {},
        listTools() {
            return [];
        },
        turn(inputText) {
            started.push(inputText);
            return Promise.resolve();
        },
    };

    let capturedSubmit: ((text: string) => void) | undefined;
    const done = runRepl(session, { input, output }, { onController: (submit) => (capturedSubmit = submit) });
    await tick();
    expect(capturedSubmit).toBeDefined();

    capturedSubmit?.('重跑上一条输入');
    await tick();
    expect(started).toEqual(['重跑上一条输入']);

    input.end();
    await done;
});

// ---- 会话级目标站点：/target 命令（spec 2026-10-20 session-target-url §3.2）----

test('/target 带参数调用 session.setTarget，非法 URL 报错且不调用', async () => {
    const targets: string[] = [];
    const session: ReplSession = {
        state: {
            sitemap: [],
            generatedPages: [],
            generatedRoutes: [],
            generatedSpecs: [],
            testResults: [],
            targetUrl: undefined,
        } as never,
        messages: { length: 0 },
        reset() {},
        listTools() {
            return [];
        },
        turn() {
            return Promise.resolve();
        },
        setTarget(url: string) {
            if (!/^https?:\/\//.test(url)) throw new Error(`目标站点必须是 http(s) URL：${url}`);
            targets.push(url);
        },
    };
    const { controller, lines } = makeController(session);

    controller.handleLine('/target http://127.0.0.1:8000');
    await tick();
    expect(targets).toEqual(['http://127.0.0.1:8000']);
    // 终审 I-1：切站后必须提示重连路径，否则用户不知浏览器仍停在旧站
    expect(lines.some((l) => l.includes('/login'))).toBe(true);

    controller.handleLine('/target not-a-url');
    await tick();
    expect(targets).toEqual(['http://127.0.0.1:8000']); // 未追加
    expect(lines.some((l) => l.includes('目标站点'))).toBe(true);
    controller.close();
});

test('/status 展示当前目标站点', async () => {
    const session: ReplSession = {
        state: {
            sitemap: [],
            generatedPages: [],
            generatedRoutes: [],
            generatedSpecs: [],
            testResults: [],
            targetUrl: 'http://127.0.0.1:8000',
        } as never,
        messages: { length: 0 },
        reset() {},
        listTools() {
            return [];
        },
        turn() {
            return Promise.resolve();
        },
    };
    const { controller, lines } = makeController(session);
    controller.handleLine('/status');
    await tick();
    expect(lines.some((l) => l.includes('目标站点：http://127.0.0.1:8000'))).toBe(true);
    controller.close();
});
