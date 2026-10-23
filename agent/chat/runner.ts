/**
 * ChatRunner：对话 Agent 的会话持有者。
 * 持有领域 AgentState 与工具落地实现；每轮把用户输入包成 HumanMessage 交给对话图，
 * 图内工具 interrupt() 暂停时用 getState 侦测，经 confirm 回调取答复后 resume 续跑。
 * 领域状态由本类持有，图 state 只存 messages（spec §5.2）。
 */
import { HumanMessage, ToolMessage } from '@langchain/core/messages';
import type { AIMessage, BaseMessage } from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { tool } from '@langchain/core/tools';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'path';
import { z } from 'zod';
import { MemorySaver, Command, GraphRecursionError } from '@langchain/langgraph';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import type { AgentState, LoginEnv } from '../state';
import { buildPageCatalog } from '../tools/page-catalog';
import { AgentLogger } from '../utils/logger';
import { buildCapabilityTools, isDestructiveTool } from './capability-tools';
import { buildOpsTools } from './ops-tools';
import { buildChatGraph } from './graph';
import { createEventBus, formatRecentEvents } from './events';
import type { UiEvent, AgentName, EventBus } from './events';
import { DOMAIN_STATE_KEYS } from './state';
import type { ChatState } from './state';
import { confirmDestructive } from './tool-guard';
import type { ConfirmAnswer, ConfirmRequest } from './tool-guard';
import { deriveAllowRules, isAllowed, loadPermissionRules, recordPermissionRule, serializeAllowRule } from './permissions';
import type { AllowRule } from './permissions';
import type { PageHolder } from './browser-session';
import { buildRestartBrowserTool } from './browser-tools';
import { buildDiagnoseTools } from './diagnose-tools';
import type { DiagnoseHooks } from './diagnose-tools';
import { buildSystemTools } from './system-tools';

const DEFAULT_MAX_HOPS = 25;

/** 按 DOMAIN_STATE_KEYS 从来源对象抽取领域通道快照（丢弃 undefined 值）。 */
function pickDomain(source: Record<string, unknown>): Partial<ChatState> {
    const out: Record<string, unknown> = {};
    for (const key of DOMAIN_STATE_KEYS) {
        const value = source[key];
        if (value !== undefined) out[key] = value;
    }
    return out as Partial<ChatState>;
}

/** 从消息 content 抽取纯文本（string 原样；block 数组只拼接 text 块，忽略其余类型）。 */
function extractText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        return content
            .filter((b): b is { type: string; text?: string } => typeof b === 'object' && b !== null)
            .filter((b) => b.type === 'text' && typeof b.text === 'string')
            .map((b) => b.text as string)
            .join('');
    }
    return '';
}

/** 工具参数摘要：紧凑 JSON，超长截断（活动行展示用，不追求可逆）。 */
function safeJsonSummary(args: unknown): string {
    try {
        const json = JSON.stringify(args ?? {});
        return json.length > 120 ? `${json.slice(0, 117)}…` : json;
    } catch {
        return String(args);
    }
}

/**
 * 每跳（agent + tools）消耗 2 个 super-step，故 recursionLimit = 2 * maxHops。
 * 取偶数使触限恰好发生在 tools 节点完成后，检查点尾部为 ToolMessage；
 * 若为奇数会停在 agent 节点后，留下带 tool_calls 却无 ToolMessage 应答的 AIMessage，
 * 下一轮真实模型 API 会因 tool_use 缺 tool_result 直接 400（审查实证）。
 */
export function recursionLimitFor(maxHops: number): number {
    return maxHops * 2;
}

/** 单轮可选参数：打断信号与确认回调覆盖。 */
export interface TurnOptions {
    /** 打断信号；透传给 LangGraph 作为 config.signal */
    signal?: AbortSignal;
    /** 确认回调覆盖；缺省用构造时的 confirm */
    confirm?: (request: ConfirmRequest) => Promise<ConfirmAnswer>;
}

/** 流式回调：turn 执行过程中把 supervisor 正文与工具活动实时外抛（TUI 渲染用）。 */
export interface TurnHandlers {
    /** supervisor 正文的文本块；子 Agent（explore/plan/run）内部 token 不透传，避免污染用户可见回答 */
    onToken?: (text: string) => void;
    /** 任意 Agent 节点发起的工具调用活动（含 transfer_to_* 移交），供 UI 渲染活动行 */
    onToolCall?: (info: { name: string; argsSummary: string }) => void;
    /** 自愈与瞬时重试全部放弃、错误即将向上抛时回调一次；where 为最近活动的图命名空间（supervisor/exploreAgent…），可能缺失 */
    onTurnError?: (info: { message: string; where?: string }) => void;
}

/** 单回合自愈次数上限：确定性错误注入反馈让主管自行决策的最大轮数（spec 2026-10-20 §2.2）。 */
export const MAX_SELF_REPAIR = 2;
/** 单回合瞬时错误自动重试上限：429/5xx/网络类，退避重试不耗自愈额度、不注入反馈。 */
export const MAX_TRANSIENT_RETRY = 2;

