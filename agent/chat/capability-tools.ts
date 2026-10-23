/**
 * 能力工具：把既有 agent 节点函数薄封装为对话式 Agent 可调用的工具。
 * 新形态为 LangChain StructuredTool（见 buildCapabilityTools）：节点返回的 patch
 * 经闭包直接合并进 ChatRunner 持有的领域 state，工具结果为一行中文摘要回喂 LLM。
 */
import type { RunnableConfig } from '@langchain/core/runnables';
import type { AgentState } from '../state';
import { tool } from '@langchain/core/tools';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { z } from 'zod';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { Page } from '@playwright/test';
import type { PageHolder } from './browser-session';
import type { AgentLogger } from '../utils/logger';
import { createChatModel } from '../llm/chat-model';
import { loginIfFormPresent } from '../utils/login';
import { sitemapExplorerNode } from '../nodes/sitemap-explorer.node';
import { pageMinerNode } from '../nodes/page-miner.node';
import { testPlannerNode } from '../nodes/test-planner.node';
import { routeCoderNode } from '../nodes/route-coder.node';
import { testRunnerNode } from '../nodes/test-runner.node';
import { debuggerNode } from '../nodes/debugger.node';
import { scoutRunnerNode } from '../nodes/scout-runner.node';

/** 能力工具名（6 个能力节点 + scout）。 */
export type CapabilityName =
    | 'explore_sitemap'
    | 'mine_page'
    | 'plan_tests'
    | 'generate_code'
    | 'run_tests'
    | 'repair_failures'
    | 'scout';

/** 节点函数签名（与 nodes/*.node.ts 导出一致）。 */
export type NodeFn = (state: AgentState, config?: RunnableConfig) => Promise<Partial<AgentState>>;

const DEFAULT_NODES: Record<CapabilityName, NodeFn> = {
    explore_sitemap: sitemapExplorerNode,
    mine_page: pageMinerNode,
    plan_tests: testPlannerNode,
    generate_code: routeCoderNode,
    run_tests: testRunnerNode,
    repair_failures: debuggerNode,
    scout: scoutRunnerNode,
};

/** 节点名 → 一行中文摘要，供回喂 LLM。 */
function summarize(name: CapabilityName, patch: Partial<AgentState>): string {
    switch (name) {
        case 'explore_sitemap':
            return `发现 ${patch.sitemap?.length ?? 0} 个页面`;
        case 'mine_page':
            return patch.generatedPages?.length
                ? `生成 page 文件 ${patch.generatedPages[patch.generatedPages.length - 1].filePath}`
                : '未生成新页面';
        case 'plan_tests':
            return `测试计划共 ${patch.currentPlan?.steps.length ?? 0} 步`;
        case 'generate_code':
            return `生成 route/spec 各 ${patch.generatedRoutes?.length ?? 0}/${patch.generatedSpecs?.length ?? 0} 个文件`;
        case 'run_tests': {
            const last = patch.testResults?.[patch.testResults.length - 1];
            if (!last) return '未产生测试结果';
            return last.success ? `测试通过（${last.durationMs}ms）` : `测试失败：${last.failures.map((f) => f.title).join('；')}`;
        }
        case 'repair_failures':
            return `产生 ${patch.pendingFixes?.length ?? 0} 项修复建议`;
        case 'scout':
            return '已完成批量侦察';
    }
}

/**
 * 破坏性判定（fail-closed）：能力工具只生成产物/跑测，不改动被测产品，永不需确认；
 * ops 工具除非在只读白名单内，一律视为破坏性，需人工确认。
 * 用白名单而非前缀猜测，保证新增/改名的写操作 ops 默认仍需确认，不会漏网。
 */
const CAPABILITY_NAMES = new Set<string>([
    'explore_sitemap',
    'mine_page',
    'plan_tests',
    'generate_code',
    'run_tests',
    'repair_failures',
    'scout',
]);

