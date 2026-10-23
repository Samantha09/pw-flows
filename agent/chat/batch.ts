/**
 * 批量入口（Task 2, A1a/A1c/A1d）：goal/target 播种 → 登录 → 单轮 → 终态报告 → 进程退出码。
 *
 * 与 main.ts 的区别：无 TTY/REPL/TUI 依赖，面向子进程批量调用（CLI/CI）。
 * 契约见 spec 2026-10-23-unify-agent-systems-design §3.2（流程）、§5.1（退出码）：
 * - env：AGENT_CHAT_GOAL（或 --goal）+ AGENT_TARGET 为必需，缺失 exit 2；
 * - exit 0 全过 / 1 未通过或回合异常 / 2 参数缺失 / 3 登录或浏览器准备失败；
 * - 产物：<runDir>/final-report.md、<runDir>/batch-events.log（JSONL）；
 * - exit 1 谓词（§5.1）：turn_finished failed、或末条 testResults 缺失、或末条 success=false。
 */
import * as fs from 'fs';
import * as path from 'path';
import type { Page } from '@playwright/test';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { AgentState, LoginEnv } from '../state';
import { buildFinalReport } from '../utils/final-report';
import { loadChatEnv, loadDotEnv } from '../utils/env';
import { createChatModel } from '../llm/chat-model';
import { loginIfFormPresent } from '../utils/login';
import { BrowserSession } from './browser-session';
import { assemblePluginTools, buildRunnerOptions, createBrowserGate } from './main';
import type { PluginAssembly } from './main';
import { ChatRunner, resolveRunDir } from './runner';
import type { ChatRunnerOptions } from './runner';
import type { EventBus } from './events';

/** 批量环境解析结果。 */
export interface BatchEnv {
    /** 测试目标（AGENT_CHAT_GOAL） */
    goal?: string;
    /** 目标站点（AGENT_TARGET） */
    target?: string;
    /** 无头模式（AGENT_CHAT_HEADLESS，默认 true；'0'/'false' 关闭） */
    headless: boolean;
    /** 单轮工具调用上限（AGENT_CHAT_MAX_HOPS，默认 100） */
    maxHops: number;
    /** 运行产物目录（AGENT_RUN_DIR，缺省由 runner 按 .agent-output/<随机码> 解析） */
    runDir?: string;
}

/** 空白视为缺失。 */
function trimOrUndef(value: string | undefined): string | undefined {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
}

/** 从环境变量解析批量参数（纯函数，便于单测）。 */
export function parseBatchEnv(env: NodeJS.ProcessEnv): BatchEnv {
    const rawHops = Number.parseInt(env.AGENT_CHAT_MAX_HOPS ?? '', 10);
    const rawHeadless = (env.AGENT_CHAT_HEADLESS ?? '').trim().toLowerCase();
    return {
        goal: trimOrUndef(env.AGENT_CHAT_GOAL),
        target: trimOrUndef(env.AGENT_TARGET),
        headless: !(rawHeadless === '0' || rawHeadless === 'false'),
        maxHops: Number.isFinite(rawHops) && rawHops > 0 ? rawHops : 100,
        runDir: trimOrUndef(env.AGENT_RUN_DIR),
    };
}

/** runBatch 消费的 runner 最小面（真实 ChatRunner 结构兼容；测试注入假件）。 */
export interface BatchRunnerLike {
    readonly state: AgentState;
    readonly runDir: string;
    readonly events: EventBus;
    turn(input: string): Promise<void>;
}

/** 可注入依赖：真实路径全部缺省走默认实现。 */
export interface BatchOverrides {
    /** 登录环境；缺省 loadChatEnv(process.env) */
    env?: LoginEnv;
    /** 模型；缺省 createChatModel() */
    model?: BaseChatModel;
    /** 浏览器会话；缺省按 env/headless 构造（表单探测式登录） */
    session?: BrowserSession;
    /** 连接门工厂；缺省 createBrowserGate(session, getTarget) */
    createGate?: (
        session: BrowserSession,
        getTarget: () => string | undefined
    ) => { ensureBrowser(): Promise<Page>; reconnect(): Promise<Page> };
    /** runner 工厂（收到与真实路径相同的 ChatRunnerOptions）；缺省构造真实 ChatRunner */
    createRunner?: (options: ChatRunnerOptions) => BatchRunnerLike;
    /** 插件装配；缺省 assemblePluginTools（加载 plugins/ 真实目录）。测试注入 stub 保持隔离 */
    assemblePlugins?: (
        gate: { ensureBrowser(): Promise<Page>; reconnect(): Promise<Page> },
        session: BrowserSession,
        runDir: string
    ) => Promise<PluginAssembly>;
    /** 会话关闭钩子；缺省 session.close()（幂等，未启动也不抛错） */
    closeSession?: () => Promise<void>;
}

export interface BatchRunOptions {
    goal: string;
    target: string;
    headless: boolean;
    maxHops: number;
    runDir?: string;
    overrides?: BatchOverrides;
}

function errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

/**
 * 执行一次批量回合，返回进程退出码（spec §3.2 流程 / §5.1 谓词）。
 * 会话关闭在 finally 中执行，任何路径都会回收浏览器。
 */