/** 瞬时错误判定：HTTP 429/5xx，或网络类错误消息（fetch failed/ECONNRESET/ETIMEDOUT/socket hang up）。 */
export function isTransientError(err: unknown): boolean {
    const status = (err as { status?: number })?.status;
    if (status === 429 || (typeof status === 'number' && status >= 500)) return true;
    const msg = err instanceof Error ? err.message : String(err);
    return /fetch failed|ECONNRESET|ETIMEDOUT|socket hang up/i.test(msg);
}

/** 瞬时重试退避基数（ms）：500×2^n + 随机抖动。 */
function backoffMs(attempt: number): number {
    return 500 * 2 ** attempt + Math.random() * 250;
}

/** 检查点命名空间前缀 → AgentName（大小写不敏感：框架 handoff 工具名会把图名小写）。 */
const NS_TO_AGENT: Record<string, AgentName> = {
    supervisor: 'supervisor',
    exploreagent: 'explore',
    planagent: 'plan',
    runagent: 'run',
    diagnoseagent: 'diagnose',
};

/** 从检查点命名空间推导活跃 Agent（取 ':' 前前缀；未知返回 undefined）。 */
export function nsToAgentName(ns: string): AgentName | undefined {
    const head = ns.split(':')[0] ?? '';
    return NS_TO_AGENT[head.toLowerCase()];
}

export interface ChatRunnerOptions {
    env: LoginEnv;
    /** 页面持有者；工具执行时读 .current，重启浏览器无需重装工具 */
    page: PageHolder;
    model: BaseChatModel;
    /** 重建浏览器会话的回调；缺省不挂 restart_browser 工具 */
    restartBrowser?: () => Promise<Page>;
    /** 懒连接回调：首个需要页面的工具调用时拉起浏览器并登录；缺省表示无懒连接 */
    ensureBrowser?: () => Promise<Page>;
    /** REPL /login 手动连接的入口；缺省时 ChatRunner 不暴露 connect */
    connect?: () => Promise<void>;
    outputRoot?: string;
    /**
     * 运行产物目录（日志、批量侦察 dom.json 等）的根：缺省
     * env.AGENT_RUN_DIR ?? resolve(outputRoot ?? process.cwd(), '.agent-output', <8位随机码>)——
     * 每会话一个随机码子目录，跨会话产物天然隔离；显式传值则固定落点。
     * 解析结果会回写 process.env.AGENT_RUN_DIR，execute_script 的子进程（spawn 继承环境）
     * 因此把 scout 等脚本产物写进同一会话目录。
     */
    runDir?: string;
    /** 单轮工具调用上限，默认 25 */
    maxHopsPerTurn?: number;
    /** 破坏性工具是否免确认，默认 false */
    autoApprove?: boolean;
    /**
     * 权限 allowlist（permissions.allow 语义）：命中即视同 autoApprove 放行。
     * 缺省 loadPermissionRules() 按 outputRoot ?? process.cwd() 读双配置文件并合入内置只读集；
     * 显式传 [] 可关闭内置集（不推荐——只读操作也会逐次确认）。
     */
    permissionRules?: AllowRule[];
    /** 确认回调；默认走 readline y/n。入参为工具中断载荷；'always'=接受并记住允许（持久化）。 */
    confirm?: (request: ConfirmRequest) => Promise<ConfirmAnswer>;
    logger?: AgentLogger;
    /** 预构造的能力工具；缺省时用 buildCapabilityTools */
    capabilityTools?: StructuredToolInterface[];
    /** diagnoseAgent 修复动作的出图钩子；缺省时诊断工具返回「不支持」说明（spec diagnoseAgent §4） */
    diagnoseHooks?: DiagnoseHooks;
    /**
     * 预构造的 ops 工具；缺省时用 buildOpsTools(registry)。
     * 注入的工具同样经过 runner 层确认门：破坏性判定按 isDestructiveTool 名称白名单，
     * 未登记进 READONLY_OPS 的 ops 一律视为破坏性需确认（注入只读 ops 前请先登记白名单）。
     */
    opsTools?: StructuredToolInterface[];
    /** 缺省 MemorySaver */
    checkpointer?: BaseCheckpointSaver;
    /** 瞬时重试退避的 sleep 实现；测试注入立即返回，默认 setTimeout。 */
    sleep?: (ms: number) => Promise<void>;
}

/**
 * 解析运行产物目录（ChatRunner 构造与插件装配共用同一规则，保证 ctx.runDir 与 runner.runDir 一致）：
 * 显式 > AGENT_RUN_DIR > <outputRoot ?? cwd>/.agent-output/<8位随机码>（每会话隔离）。
 */
export function resolveRunDir(options: { runDir?: string; outputRoot?: string } = {}): string {
    return (
        options.runDir ??
        (process.env.AGENT_RUN_DIR
            ? resolve(process.env.AGENT_RUN_DIR)
            : resolve(options.outputRoot ?? process.cwd(), '.agent-output', randomBytes(4).toString('hex')))
    );
}

/** 默认确认：readline 询问 y/n。 */
async function defaultConfirm(request: ConfirmRequest): Promise<boolean> {    const readline = await import('readline');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
        const answer = await new Promise<string>((resolve) => rl.question(request.question, resolve));
        return /^y(es)?$/i.test(answer.trim());
    } finally {
        rl.close();
    }
}

