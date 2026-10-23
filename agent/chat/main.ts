/**
 * 对话式 Agent 入口：组装浏览器 / 登录 / ChatRunner，进入 REPL。
 * 用法：npx tsx agent/chat/main.ts（通常由 agent/cli.ts 的 chat 子命令 spawn）。
 */
import * as path from 'path';
import type { Page } from '@playwright/test';
import { BrowserSession } from './browser-session';
import type { PageHolder } from './browser-session';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { createChatModel } from '../llm/chat-model';
import { loadDotEnv, loadChatEnv } from '../utils/env';
import { loginIfFormPresent } from '../utils/login';
import { ChatRunner, resolveRunDir } from './runner';
import type { ChatRunnerOptions } from './runner';
import { loadPlugins, resolvePluginTools } from '../plugins/loader';
import type { PluginToolContext } from '../plugins/types';
import { loadPermissionRules } from './permissions';
import type { AllowRule } from './permissions';
import { runRepl } from './repl';
import type { DiagnoseHooks } from './diagnose-tools';
import type { AgentState, LoginEnv } from '../state';

const DEFAULT_MAX_HOPS = 25;

export interface ChatEnvOptions {
    /** 单轮工具调用上限（AGENT_CHAT_MAX_HOPS，默认 25） */
    maxHops: number;
    /** 是否免确认破坏性工具（AGENT_CHAT_AUTO_APPROVE） */
    autoApprove: boolean;
}

/** 从环境变量解析 chat 会话参数（纯函数，便于单测）。 */
export function parseChatEnv(env: NodeJS.ProcessEnv): ChatEnvOptions {
    const rawHops = Number.parseInt(env.AGENT_CHAT_MAX_HOPS ?? '', 10);
    const maxHops = Number.isFinite(rawHops) && rawHops > 0 ? rawHops : DEFAULT_MAX_HOPS;

    const rawApprove = (env.AGENT_CHAT_AUTO_APPROVE ?? '').trim().toLowerCase();
    const autoApprove = rawApprove === '1' || rawApprove === 'true' || rawApprove === 'yes';

    return { maxHops, autoApprove };
}

/**
 * 决定 chat 界面形态：TTY 默认整屏 TUI；AGENT_CHAT_UI=plain 或显式 'tui' 可覆盖；
 * 非 TTY（管道/CI）强制 plain——ink 整屏交互在非 TTY 下会挂死。
 */
export function resolveUiMode(env: NodeJS.ProcessEnv, isTTY: boolean): 'tui' | 'plain' {
    if (!isTTY) return 'plain';
    const raw = (env.AGENT_CHAT_UI ?? '').trim().toLowerCase();
    return raw === 'plain' ? 'plain' : 'tui';
}

export interface BuildSessionOptionsInput {
    maxHopsPerTurn?: number;
    autoApprove?: boolean;
    outputRoot?: string;
    /** 运行产物目录；缺省与 ChatRunner 同一解析规则（resolveRunDir） */
    runDir?: string;
    /** 权限 allowlist；缺省按 outputRoot ?? process.cwd() 读双配置文件 + 内置只读集 */
    permissionRules?: AllowRule[];
    /** 重建浏览器会话的回调；透传给 ChatRunner 以挂 restart_browser */
    restartBrowser?: () => Promise<Page>;
    /** 懒连接回调；透传给 ChatRunner 注入能力/ops 工具 */
    ensureBrowser?: () => Promise<Page>;
    /** REPL /login 手动连接入口；透传给 ChatRunner */
    connect?: () => Promise<void>;
    /** diagnoseAgent 修复动作钩子（reset_conversation / rerun_last_turn）；透传给 ChatRunner */
    diagnoseHooks?: DiagnoseHooks;
    /** 预构造的 ops 工具（插件管道产出）；缺省 buildOpsTools 包装 registry（注册表为空时为空表） */
    opsTools?: StructuredToolInterface[];
}

