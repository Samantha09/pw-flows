/**
 * exploreAgent：确定性探索流水线（spec §3.2——无模型在内部挑工具）。
 * 拓扑：explore_sitemap（串行入口，用共享 page 抽 sitemap）
 *   → 按未挖页面 Send 扇出（每页一个分支，真并发）
 *   → 分支内顺序 scout → mine（复合节点，目标页由 Send 载荷钉住）
 *   → finalize 串行收尾（统一产出一条 pendingFix，spec §4.4）。
 * 分支级 try/catch 把失败收进 errors 通道（spec §6.2），不拖垮整批。
 */
import { StateGraph, START, END, Send } from '@langchain/langgraph';
import type { CompiledStateGraph } from '@langchain/langgraph';
import type { RunnableConfig } from '@langchain/core/runnables';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type {
    AgentState,
    GeneratedFile,
    PageCatalogEntry,
} from '../../state';
import type { AgentLogger } from '../../utils/logger';
import { relevanceScore } from '../../utils/relevance';
import { resolveCapabilityModel } from '../capability-tools';
import type { NodeFn } from '../capability-tools';
import type { PageHolder } from '../browser-session';
import { mergePagesByUrl, concatReducer, concatUniqueBy, ChatStateAnnotation } from '../state';
import type { ChatState } from '../state';
import type { UiEvent } from '../events';
import { sitemapExplorerNode } from '../../nodes/sitemap-explorer.node';
import { scoutRunnerNode } from '../../nodes/scout-runner.node';
import { pageMinerNode } from '../../nodes/page-miner.node';

export type ExploreNodeName = 'explore_sitemap' | 'scout' | 'mine_page';

const EXPLORE_NODES: Record<ExploreNodeName, NodeFn> = {
    explore_sitemap: sitemapExplorerNode,
    scout: scoutRunnerNode,
    mine_page: pageMinerNode,
};

/** Send 载荷：扇出分支的目标页（叠加在节点输入上，与通道无关）。 */
interface BranchPayload {
    url?: string;
    title?: string;
}

export interface ExploreAgentDeps {
    stateSchema: typeof ChatStateAnnotation;
    /** ChatRunner 持有的领域状态：节点 patch 经 reducer 语义回写，同 turn 后续阶段经闭包可见。 */
    sharedState: AgentState;
    page: PageHolder;
    /** 仅用于 resolveCapabilityModel；exploreAgent 内部无模型决策。 */
    model: BaseChatModel;
    outputRoot?: string;
    logger?: AgentLogger;
    /** 单测注入 stub 节点（NodeFn）或 stub 工具（StructuredTool）。 */
    nodeOverrides?: Partial<Record<ExploreNodeName, NodeFn | StructuredToolInterface>>;
    /** 事件透出（可选）：分支挖掘进度 task_* 事件经此发给 runner 的 EventBus（spec 2026-10-21 §4.1）。 */
    onEvent?: (e: UiEvent) => void;
}

/** 把节点 patch 按通道 reducer 语义回写 sharedState（并发安全：合并而非覆盖）。 */
function applyPatchToShared(shared: AgentState, patch: Partial<AgentState>): void {
    const prevScoutData = shared.scoutData;
    const prevSitemap = shared.sitemap;
    const prevGeneratedPages = shared.generatedPages;
    const prevAvailablePages = shared.availablePages;
    const prevGeneratedRoutes = shared.generatedRoutes;
    const prevGeneratedSpecs = shared.generatedSpecs;
    const prevTestResults = shared.testResults;
    const prevErrors = shared.errors;
    Object.assign(shared, patch);
    if (patch.sitemap) shared.sitemap = mergePagesByUrl(prevSitemap ?? [], patch.sitemap);
    if (patch.scoutData) shared.scoutData = { ...prevScoutData, ...patch.scoutData };
    if (patch.generatedPages) {
        shared.generatedPages = concatUniqueBy((f: GeneratedFile) => f.filePath)(
            prevGeneratedPages ?? [],
            patch.generatedPages
        );
    }
    if (patch.availablePages) {
        shared.availablePages = concatUniqueBy((e: PageCatalogEntry) => e.filePath)(
            prevAvailablePages ?? [],
            patch.availablePages
        );
    }
    if (patch.generatedRoutes) {
        shared.generatedRoutes = concatUniqueBy((f: GeneratedFile) => f.filePath)(
            prevGeneratedRoutes ?? [],
            patch.generatedRoutes
        );
    }
    if (patch.generatedSpecs) {
        shared.generatedSpecs = concatUniqueBy((f: GeneratedFile) => f.filePath)(
            prevGeneratedSpecs ?? [],
            patch.generatedSpecs
        );
    }
    if (patch.testResults) shared.testResults = concatReducer(prevTestResults ?? [], patch.testResults);
    if (patch.errors) shared.errors = concatReducer(prevErrors ?? [], patch.errors);
}