/** 已知只读 ops（仅查询/发现，无副作用）；其余 ops 默认需确认。诊断只读工具同列。 */
export const READONLY_OPS = new Set<string>([
    'appCardExists',
    'discoverAppInterfaces',
    'read_agent_log',
    'get_session_state',
    // 系统工具只读项：文件读取与截图识图（spec 2026-10-21 chat-system-tools）
    'read_file',
    'analyze_screenshot',
]);

/** 本地脚手架工具：作用于测试运行环境（浏览器会话等），不改被测产品配置，无需确认。 */
export const SCAFFOLD_TOOLS = new Set<string>(['restart_browser']);

export function isDestructiveTool(name: string): boolean {
    if (CAPABILITY_NAMES.has(name) || SCAFFOLD_TOOLS.has(name)) return false;
    return !READONLY_OPS.has(name);
}

/** 能力工具的运行时上下文：闭包捕获 page/model/logger 与领域 state。 */
export interface CapabilityToolContext {
    state: AgentState;
    /** 当前页面持有者；工具体执行时读 .current，故重建页面无需重装工具 */
    page: PageHolder;
    model: BaseChatModel;
    /**
     * 按能力节点显式覆盖模型；未列出的节点按 CAPABILITY_MAX_TOKENS 自建足额模型，
     * 仍未登记预算的（多数节点）沿用 model。
     */
    models?: Partial<Record<CapabilityName, BaseChatModel>>;
    outputRoot?: string;
    logger?: AgentLogger;
    /**
     * 懒连接回调：页面缺失/已关闭时先拉起浏览器并完成登录再执行节点。
     * 缺省表示无懒连接（页面不可用时抛「浏览器未连接」）。
     */
    ensureBrowser?: () => Promise<Page>;
}

/** 依赖真实页面的能力节点：缺失页面时必须先经 ensureBrowser 懒连接。 */
const NEEDS_PAGE = new Set<CapabilityName>(['explore_sitemap', 'scout', 'mine_page']);

/** 页面是否不可用：未连接（null/undefined）或已关闭。stub page 可能是无 isClosed 的裸对象，需防御。 */
function pageUnavailable(page: unknown): boolean {
    if (!page) return true;
    const isClosed = (page as { isClosed?: () => boolean }).isClosed;
    return typeof isClosed === 'function' && isClosed();
}

/** 懒连接守卫：页面不可用时 await ensureBrowser；缺省/失败均抛错交由 ToolNode 回喂模型。 */
async function ensurePageReady(ctx: CapabilityToolContext): Promise<void> {
    if (!pageUnavailable(ctx.page.current)) return;
    if (!ctx.ensureBrowser) throw new Error('浏览器未连接：本会话未注入懒连接回调');
    await ctx.ensureBrowser();
}

/**
 * 需要超出会话模型输出预算的能力节点及其 maxTokens。
 * page-miner / route-coder 产出整份 page entity / route/spec 源码，预算不足会静默截断产物；
 * 值须与各节点内 `resolveNodeModel(config, <maxTokens>)` 的第二参保持一致。
 * 迁移前这两处是按调用点传 `maxTokens: 8192`，迁到构造期后若沿用会话模型（默认 4096）即被吃平。
 */
export const CAPABILITY_MAX_TOKENS: Partial<Record<CapabilityName, number>> = {
    mine_page: 8192,
    generate_code: 8192,
};

/** 解析某能力节点该用的模型：显式覆盖 > 登记预算的自建 > 会话注入模型。 */
export function resolveCapabilityModel(
    name: CapabilityName,
    ctx: Pick<CapabilityToolContext, 'model' | 'models'>
): BaseChatModel {
    const override = ctx.models?.[name];
    if (override) return override;
    const budget = CAPABILITY_MAX_TOKENS[name];
    return budget ? createChatModel(undefined, budget) : ctx.model;
}

/**
 * 构造能力工具（LangChain StructuredTool）。
 * 副作用（节点返回的 patch）经闭包直接合并进 ChatRunner 持有的领域 state；
 * 工具结果是一行中文摘要，回喂模型。overrides 便于单测注入 stub 节点。
 */
