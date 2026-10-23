/**
 * 对话图共用状态：MessagesAnnotation.spec + AgentState 领域通道（spec §8）。
 * supervisor 与三个子 Agent 共用此 schema；被 exploreAgent 扇出并发写的通道必须配 reducer（spec §4.3 约束③）。
 */
import { Annotation, MessagesAnnotation } from '@langchain/langgraph';
import type {
    AgentError,
    GeneratedFile,
    LoginEnv,
    OpInfo,
    PageCatalogEntry,
    PageInfo,
    PendingFix,
    TestPlan,
    TestResult,
} from '../state';

/** sitemap 合并：按 url 去重、后者覆盖前者——扇出分支只更新自己那页的 hasPageEntity。 */
export function mergePagesByUrl(prev: PageInfo[], next: PageInfo[]): PageInfo[] {
    const map = new Map(prev.map((p) => [p.url, p]));
    for (const p of next) map.set(p.url, p);
    return [...map.values()];
}

/** 纯拼接：generatedPages / testResults / errors 等只增通道。 */
export const concatReducer = <T,>(prev: T[], next: T[]): T[] => [...prev, ...next];

/** 拼接后按 key 去重（后者覆盖前者）：route/spec 重生成同路径文件应覆盖而非累积。 */
export function concatUniqueBy<T>(keyFn: (item: T) => string): (prev: T[], next: T[]) => T[] {
    return (prev, next) => {
        const map = new Map(prev.map((item) => [keyFn(item), item]));
        for (const item of next) map.set(keyFn(item), item);
        return [...map.values()];
    };
}

/** Record 合并：scoutData 等 url → 路径映射，扇出分支各写各的键。 */
export function mergeRecordReducer<T>(prev: Record<string, T>, next: Record<string, T>): Record<string, T> {
    return { ...prev, ...next };
}

export const ChatStateAnnotation = Annotation.Root({
    ...MessagesAnnotation.spec,
    // ---- 领域标量：last-write-wins，带安全默认值（runner 每轮还会显式播种） ----
    goal: Annotation<string>({ value: (_p, n) => n, default: () => '' }),
    /** 不给默认值：必须由 runner 每轮播种（env 无合理缺省） */
    env: Annotation<LoginEnv>,
    iteration: Annotation<number>({ value: (_p, n) => n, default: () => 0 }),
    maxIterations: Annotation<number>({ value: (_p, n) => n, default: () => 3 }),
    hopCount: Annotation<number>({ value: (_p, n) => n, default: () => 0 }),
    maxHops: Annotation<number>({ value: (_p, n) => n, default: () => 25 }),
    currentPlan: Annotation<TestPlan | null>({ value: (_p, n) => n, default: () => null }),
    /** replace 语义刻意保留：debugger 独占生产 pendingFixes（spec §6.2 理由 4） */
    pendingFixes: Annotation<PendingFix[]>({ value: (_p, n) => n, default: () => [] }),
    finalReport: Annotation<string>({ value: (_p, n) => n, default: () => '' }),
    /** 会话目标站点（spec 2026-10-20 session-target-url）：入口①对话 URL / 入口② /target 写入，
     * 探索/侦察节点从图状态读本通道——缺它则节点永远拿不到目标（2026-10-22 线上缺口修复）。 */
    targetUrl: Annotation<string | undefined>({ value: (_p, n) => n, default: () => undefined }),
    scoutRun: Annotation<boolean>({ value: (_p, n) => n, default: () => false }),
    availableOps: Annotation<OpInfo[]>({ value: (_p, n) => n, default: () => [] }),
    // ---- 扇出并发写通道：必须配 reducer，否则分支基于同一快照互相覆盖 ----
    sitemap: Annotation<PageInfo[]>({ reducer: mergePagesByUrl, default: () => [] }),
    generatedPages: Annotation<GeneratedFile[]>({ reducer: concatReducer, default: () => [] }),
    availablePages: Annotation<PageCatalogEntry[]>({
        reducer: concatUniqueBy((e) => e.filePath),
        default: () => [],
    }),
    generatedRoutes: Annotation<GeneratedFile[]>({
        reducer: concatUniqueBy((f) => f.filePath),
        default: () => [],
    }),
    generatedSpecs: Annotation<GeneratedFile[]>({
        reducer: concatUniqueBy((f) => f.filePath),
        default: () => [],
    }),
    testResults: Annotation<TestResult[]>({ reducer: concatReducer, default: () => [] }),
    scoutData: Annotation<Record<string, string>>({ reducer: mergeRecordReducer, default: () => ({}) }),
    /** 扇出分支失败隔离清单（spec §6.2）：去重 concat——子图输出会被父图再应用一次，
     * 播种又全量叠加在持久化检查点上，纯 concat 会当场翻倍、逐回合复利。 */
    errors: Annotation<AgentError[]>({
        reducer: concatUniqueBy((e) => `${e.url}${e.message}`),
        default: () => [],
    }),
});

export type ChatState = typeof ChatStateAnnotation.State;

/**
 * 领域状态键：runner 每轮按此从持有的 AgentState 播种图通道、回合末按此从图快照同步回来。
 * 这是 runner 闭包状态 ↔ 图通道缝合清单的唯一来源（B1 收尾）——
 * 新增领域状态字段时，必须同步登记这里，否则跨轮丢失。
 */
export const DOMAIN_STATE_KEYS = [
    'goal',
    'env',
    'iteration',
    'maxIterations',
    'hopCount',
    'maxHops',
    'sitemap',
    'availablePages',
    'availableOps',
    'generatedPages',
    'generatedRoutes',
    'generatedSpecs',
    'testResults',
    'currentPlan',
    'pendingFixes',
    'finalReport',
    'targetUrl',
    'scoutRun',
    'scoutData',
    'errors',
] as const;

export type DomainStateKey = (typeof DOMAIN_STATE_KEYS)[number];