export function buildExploreAgent(deps: ExploreAgentDeps) {
    /** 本轮实际挖出新 page 的 filePath 清单：入口节点每回合重置，finalize 据它判定「本轮增量」。
     *  图实例跨回合复用，闭包变量必须在回合入口清零，否则第二回合会把历史累积量当新增（终审 I2）。 */
    let minedThisRun = new Set<string>();

    /** 分支进度计数：总数在扇出条件边处赋值（幂等），完成数每分支收尾自增（并发安全：JS 单线程）。 */
    let branchTotal = 0;
    let branchDone = 0;

    /** 事件发送：观测通道绝不 throw、绝不拖垮分支（spec §6 错误处理）。 */
    const safeEmit = (e: UiEvent): void => {
        if (!deps.onEvent) return;
        try {
            deps.onEvent(e);
        } catch (err) {
            deps.logger?.warn(`exploreAgent 事件发送失败（已隔离）：${err instanceof Error ? err.message : String(err)}`);
        }
    };

    /** 分支收尾统一发进度与完成事件：finished 带同一最终 label（✓/✗ 终态可见，终审 I2）。 */
    const emitBranchDone = (url: string, ok: boolean): void => {
        branchDone += 1;
        const label = `挖掘 ${url} ${ok ? '✓' : '✗'}（${branchDone}/${branchTotal}）`;
        safeEmit({ kind: 'task_progress', taskId: url, label });
        safeEmit({ kind: 'task_finished', taskId: url, ok, label });
    };

    /** 执行一个探索节点：构造节点 config（page/llm/target/fanOut），patch 回写 sharedState。 */
    const runNode = async (
        name: ExploreNodeName,
        payload: BranchPayload
    ): Promise<Partial<AgentState>> => {
        const override = deps.nodeOverrides?.[name];
        const target = payload.url
            ? { url: payload.url, ...(payload.title ? { title: payload.title } : {}) }
            : undefined;
        if (override && 'invoke' in override) {
            // stub/生产工具形态（StructuredTool）：确定性流水线不回喂工具结果，调用即可。
            // config 必须把扇出标志透传过去——生产接线里能力工具经 make() 把 fanOut 交给节点，
            // 缺了它并发分支的禁浏览器回退闸门形同虚设（终审 C3）。
            const toolConfig: RunnableConfig | undefined =
                name !== 'explore_sitemap' && target
                    ? { configurable: { target, fanOut: true } }
                    : target
                      ? { configurable: { target } }
                      : undefined;
            await override.invoke(
                target ? { url: target.url, ...(target.title ? { title: target.title } : {}) } : {},
                toolConfig
            );
            return {};
        }
        const fn = (override as NodeFn | undefined) ?? EXPLORE_NODES[name];
        const config: RunnableConfig = {
            configurable: {
                page: deps.page.current,
                llm: resolveCapabilityModel(name, deps),
                outputRoot: deps.outputRoot,
                logger: deps.logger,
                ...(target ? { target } : {}),
                // 扇出分支钉死：禁浏览器回退、不写 pendingFixes（spec §4.3 约束②、§4.4）
                ...(name !== 'explore_sitemap' && target ? { fanOut: true } : {}),
            },
        };
        let patch = await fn(deps.sharedState, config);
        if (target && patch.sitemap) {
            // 扇出分支的 sitemap patch 收敛为本页单条目：全量快照并发写会按 url 互相覆盖（reducer 是 per-key 后者胜），
            // 单条目则无论应用顺序如何都只改自己那页（spec §4.3 约束③ 的落地细化）。
            const own = patch.sitemap.find((p) => p.url === target.url);
            patch = { ...patch, sitemap: own ? [own] : [] };
        }
        applyPatchToShared(deps.sharedState, patch);
        return patch;
    };

    const wrapError = (name: string, url: string, error: unknown): Partial<ChatState> => {
        const message = error instanceof Error ? error.message : String(error);
        deps.logger?.warn(`exploreAgent 节点 ${name} 失败（${url}）：${message}`);
        return { errors: [{ url, message: `${name}: ${message}` }] };
    };

    const exploreNode = async (state: ChatState): Promise<Partial<ChatState>> => {
        minedThisRun = new Set(); // 回合入口重置本轮增量清单
        branchDone = 0; // 回合入口重置分支完成计数
        try {
            return (await runNode('explore_sitemap', {})) as Partial<ChatState>;
        } catch (error) {
            return wrapError('explore_sitemap', '<入口>', error);
        }
    };

    /** 复合分支节点：同一分支内顺序 scout → mine；scout 失败即跳过本页（失败隔离，spec §6.2）。 */
    const scoutMineNode = async (state: ChatState): Promise<Partial<ChatState>> => {
        const { url, title } = state as ChatState & BranchPayload;
        if (!url) throw new Error('scout_mine 分支缺少 Send 载荷 url');
        safeEmit({ kind: 'task_started', taskId: url, label: `挖掘 ${url}` });
        try {
            await runNode('scout', { url, title });
        } catch (error) {
            emitBranchDone(url, false);
            return wrapError('scout', url, error);
        }
        try {
            const patch = (await runNode('mine_page', { url, title })) as Partial<AgentState>;
            for (const f of patch.generatedPages ?? []) minedThisRun.add(f.filePath);
            emitBranchDone(url, true);
            return patch as Partial<ChatState>;
        } catch (error) {
            emitBranchDone(url, false);
            return wrapError('mine_page', url, error);
        }
    };

    /** 收尾：本轮确有新增页面则恰写一条 step 型 pendingFix，补完闭环（spec §4.4）。
     *  增量判据是 minedThisRun（本轮挖页清单），不是 generatedPages 累积量——后者跨回合只增不减，
     *  零新增回合也会误写「本轮新增 N 个页面」并冲掉 debugger 的独占写入（终审 I2）。 */
    const finalizeNode = async (): Promise<Partial<ChatState>> => {
        if (minedThisRun.size === 0) return {};
        if ((deps.sharedState.pendingFixes ?? []).some((f) => f.type === 'newPage')) return {};
        const patch: Partial<AgentState> = {
            pendingFixes: [
                {
                    filePath: deps.sharedState.generatedRoutes?.[deps.sharedState.generatedRoutes.length - 1]?.filePath ?? '',
                    type: 'step',
                    description: `本轮新增 ${minedThisRun.size} 个页面，请重新生成 route 以引用新 page`,
                    suggestedPatch: '重新生成 route/spec，引用新建的 page entity',
                },
            ],
        };
        Object.assign(deps.sharedState, patch);
        return patch as Partial<ChatState>;
    };

    return new StateGraph(deps.stateSchema)
        .addNode('explore_sitemap', exploreNode)
        .addNode('scout_mine', scoutMineNode)
        .addNode('finalize', finalizeNode)
        .addEdge(START, 'explore_sitemap')
        .addConditionalEdges(
            'explore_sitemap',
            // 扇出依据读闭包 sharedState 而非图通道：生产接线里能力工具（StructuredTool）只写闭包、
            // 对通道零写入，通道值停留在播种快照，首跑回合会一扇不挖（终审 C2）。
            () => {
                const sends = (deps.sharedState.sitemap ?? [])
                    .filter((p) => !p.hasPageEntity && relevanceScore(deps.sharedState.goal ?? '', p) > 0)
                    .map((p) => new Send('scout_mine', { url: p.url, title: p.title }));
                // 分支进度事件的分母：条件边先于分支执行完成，赋值幂等（映射函数被框架重放也得同一列表）
                branchTotal = sends.length;
                return sends;
            },
            ['scout_mine']
        )
        .addEdge('scout_mine', 'finalize')
        .addEdge('finalize', END)
        .compile({ name: 'exploreAgent' });
}