export async function runBatch(options: BatchRunOptions): Promise<number> {
    const overrides = options.overrides ?? {};
    const env = overrides.env ?? loadChatEnv(process.env);
    const model = overrides.model ?? createChatModel();

    const session =
        overrides.session ?? new BrowserSession({ env, headless: options.headless, login: loginIfFormPresent });
    const closeSession = overrides.closeSession ?? (() => session.close());

    // 先声明后赋值：getTarget 回调在 ensureBrowser 首次调用时才执行（同 main.ts 模式）
    let runner: BatchRunnerLike;
    const gate =
        overrides.createGate?.(session, () => runner.state.targetUrl) ??
        createBrowserGate(session, () => runner.state.targetUrl);
    // 插件装配（A+2）：业务工具经插件管道注入；runDir 与 runner 同一解析规则，ctx.state 构造 runner 后回填
    const runDir = resolveRunDir({ runDir: options.runDir });
    const assembly = overrides.assemblePlugins
        ? await overrides.assemblePlugins(gate, session, runDir)
        : await assemblePluginTools(gate, session, runDir);
    for (const warning of assembly.warnings) console.warn(`[plugins] ${warning}`);
    const runnerOptions: ChatRunnerOptions = buildRunnerOptions(env, session.holder, model, {
        maxHopsPerTurn: options.maxHops,
        // 批量模式无人在场确认：破坏性操作全免确认（spec §3.2：工具确认门缺省放行）
        autoApprove: true,
        runDir,
        ensureBrowser: gate.ensureBrowser,
        restartBrowser: () => gate.reconnect(),
        opsTools: assembly.tools.length > 0 ? assembly.tools : undefined,
    });
    runner = overrides.createRunner?.(runnerOptions) ?? new ChatRunner(runnerOptions);
    assembly.ctx.state = runner.state;

    // 事件流落盘（JSONL）+ turn_finished 失败位捕获（§5.1 谓词输入）
    const eventLogPath = path.join(runner.runDir, 'batch-events.log');
    let turnFinishedFailed = false;
    runner.events.subscribe((e) => {
        fs.appendFileSync(eventLogPath, `${JSON.stringify(e)}\n`);
        if (e.kind === 'turn_finished' && e.failed) turnFinishedFailed = true;
    });

    // 播种（spec §3.2）：goal/target 在登录前写入领域状态，懒连接与工具闭包首轮即可读到
    runner.state.goal = options.goal;
    runner.state.targetUrl = options.target;

    try {
        // ① 登录与浏览器准备失败 → exit 3（不写报告，无测试产物可报告）
        try {
            await gate.ensureBrowser();
        } catch (err) {
            console.error(`[batch] 登录或浏览器准备失败：${errorMessage(err)}`);
            return 3;
        }

        // ② 单轮执行；网关错误等异常 → 仍写报告并 exit 1
        let turnError: string | undefined;
        try {
            await runner.turn(options.goal);
        } catch (err) {
            turnError = errorMessage(err);
        }

        // ③ 终态报告：回写 state.finalReport 并落盘（buildFinalReport 是体系一搬迁的公共模块）
        let report = buildFinalReport(runner.state);
        if (turnError) report += `\n异常：${turnError}`;
        runner.state.finalReport = report;
        const reportPath = path.join(runner.runDir, 'final-report.md');
        fs.writeFileSync(reportPath, report);
        console.log(`[batch] 终态报告已写入：${reportPath}`);
        console.log(report);

        // ④ 退出码谓词（§5.1）：turn 失败、或末条测试缺失、或末条未通过 → exit 1；
        //    早期失败残留但末条通过（自愈翻绿）→ exit 0
        const last = runner.state.testResults[runner.state.testResults.length - 1];
        if (turnError || turnFinishedFailed || !last?.success) return 1;
        return 0;
    } finally {
        await closeSession();
    }
}

/** 解析 --goal <v>/--goal=<v>/--headless/--no-headless（argv 优先于 env 显式值，env 优先于缺省）。 */
function parseArgv(argv: string[]): { goal?: string; headless?: boolean } {
    let goal: string | undefined;
    let headless: boolean | undefined;
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--goal') goal = argv[++i];
        else if (arg.startsWith('--goal=')) goal = arg.slice('--goal='.length);
        else if (arg === '--headless') headless = true;
        else if (arg === '--no-headless') headless = false;
    }
    return { goal, headless };
}

/**
 * 批量入口 main：缺 goal/target → exit 2；否则执行 runBatch 并以其返回值为退出码。
 * 由 cli.ts 子进程方式调用（Task 4 接线）；也可直接 `npx tsx agent/chat/batch.ts`。
 */
export async function main(): Promise<void> {
    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    const fromEnv = parseBatchEnv(process.env);
    const argv = parseArgv(process.argv.slice(2));
    const goal = trimOrUndef(argv.goal) ?? fromEnv.goal;
    const target = fromEnv.target;
    if (!goal || !target) {
        console.error('[batch] 缺少目标：请通过 --goal 或 AGENT_CHAT_GOAL 提供测试目标，通过 AGENT_TARGET 提供目标站点');
        process.exit(2);
    }
    const code = await runBatch({
        goal,
        target,
        headless: argv.headless ?? fromEnv.headless,
        maxHops: fromEnv.maxHops,
        runDir: fromEnv.runDir,
    });
    process.exit(code);
}

// 仅在作为入口直接运行时启动，被测试 import 时不触发。
if (require.main === module) {
    main().catch((error) => {
        console.error(`[batch] 错误：${errorMessage(error)}`);
        process.exit(1);
    });
}