export function buildCapabilityTools(
    ctx: CapabilityToolContext,
    overrides: Partial<Record<CapabilityName, NodeFn>> = {}
): StructuredToolInterface[] {
    const nodes: Record<CapabilityName, NodeFn> = { ...DEFAULT_NODES, ...overrides };
    // 按节点解析模型：延迟到工具真正执行时构造，避免装配期就建出真实模型。
    const configFor = (name: CapabilityName): RunnableConfig => ({
        configurable: {
            page: ctx.page.current,
            llm: resolveCapabilityModel(name, ctx),
            outputRoot: ctx.outputRoot,
            logger: ctx.logger,
            // chat 链路登录为表单探测式：外站无登录表单直接跳过（spec §2.1），
            // 旧图路径不经 capability-tools，节点缺省仍是 performLogin，零漂移。
            login: loginIfFormPresent,
        },
    });

    const make = (name: CapabilityName, description: string, schema: z.ZodObject<z.ZodRawShape> = EMPTY_ZOD_SCHEMA) =>
        tool(
            async (args: Record<string, unknown>, toolConfig?: RunnableConfig) => {
                // 入口③（spec §3.2）：args.url 写回会话目标必须发生在懒连接之前——
                // 否则冷启动（目标未设 + 浏览器未连）时 ensureBrowser 先抛「目标站点未设置」（终审 C-1）。
                if (name === 'explore_sitemap' && typeof args.url === 'string') {
                    ctx.state.targetUrl = args.url;
                }
                if (NEEDS_PAGE.has(name)) await ensurePageReady(ctx);
                const config = configFor(name);
                // 目标页入参透传给节点（扇出分支据此钉住自己的页面，spec §4.3 约束①）
                if (name === 'explore_sitemap' && typeof args.url === 'string') {
                    (config.configurable as Record<string, unknown>).target = { url: args.url };
                }
                if (name === 'mine_page' && typeof args.url === 'string') {
                    (config.configurable as Record<string, unknown>).target = {
                        url: args.url,
                        ...(typeof args.title === 'string' ? { title: args.title } : {}),
                    };
                }
                if (name === 'scout' && typeof args.url === 'string') {
                    (config.configurable as Record<string, unknown>).target = { url: args.url };
                }
                // 扇出标志由 exploreAgent 的节点调度透传进来（经 invoke 的 config）：
                // 缺了它并发分支会走浏览器回退，多个分支抢同一个共享 page（spec §4.3 约束②）。
                if ((toolConfig?.configurable as Record<string, unknown> | undefined)?.fanOut === true) {
                    (config.configurable as Record<string, unknown>).fanOut = true;
                }
                const patch = await nodes[name](ctx.state, config);
                Object.assign(ctx.state, patch);
                const summary = summarize(name, patch);
                ctx.logger?.log(`能力工具 ${name}：${summary}`);
                return summary;
            },
            { name, description, schema }
        );

    return [
        make(
            'explore_sitemap',
            '探索站点主导航，生成站点地图（sitemap）',
            z.object({
                url: z.string().optional().describe('指定探索的目标站点 URL（可选，缺省用会话目标）'),
            })
        ),
        make(
            'mine_page',
            '为站点地图中尚未生成 page entity 的页面生成 page entity 文件',
            z.object({
                url: z.string().optional().describe('指定目标页面 URL（可选，默认按目标相关度选取）'),
                title: z.string().optional().describe('指定目标页面标题（可选）'),
            })
        ),
        make('plan_tests', '根据目标生成测试计划（TestPlan）'),
        make('generate_code', '根据当前测试计划生成 route 与 spec 文件'),
        make(
            'run_tests',
            '执行已生成的 spec，返回通过/失败结果',
            z.object({ specPath: z.string().optional().describe('指定要执行的 spec 相对路径（可选）') })
        ),
        make('repair_failures', '分析测试失败，产出修复建议（pendingFixes）'),
        make(
            'scout',
            '对目标相关页面批量侦察，产出结构化 DOM JSON 供 mine_page 使用',
            z.object({
                url: z.string().optional().describe('只侦察指定页面 URL（可选，缺省按相关度批量侦察）'),
            })
        ),
    ];
}

const EMPTY_ZOD_SCHEMA = z.object({});