/** 组装 ChatRunner 选项（不触发真实副作用，便于单测）。 */
export function buildRunnerOptions(
    env: LoginEnv,
    page: PageHolder,
    model: BaseChatModel,
    opts: BuildSessionOptionsInput = {}
): ChatRunnerOptions {
    return {
        env,
        page,
        model,
        maxHopsPerTurn: opts.maxHopsPerTurn,
        autoApprove: opts.autoApprove ?? false,
        outputRoot: opts.outputRoot,
        runDir: opts.runDir,
        opsTools: opts.opsTools,
        permissionRules: opts.permissionRules ?? loadPermissionRules(opts.outputRoot ?? process.cwd()),
        restartBrowser: opts.restartBrowser,
        ensureBrowser: opts.ensureBrowser,
        connect: opts.connect,
        diagnoseHooks: opts.diagnoseHooks,
    };
}

/**
 * 浏览器连接门（纯接线，便于单测；终审 I-1/I-2）：
 * - ensureBrowser：懒连接——未启动时先取目标站点（未设抛中文指引错）再 start；
 *   started 仅在 start 成功后置位，失败下次可重试，不会 wedge 在「返回 undefined holder」上。
 * - reconnect：/login 手动入口——已启动时强制 restart 到当前目标站（切站后真重连，不假成功），
 *   未启动时等价首次 start。
 */
export function createBrowserGate(
    session: BrowserSession,
    getTarget: () => string | undefined
): { ensureBrowser: () => Promise<Page>; reconnect: () => Promise<Page> } {
    let started = false;
    const targetUrlError = '目标站点未设置：请先用 /target <url> 指定，或在对话中给出站点 URL';
    const startOnce = async (): Promise<Page> => {
        const target = getTarget();
        if (!target) throw new Error(targetUrlError);
        const page = await session.start(target);
        started = true;
        return page;
    };
    const ensureBrowser = async (): Promise<Page> => (started ? session.holder.current : startOnce());
    const reconnect = async (): Promise<Page> => (started ? session.restart(getTarget()) : startOnce());
    return { ensureBrowser, reconnect };
}

/**
 * 插件装配（A+2 唯一装配点）：加载 plugins/ 目录，把插件工具解析为 StructuredTool 列表。
 * ctx.state 走占位回填——工厂闭包持有 ctx、工具 invoke 时才读 state，
 * 调用方在 runner 构造后回填 assembly.ctx.state 即可。
 */
export interface PluginAssembly {
    tools: StructuredToolInterface[];
    warnings: string[];
    ctx: PluginToolContext;
}

export async function assemblePluginTools(
    gate: { ensureBrowser(): Promise<Page> },
    session: BrowserSession,
    runDir: string
): Promise<PluginAssembly> {
    const loaded = await loadPlugins();
    const ctx: PluginToolContext = {
        browser: {
            ensureBrowser: () => gate.ensureBrowser(),
            getPage: async () => session.holder.current!,
        },
        state: undefined as unknown as AgentState, // 占位：runner 构造后由调用方回填
        sessionId: runDir,
        runDir,
        config: undefined,
    };
    const tools = await resolvePluginTools(loaded, ctx);
    return { tools, warnings: loaded.warnings, ctx };
}