/** 从图快照中取出中断载荷（invoke 返回值不含 __interrupt__，必须走 getState）。 */
function extractInterrupt(snapshot: {
    next?: string[];
    tasks?: { interrupts?: { value?: unknown }[] }[];
}): ConfirmRequest | null {
    if (!snapshot.next || snapshot.next.length === 0) return null;
    for (const task of snapshot.tasks ?? []) {
        for (const it of task.interrupts ?? []) {
            if (it.value) return it.value as ConfirmRequest;
        }
    }
    return null;
}

export class ChatRunner {
    /** 跨轮累积的领域状态，暴露给 /status */
    readonly state: AgentState;
    /** 对话历史（每轮同步自图检查点），供调试与断言 */
    messages: BaseMessage[] = [];
    /** REPL /login 手动连接入口；缺省不暴露（repl 会提示不支持） */
    readonly connect?: () => Promise<void>;
    /** 统一事件流：TUI 状态栏/任务列表、TurnHandlers 适配层、/doctor 诊断的消费来源（spec 2026-10-21 §4.1） */
    readonly events: EventBus = createEventBus();

    private readonly options: ChatRunnerOptions;
    private readonly logger: AgentLogger;
    private readonly graph: ReturnType<typeof buildChatGraph>;
    private readonly tools: StructuredToolInterface[];
    private readonly maxHopsPerTurn: number;
    private readonly confirm: (request: ConfirmRequest) => Promise<ConfirmAnswer>;
    private readonly sleep: (ms: number) => Promise<void>;
    private threadId: string;
    private threadSeq = 0;
    /** 本回合自愈已用次数（turn 入口重置，上限 MAX_SELF_REPAIR）。 */
    private selfRepairCount = 0;
    /** 本回合瞬时错误自动重试已用次数（turn 入口重置，上限 MAX_TRANSIENT_RETRY）。 */
    // 瞬时错误与自愈额度按回合共享：先用完 2 次瞬时重试后确定性错误仍剩 2 次自愈（spec §5 已知限制，终审 M3）
    private transientRetryCount = 0;
    /** 本回合最近活动的图命名空间（runGraph 入口重置；出错位置近似，spec §5 已知限制）。 */
    private lastActiveNs?: string;
    /** 本回合最近发出的活跃 Agent（agent_active 去重基准；回合入口归位 supervisor）。 */
    private lastEmittedAgent: AgentName = 'supervisor';
    /** 权限 allowlist（构造时解析一次）；「记住允许」经 grantPermission 原地追加，闭包即时生效。 */
    private readonly permissionRules: AllowRule[];
    /** 运行产物目录（日志/侦察产物）；解析规则见 ChatRunnerOptions.runDir。 */
    readonly runDir: string;

    constructor(options: ChatRunnerOptions) {
        this.options = options;
        // 运行产物目录：显式 > 环境变量 > .agent-output/<8位随机码>（每会话隔离）
        this.runDir = resolveRunDir({ runDir: options.runDir, outputRoot: options.outputRoot });
        mkdirSync(this.runDir, { recursive: true });
        // 回写给 execute_script 的子进程（spawn 继承环境），scout 等脚本产物落进同一会话目录
        process.env.AGENT_RUN_DIR = this.runDir;
        this.logger = options.logger ?? new AgentLogger(this.runDir);
        this.logger.log(`运行产物目录：${this.runDir}`);
        this.maxHopsPerTurn = options.maxHopsPerTurn ?? DEFAULT_MAX_HOPS;
        this.confirm = options.confirm ?? defaultConfirm;
        this.sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
        this.threadId = this.nextThreadId();
        this.connect = options.connect;
        // 显式传值优先（含显式 [] 关闭内置集）；缺省按沙箱根读双配置文件 + 内置集
        this.permissionRules = options.permissionRules ?? loadPermissionRules(options.outputRoot ?? process.cwd());

        // 先建领域状态：能力/ops 工具经闭包读它，故 state 必须先于工具存在。
        this.state = {
            goal: '',
            env: options.env,
            iteration: 0,
            maxIterations: 3,
            hopCount: 0,
            maxHops: this.maxHopsPerTurn,
            sitemap: [],
            availablePages: buildPageCatalog(),
            availableOps: [],
            generatedPages: [],
            generatedRoutes: [],
            generatedSpecs: [],
            testResults: [],
            currentPlan: null,
            pendingFixes: [],
            finalReport: '',
        };

        const capabilityTools =
            options.capabilityTools ??
            buildCapabilityTools({
                state: this.state,
                page: options.page,
                model: options.model,
                outputRoot: options.outputRoot,
                logger: this.logger,
                ensureBrowser: options.ensureBrowser,
            });
        const opsTools =
            options.opsTools ??
            // 确认门统一由下方 wrapWithConfirmGate 承担，这里禁用内层守卫避免重复 interrupt
            buildOpsTools({
                state: this.state,
                page: options.page,
                autoApprove: true,
                logger: this.logger,
                ensureBrowser: options.ensureBrowser,
            });
        const restartTools = options.restartBrowser
            ? [buildRestartBrowserTool(options.restartBrowser)]
            : [];
        // 诊断工具常驻（hooks 缺省时修复类返回中文说明），只读 2 个入白名单、修复 2 个走确认门
        const diagnoseTools = buildDiagnoseTools(options.diagnoseHooks, {
            logPath: resolve(this.runDir, 'agent-run.log'),
            sessionSummary: () => this.describeSessionSummary(),
        });
        // 系统工具：脚本执行/截图识图/文件读写（spec 2026-10-21 chat-system-tools）。
        // 沙箱根为 outputRoot ?? process.cwd()（实际即仓库根）；只读两项入 READONLY_OPS，
        // 破坏性两项由 wrapWithConfirmGate 逐次确认。
        const systemTools = buildSystemTools({
            page: options.page,
            model: options.model,
            projectRoot: options.outputRoot ?? process.cwd(),
            logger: this.logger,
            ensureBrowser: options.ensureBrowser,
        });
        this.tools = this.wrapWithConfirmGate([
            ...capabilityTools,
            ...opsTools,
            ...restartTools,
            ...diagnoseTools,
            ...systemTools,
        ]);

        // availableOps 依赖最终工具集，工具就绪后补写（state 对象已被工具闭包持有，原地改即可）。
        this.state.availableOps = this.tools.map((t) => ({ name: t.name, description: t.description }));

        this.graph = buildChatGraph({
            model: options.model,
            tools: this.tools,
            sharedState: this.state,
            page: options.page,
            outputRoot: options.outputRoot,
            logger: this.logger,
            checkpointer: options.checkpointer ?? new MemorySaver(),
            // 事件总线透传：exploreAgent 分支任务事件经图装配层注入（Task 4 接线），
            // 其余节点（plan/run/diagnose）活动由 runner 的流事件埋点覆盖
            onEvent: (e: UiEvent) => this.events.emit(e),
        });
    }