/** 启动对话式 Agent：懒连接模式——不立即拉起浏览器，首个需要页面的工具调用或 /login 时才连接并登录。 */
export async function main(): Promise<void> {
    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    // 凭据平移到 agent.env（spec 2026-10-20 session-target-url §3.4）：与 login.env 彻底解耦，
    // baseUrl 恒空串——目标站点是会话级运行时状态 state.targetUrl。
    const env = loadChatEnv(process.env);
    if (!env.username || !env.password) {
        throw new Error('agent.env 缺少 LOGIN_USERNAME / LOGIN_PASSWORD：请补充凭据后重试（chat Agent 不再读取 login.env）');
    }
    const model = createChatModel();
    const { maxHops, autoApprove } = parseChatEnv(process.env);

    // 登录用表单探测式：目标站点由对话决定，外站无登录表单是常态，跳过不再报错（spec §2.1）；
    // 产品站有表单，行为与 performLogin 完全一致。
    const session = new BrowserSession({ env, login: loginIfFormPresent });
    // 懒连接 + /login 重连门（终审 I-1/I-2）；目标站点取 runner.state.targetUrl——
    // 回调在首次调用时才执行，届时 runner 已赋值（先声明后赋值规避循环引用）。
    let runner: ChatRunner;
    const gate = createBrowserGate(session, () => runner.state.targetUrl);
    const { ensureBrowser } = gate;
    try {
        // diagnoseAgent 修复动作的生产接线（spec §2）：
        // - reset_conversation → runner.reset()（同 /reset 语义，保留页面与环境）；
        // - rerun_last_turn → 经 UI 队列重提交 lastUserInput——submit 走 ReplController 队列，
        //   与在飞回合并串行，绝不并发驱动同一 runner（终审 I-2）；
        // - lastUserInput 由 runner 在 turn 入口维护（系统指令输入不覆盖，终审 I-3）。
        // submitToUi 由下方 runRepl/runTui 的 onController 回填。
        let submitToUi: ((text: string) => void) | undefined;
        const diagnoseHooks: DiagnoseHooks = {
            resetConversation: () => {
                runner.reset();
            },
            rerunLastTurn: () => {
                const last = diagnoseHooks.lastUserInput;
                if (last) submitToUi?.(last);
            },
        };
        // 插件装配（A+2）：业务工具经插件管道注入（见 plugins/aisecgw），agent 核心零业务依赖
        const runDir = resolveRunDir({});
        const assembly = await assemblePluginTools(gate, session, runDir);
        for (const warning of assembly.warnings) console.warn(`[plugins] ${warning}`);
        runner = new ChatRunner(
            buildRunnerOptions(env, session.holder, model, {
                maxHopsPerTurn: maxHops,
                autoApprove,
                runDir,
                restartBrowser: () => gate.reconnect(),
                ensureBrowser,
                connect: async () => {
                    await gate.reconnect();
                },
                diagnoseHooks,
                opsTools: assembly.tools.length > 0 ? assembly.tools : undefined,
            })
        );
        assembly.ctx.state = runner.state;
        const uiMode = resolveUiMode(process.env, Boolean(process.stdin.isTTY));
        if (uiMode === 'tui') {
            console.log(
                `对话式 Agent 已就绪（TUI 模式，maxHops=${maxHops}, autoApprove=${autoApprove}，浏览器未连接：目标站点以对话中的 URL 或 /target <url> 为准，需要时自动连接并登录，或 /login 手动连接）。输入 /help 查看命令，Ctrl+C 或 /exit 退出。`
            );
            // 动态 import：tui 目录是 ESM 子包（package.json type:module），且 ink 依赖带
            // top-level await 的 yoga-layout——CJS 边界（本文件编译为 CJS）静态 require 会炸，
            // Node 的 require(ESM) 也不支持 TLA 模块，只有 dynamic import 可行。
            const { runTui } = await import('./tui/run-tui.js');
            await runTui(runner, { onController: (submit) => (submitToUi = submit) });
        } else {
            console.log(
                `对话式 Agent 已就绪（plain REPL 模式，maxHops=${maxHops}, autoApprove=${autoApprove}，浏览器未连接：目标站点以对话中的 URL 或 /target <url> 为准，需要时自动连接并登录，或 /login 手动连接）。输入 /help 查看命令，/exit 退出。`
            );
            await runRepl(runner, undefined, { onController: (submit) => (submitToUi = submit) });
        }
    } finally {
        // 幂等：未启动（browser 为 null）或浏览器已崩时 close() 都不会二次抛错掩盖主流程
        await session.close();
    }
}

// 仅在作为入口直接运行时启动，被测试 import 时不触发浏览器。
if (require.main === module) {
    main().catch((error) => {
        console.error(`[chat] 错误：${error instanceof Error ? error.message : String(error)}`);
        process.exit(1);
    });
}