    private nextThreadId(): string {
        this.threadSeq += 1;
        return `chat-${this.threadSeq}`;
    }

    /**
     * 给破坏性工具统一套确认门（confirmDestructive，内部走 interrupt）。
     * 只读工具原样返回；autoApprove 或权限 allowlist 命中时 confirmDestructive 直接放行。
     * 确认门集中在 runner 一层，保证调用方预构造的工具（单测注入）也受控。
     */
    private wrapWithConfirmGate(tools: StructuredToolInterface[]): StructuredToolInterface[] {
        const autoApprove = this.options.autoApprove;
        const logger = this.logger;
        return tools.map((t) => {
            if (!isDestructiveTool(t.name)) return t;
            const inner = t;
            return tool(
                async (args: Record<string, unknown>, config) => {
                    const outcome = confirmDestructive(inner.name, args, {
                        autoApprove: autoApprove || isAllowed(inner.name, args, this.permissionRules),
                    });
                    if (outcome.rejection) {
                        logger.warn(outcome.rejection);
                        return outcome.rejection;
                    }
                    // 用户在确认框选了「记住允许」：resume 段工具重入时在此派生规则入内存并落盘
                    if (outcome.remember) this.grantPermission(inner.name, args);
                    return inner.invoke(args, config);
                },
                // schema 强转 zod：当前能力/ops 工具均以 zod 对象声明；若混入 JSON Schema 工具需在此分支处理
                { name: inner.name, description: inner.description, schema: inner.schema as z.ZodObject<z.ZodRawShape> }
            );
        });
    }

    /**
     * 「记住允许」：派生规则（deriveAllowRules，0~2 条）→ 内存 allowlist 原地追加（本会话立即生效）
     * → 逐条持久化到 agent.permissions.local.json（坏文件不覆盖，warn 提示人工检查）。
     * 返回本次新加入内存的规则（已存在/无法派生则为空数组）。
     */
    grantPermission(tool: string, args: Record<string, unknown>): AllowRule[] {
        const derived = deriveAllowRules(tool, args);
        const fresh: AllowRule[] = [];
        for (const rule of derived) {
            if (!isAllowed(tool, args, this.permissionRules)) {
                this.permissionRules.push(rule);
                fresh.push(rule);
            }
            const ok = recordPermissionRule(rule, this.options.outputRoot ?? process.cwd());
            if (ok) {
                this.logger.log(`已记住允许：${serializeAllowRule(rule)}（写入 agent.permissions.local.json）`);
            } else {
                this.logger.warn('权限规则已本会话生效，但写入 agent.permissions.local.json 失败（文件可能损坏），请人工检查');
            }
        }
        return fresh;
    }

    /** 清空对话历史：换 thread_id，图检查点从零开始；保留 page / state。 */
    reset(): void {
        this.messages = [];
        this.threadId = this.nextThreadId();
    }

    /** 列出当前会话暴露给模型的工具，供 REPL /tools。 */
    listTools(): { name: string; description: string }[] {
        return this.tools.map((t) => ({ name: t.name, description: t.description }));
    }

    /**
     * 显式设定会话目标站点（spec 2026-10-20 session-target-url §3.2 入口②：/target 命令，最高优先）。
     * 校验 http(s)://、剥尾斜杠，写 state.targetUrl。
     */
    setTarget(url: string): void {
        const trimmed = url.trim().replace(/\/+$/, '');
        if (!/^https?:\/\/.+/.test(trimmed)) {
            throw new Error(`目标站点必须是 http(s) URL：${url}`);
        }
        this.state.targetUrl = trimmed;
    }

    /** 会话状态摘要：get_session_state 工具的输出来源（与 repl /status 同口径字段）。 */
    private describeSessionSummary(): string {
        const passed = this.state.testResults.filter((t) => t.success).length;
        const lines = [
            '会话状态：',
            `  站点地图：${this.state.sitemap.length} 个页面`,
            `  生成 page：${this.state.generatedPages.length} 个`,
            `  生成 route/spec：${this.state.generatedRoutes.length}/${this.state.generatedSpecs.length} 个`,
            `  测试结果：${this.state.testResults.length} 次（通过 ${passed}）`,
            `  当前计划：${this.state.currentPlan ? `${this.state.currentPlan.steps.length} 步` : '无'}`,
            `  对话历史：${this.messages.length} 条消息`,
        ];
        // 最近事件摘要：结构化根因输入（spec 2026-10-21 §4.1 顺带收益）
        const recent = formatRecentEvents(this.events.snapshot(), 20);
        if (recent) lines.push('  最近事件：', recent);
        return lines.join('\n');
    }

    /** 处理一句用户输入，跑完整个工具循环（含中断/续跑）。handlers 缺省时行为与纯 invoke 等价。 */
    async turn(input: string, opts?: TurnOptions & TurnHandlers): Promise<void> {
        // 错误分流计数按回合重置（spec Review Focus：不重置则后续回合直接丧失自愈额度）
        this.selfRepairCount = 0;
        this.transientRetryCount = 0;
        // 事件流回合入口：agent_active 去重基准归位
        this.lastEmittedAgent = 'supervisor';
        this.events.emit({ kind: 'turn_started', input });
        // TurnHandlers 适配层：旧回调消费者（readline REPL/TUI 气泡）订阅事件流翻译，
        // 仅当本回合确有旧回调时挂载；翻译异常逐回调隔离，不外溢进业务路径
        const handlers = opts ?? {};
        const unsubscribe =
            handlers.onToken || handlers.onToolCall || handlers.onTurnError
                ? this.events.subscribe((e) => {
                      try {
                          if (e.kind === 'token') handlers.onToken?.(e.text);
                          else if (e.kind === 'tool_call') handlers.onToolCall?.({ name: e.name, argsSummary: e.argsSummary });
                          else if (e.kind === 'error') handlers.onTurnError?.({ message: e.message, where: e.where });
                      } catch {
                          // 旧回调异常不替代业务结果（与既有 onTurnError try/catch 同语义）
                      }
                  })
                : undefined;
        let failed = false;
        try {
            // 入口①：对话输入里的 URL 解析为会话目标（spec §3.2），lazy connect 前生效。
            // 存在合法 URL 即写入（对话指哪打哪）；无 URL 或非法 URL 视为未提供，保持现状（§3.6）。
            {
                const matched = /https?:\/\/[^\s()（）<>"'【】、，。；]+/.exec(input);
                if (matched) {
                    const candidate = matched[0].replace(/[.,;，。；、)'"）」】]+$/, '');
                    try {
                        new URL(candidate);
                        this.state.targetUrl = candidate;
                    } catch {
                        // 非法 URL：不覆盖已有目标；但仍要留痕——首轮给错地址时静默丢弃会让排查无门
                        this.logger.warn(`对话中的 URL 非法，已忽略（未写入目标站点）：${candidate}`);
                    }
                }
            }
            // rerun_last_turn 工具的回显依据：最近一条用户输入（diagnoseHooks 由会话层持有）
            // 只记录真实用户输入：自动调起/手动 /doctor 的诊断回合输入也是一条 turn，
            // 若覆盖 lastUserInput，rerun_last_turn 重跑的会是诊断指令而非失败的原始输入（终审 I-3）
            if (this.options.diagnoseHooks && !input.startsWith('（系统指令：')) {
                this.options.diagnoseHooks.lastUserInput = input;
            }
            const config = this.buildConfig(opts?.signal);
            // 播种：把领域状态快照铺进图通道，子图（exploreAgent 扇出等）首轮即可读到上回合结果
            await this.runGraph(
                { messages: [new HumanMessage(input)], ...pickDomain(this.state as unknown as Record<string, unknown>) },
                config,
                { signal: opts?.signal, confirm: opts?.confirm ?? this.confirm, handlers }
            );
            this.syncMessages(await this.graph.getState(config));
            const lastAi = [...this.messages].reverse().find((m) => m.getType() === 'ai');
            // content 可能是 block 数组（deepseek 的 thinking+text）：经 extractText 只取纯文本，
            // 直接 String() 会打出 [object Object],[object Object]（2026-10-22 实跑翻车）。
            const lastAiText = lastAi ? extractText(lastAi.content).trim() : '';
            if (lastAiText) {
                this.logger.log(`助手：${lastAiText}`);
            }
        } catch (err) {
            failed = true;
            throw err;
        } finally {
            unsubscribe?.();
            // 打断（signal abort）走正常收束不置失败位
            this.events.emit({ kind: 'turn_finished', failed });
        }
    }

    /**
     * 回合内工具参数累积器：真实流式（@langchain/anthropic）首 chunk 只有 id+name、args 为空，
     * 后续 input_json_delta 片段无 id 进 invalid_tool_calls——单看每个 chunk 参数恒 '{}'。
     * 按 tool_call_chunks 的 index 累积，回合末与已展示摘要比对，缺了才补发（评审 finding I1）。
     */
    private toolArgsAcc = new Map<number, { name: string; args: string; shown: string }>();

    private async runGraph(
        payload: unknown,
        config: ReturnType<ChatRunner['buildConfig']>,
        opts: { signal?: AbortSignal; confirm: (request: ConfirmRequest) => Promise<ConfirmAnswer>; handlers: TurnHandlers }
    ): Promise<void> {
        this.toolArgsAcc.clear();
        // 出错位置跟踪在回合入口重置；循环内按段类型区分（终审 M1 修订）：
        // confirm 放行（Command resume）开启新段需清旧值；自愈恢复（next=null）重跑的正是出错节点，沿用归因
        this.lastActiveNs = undefined;
        let next = payload;
        // 自愈待观察错误：自愈 resume 段若零流事件即收束，说明 updateState 未重驱失败节点
        // （子图失败实证，lessons #6）——不得静默，透出此原始错误
        let pendingSelfHealErr: unknown = undefined;
        for (;;) {
            try {
                // 出错位置跟踪：confirm 放行（Command resume）开启新段时清旧值。
                // 注：探针实证 langgraph resume 段会重放中断前检查点的 AI 消息事件、归因自然修正，
                // 本重置为重放缺失时的防御（终审 M1；与封尾条目同类的不可端到端复现防御）。
                if (next instanceof Command) this.lastActiveNs = undefined;
                // 流式消费与 invoke 等价（同检查点/中断语义），同时把 supervisor 正文与工具活动实时外抛。
                // 注意本版 langgraph 的 stream 只有 (input, options) 两参，
                // streamMode 必须与 configurable/recursionLimit 合进同一个 options 对象，单独第三参会静默忽略。
                const stream = await this.graph.stream(next as never, {
                    ...(config as Record<string, unknown>),
                    streamMode: 'messages',
                    // 必须开 subgraphs：否则子 Agent 内部的 LLM 调用与 supervisor 的调用
                    // 都报节点名 'agent'，无法区分（探针实证）；开后事件带检查点命名空间，
                    // supervisor 自身调用首段为 'supervisor:…'，子 Agent 为各自图名前缀。
                    subgraphs: true,
                } as never);
                let sawStreamEvent = false;
                for await (const event of stream as AsyncIterable<unknown>) {
                    sawStreamEvent = true;
                    this.handleStreamEvent(event);
                }
                if (sawStreamEvent) pendingSelfHealErr = undefined;
            } catch (err) {
                if (err instanceof GraphRecursionError) {
                    const warning = `（系统提示：已达单轮工具调用上限 ${this.maxHopsPerTurn}，本轮中止，请告知用户并等待下一步指示。）`;
                    this.logger.warn(warning);
                    // 提示必须写进检查点而非仅追加到 this.messages：
                    // 后者会被下一轮 syncMessages 覆盖丢失，模型永远看不到（spec §6.3）。
                    // 偶数 recursionLimit 下触限尾部已是 ToolMessage，无悬空 tool_calls，直接追加即可。
                    await this.graph.updateState(config as never, { messages: [new HumanMessage(warning)] } as never);
                    await this.syncDomain(config);
                    this.flushToolArgsSupplement(opts.handlers);
                    return;
                }
                // 以我们自己持有的 signal 判定打断，不匹配错误名（框架可能抛 Error("Abort") 或 DOMException）
                if (opts.signal?.aborted) {
                    this.logger.warn('（本轮已被用户打断）');
                    await this.sealDanglingToolCalls();
                    await this.syncDomain(config);
                    this.flushToolArgsSupplement(opts.handlers);
                    return; // 打断是正常收束，不抛
                }
                // 错误分流（spec 2026-10-20 §2.2）：瞬时错误退避自动重试（不打扰模型）；
                // 确定性错误注入反馈让主管自行决策（自愈）；两类各自超限才透出上抛。
                this.logger.error(
                    `回合内调用失败（${(this.lastActiveNs as string | undefined) ?? '未知位置'}）：${err instanceof Error ? (err.stack ?? err.message) : String(err)}`
                );
                if (isTransientError(err) && this.transientRetryCount < MAX_TRANSIENT_RETRY) {
                    this.transientRetryCount += 1;
                    await this.sleep(backoffMs(this.transientRetryCount - 1));
                    await this.sealDanglingToolCalls('（调用因瞬时故障中断，已自动重试）');
                    next = null; // 从检查点恢复，重跑失败节点
                    continue;
                }
                if (this.selfRepairCount < MAX_SELF_REPAIR) {
                    this.selfRepairCount += 1;
                    try {
                        await this.sealDanglingToolCalls('（工具调用未完成即失败，已补偿封尾）');
                        const lastNs = this.lastActiveNs as string | undefined;
                        const where = lastNs ? `（${lastNs.split(':')[0]}）` : '';
                        const errMsg = err instanceof Error ? err.message : String(err);
                        const feedback = `（系统提示：内部调用失败${where}：${errMsg}。请分析失败原因，决定重试、改用其他方法，或向用户说明情况。）`;
                        // 反馈必须写进检查点而非仅追加内存：与 recursionLimit 警告同一原因，
                        // 后者会被下一轮 syncMessages 覆盖丢失，模型永远看不到。
                        await this.graph.updateState(config as never, { messages: [new HumanMessage(feedback)] } as never);
                        await this.syncDomain(config);
                        this.flushToolArgsSupplement(opts.handlers);
                        pendingSelfHealErr = err;
                        next = null;
                        continue;
                    } catch {
                        // 封尾/注入自身失败：放弃自愈，落入透出
                    }
                }
                try {
                    const lastNs = this.lastActiveNs as string | undefined;
                    const errMsg = err instanceof Error ? err.message : String(err);
                    // 只发事件：onTurnError 由 turn() 的适配层翻译（直调会双打）
                    this.events.emit({
                        kind: 'error',
                        message: errMsg,
                        where: lastNs ? lastNs.split(':')[0] : undefined,
                    });
                } catch {
                    // 透出回调不得替代原始错误
                }
                throw err;
            }
            const snapshot = (await this.graph.getState(config as never)) as unknown as {
                next?: string[];
                tasks?: { interrupts?: { value?: unknown }[] }[];
            };
            const request = extractInterrupt(snapshot);
            if (request) pendingSelfHealErr = undefined; // 落到新中断说明图仍活着，非静默收束
            if (!request) {
                if (pendingSelfHealErr !== undefined) {
                    // 自愈 resume 段零流事件即收束：updateState 未重驱失败节点（lessons #6），
                    // 自愈实际未生效——上报原始错误，绝不静默结束
                    const orig = pendingSelfHealErr;
                    pendingSelfHealErr = undefined;
                    try {
                        const lastNs = this.lastActiveNs as string | undefined;
                        const origMsg = orig instanceof Error ? orig.message : String(orig);
                        // 只发事件：onTurnError 由 turn() 的适配层翻译（直调会双打）
                        this.events.emit({
                            kind: 'error',
                            message: origMsg,
                            where: lastNs ? lastNs.split(':')[0] : undefined,
                        });
                    } catch {
                        // 透出回调不得替代原始错误
                    }
                    throw orig;
                }
                await this.syncDomain(config);
                this.flushToolArgsSupplement(opts.handlers);
                return;
            }
            const answer = await opts.confirm(request);
            // resume 值必须真值对象，否则抛 EmptyInputError；remember 透传给确认门做「记住允许」
            next = new Command({
                resume: { accept: answer === true || answer === 'always', remember: answer === 'always' },
            });
        }
    }

    /**
     * abort 可能停在「agent 节点产出带 tool_calls 的 AIMessage、tools 节点尚未应答」的边界，
     * 使检查点尾部悬空 tool_calls——下一轮真实模型 API 会因 tool_use 缺 tool_result 直接 400
     * （与 recursionLimitFor 注释所述同一类问题）。此处补写补偿 ToolMessage 封尾。
     */
    private async sealDanglingToolCalls(sealText = '（用户已打断本轮）'): Promise<void> {
        const config = this.buildConfig();
        const snapshot = (await this.graph.getState(config as never)) as unknown as {
            values?: { messages?: BaseMessage[] };
        };
        const messages = snapshot.values?.messages ?? [];
        const answered = new Set(
            messages.filter((m) => m.getType() === 'tool').map((m) => (m as ToolMessage).tool_call_id)
        );
        const sealed: ToolMessage[] = [];
        for (const m of messages) {
            if (m.getType() !== 'ai') continue;
            for (const call of (m as AIMessage).tool_calls ?? []) {
                if (call.id && !answered.has(call.id)) {
                    sealed.push(new ToolMessage({ tool_call_id: call.id, content: sealText }));
                }
            }
        }
        if (sealed.length > 0) {
            await this.graph.updateState(config as never, { messages: sealed } as never);
        }
    }

    private syncMessages(snapshot: { values?: { messages?: BaseMessage[] } }): void {
        this.messages = (snapshot.values?.messages as BaseMessage[]) ?? [];
    }

    /** 回合收束时补发参数曾被截断展示的工具活动行（真实流式首 chunk 参数为空，片段在此刻已累积完整）。 */
    private flushToolArgsSupplement(handlers: TurnHandlers): void {
        for (const entry of this.toolArgsAcc.values()) {
            if (!entry.args || !entry.name) continue;
            let summary: string;
            try {
                summary = safeJsonSummary(JSON.parse(entry.args) as unknown);
            } catch {
                summary = entry.args.length > 120 ? `${entry.args.slice(0, 120)}…` : entry.args;
            }
            if (summary !== entry.shown) handlers.onToolCall?.({ name: entry.name, argsSummary: summary });
        }
    }

    /** 消费 streamMode 'messages' + subgraphs 的单条事件（[检查点命名空间, [消息, 元数据]] 嵌套二元组）：
     *  supervisor 正文 → token 事件；任意 Agent 的工具调用 → tool_call 事件；命名空间变化 → agent_active；其余丢弃。
     *  只发事件不直调 TurnHandlers——旧回调由 turn() 的适配层翻译（spec 2026-10-21 §4.6）。 */
    private handleStreamEvent(event: unknown): void {
        const [ns, pair] = event as [unknown, unknown];
        // 消息是第二元素 [message, metadata] 的首项（探针实证，勿按扁平三元组解构）
        const message = Array.isArray(pair) ? (pair[0] as BaseMessage) : undefined;
        const ns0 = Array.isArray(ns) && typeof ns[0] === 'string' ? ns[0] : '';
        // 出错位置近似跟踪：任何事件都更新（含非 ai），保持语义「最近活动」（spec §2.2）
        if (ns0) this.lastActiveNs = ns0;
        // 活跃 Agent 跟踪（spec 2026-10-21 §4.1）：命名空间映射与最近发出值不同即 emit agent_active。
        // 子 Agent 交还 supervisor 走框架 Command(goto)、无 transfer 工具调用可解析，命名空间是唯一回落信号。
        const streamAgent = ns0 ? nsToAgentName(ns0) : undefined;
        if (streamAgent && streamAgent !== this.lastEmittedAgent) {
            this.lastEmittedAgent = streamAgent;
            this.events.emit({ kind: 'agent_active', agent: streamAgent });
        }
        if (!message || typeof message.getType !== 'function' || message.getType() !== 'ai') return;
        const ai = message as AIMessage;
        if (ai.tool_calls && ai.tool_calls.length > 0) {
            for (const call of ai.tool_calls) {
                // 框架自动生成的 transfer_back_* 移交回执不是用户可见活动，跳过
                if (call.name.startsWith('transfer_back_to_')) continue;
                const summary = safeJsonSummary(call.args);
                // 只发事件、不直调 handlers：TurnHandlers 由 turn() 的事件适配层统一翻译（spec 2026-10-21 §4.6）
                // 参数补发通道只走旧 onToolCall、不发事件，见回合末 flushToolArgsSupplement
                this.events.emit({ kind: 'tool_call', agent: streamAgent ?? 'supervisor', name: call.name, argsSummary: summary });
                // 记录每个 tool_call 的展示摘要，供回合末补发完整参数时比对
                const idx = ai.tool_calls.indexOf(call);
                this.toolArgsAcc.set(idx, { name: call.name, args: '', shown: summary });
            }
        }
        // 真实流式参数片段累积：tool_call_chunks（有 index）与 invalid_tool_calls（无 id 的畸形片段）
        const chunk = ai as { tool_call_chunks?: { name?: string; args?: string; index?: number }[]; invalid_tool_calls?: { name?: string; args?: string }[] };
        for (const tc of chunk.tool_call_chunks ?? []) {
            const idx = tc.index ?? 0;
            const entry = this.toolArgsAcc.get(idx) ?? { name: tc.name ?? '', args: '', shown: '' };
            if (tc.name) entry.name = tc.name;
            if (tc.args) entry.args += tc.args;
            this.toolArgsAcc.set(idx, entry);
        }
        for (const bad of chunk.invalid_tool_calls ?? []) {
            if (!bad.args) continue;
            // 畸形片段无 index：追加到最近打开的条目（真实流按块顺序到达）
            const lastKey = [...this.toolArgsAcc.keys()].pop();
            if (lastKey === undefined) continue;
            const entry = this.toolArgsAcc.get(lastKey) as { name: string; args: string; shown: string };
            entry.args += bad.args;
        }
        if (ai.tool_calls && ai.tool_calls.length > 0) return;
        // 子 Agent（explore/plan/run）内部 token 不透传，避免污染用户可见回答
        if (!ns0.startsWith('supervisor:')) return;
        const text = extractText(ai.content);
        if (text) this.events.emit({ kind: 'token', text });
    }

    /** 回合收束后把图通道里的领域状态同步回 runner 持有的 AgentState（同 turn 后续阶段与 /status 可见）。
     *  只回写「通道有新值而闭包没有对应写入」的键（errors=wrapError 通道写、pendingFixes=finalize 通道写）；
     *  其余键的写入要么经 applyPatchToShared 双轨（通道==闭包），要么经工具闭包直写（闭包为新值真源、通道仍是播种旧值），
     *  全量 Object.assign 会用通道旧值把工具路径的本回合写入抹掉（终审 C1）。 */
    private async syncDomain(config: ReturnType<ChatRunner['buildConfig']>): Promise<void> {
        const snapshot = (await this.graph.getState(config as never)) as unknown as {
            values?: Record<string, unknown>;
        };
        for (const key of ['errors', 'pendingFixes'] as const) {
            const value = snapshot.values?.[key];
            if (value !== undefined) (this.state as unknown as Record<string, unknown>)[key] = value;
        }
    }

    private buildConfig(signal?: AbortSignal) {
        return {
            configurable: { thread_id: this.threadId },
            recursionLimit: recursionLimitFor(this.maxHopsPerTurn),
            ...(signal ? { signal } : {}),
        };
    }
}
