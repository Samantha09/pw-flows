/**
 * exploreAgent 测试：Send 扇出拓扑、分支目标钉住、reducer 合并不丢、
 * 分支失败隔离、finalize 统一收尾、sharedState 同步（Review Focus #3）。
 * 全部注入 stub 节点，不进真浏览器、不起 scout 子进程。
 */
import { test, expect } from '../../../fixtures';
import { z } from 'zod';
import type { AgentState, PageInfo } from '../../state';
import { MockChatModel } from '../../llm/mock-chat-model';
import { ChatStateAnnotation } from '../state';
import type { NodeFn } from '../capability-tools';
import { buildExploreAgent } from './explore.agent';

/** stub 工具用的空 schema。 */
const zStub = () => z.object({});

const silentLogger = { log() {}, warn() {}, error() {} } as never;
// goal 取 'http://x'：命中全部 stub 页 url（relevanceScore=100），否则 >0 过滤会滤掉扇出
const PAGES: PageInfo[] = [
    { title: '甲', url: 'http://x/a', hasPageEntity: false },
    { title: '乙', url: 'http://x/b', hasPageEntity: false },
    { title: '丙', url: 'http://x/c', hasPageEntity: false },
];

function setup(nodeOverrides: Record<string, NodeFn>) {
    const sharedState = {
        goal: 'http://x',
        sitemap: PAGES,
        generatedPages: [],
        pendingFixes: [],
    } as never as AgentState;
    const graph = buildExploreAgent({
        stateSchema: ChatStateAnnotation,
        sharedState,
        page: { current: {} as never },
        model: new MockChatModel(''),
        logger: silentLogger,
        nodeOverrides,
    });
    return { sharedState, graph };
}

const exploreOk: NodeFn = async () => ({ sitemap: PAGES });
const mineFor = (url: string): NodeFn => async () => ({
    sitemap: PAGES.map((p) => (p.url === url ? { ...p, hasPageEntity: true } : p)),
    generatedPages: [{ filePath: `${url}.page.ts`, content: 'x' }],
    availablePages: [{ name: url, className: 'X', filePath: `${url}.page.ts` }],
});
const scoutFor = (seen: string[]): NodeFn => async (_s, config) => {
    const url = (config!.configurable!.target as { url: string }).url;
    seen.push(url);
    return { scoutData: { [url]: '/tmp/x.dom.json' } };
};
const mineSeen = (seen: string[]): NodeFn => async (_s, config) => {
    const url = (config!.configurable!.target as { url: string }).url;
    seen.push(url);
    return mineFor(url)(_s, config);
};

test('扇出拓扑：3 个未挖页 → 3 条分支，各自钉住自己的 url（互不串）', async () => {
    const seenScout: string[] = [];
    const seenMine: string[] = [];
    const { graph } = setup({ explore_sitemap: exploreOk, scout: scoutFor(seenScout), mine_page: mineSeen(seenMine) });

    const out = (await graph.invoke({ goal: 'http://x', sitemap: PAGES })) as {
        generatedPages: unknown[];
        sitemap: PageInfo[];
    };

    expect(seenScout.sort()).toEqual(['http://x/a', 'http://x/b', 'http://x/c']);
    expect(seenMine.sort()).toEqual(['http://x/a', 'http://x/b', 'http://x/c']);
    expect(out.generatedPages).toHaveLength(3); // reducer 合并不丢：头覆盖型 reducer 这里会 = 1
    expect(out.sitemap.every((p) => p.hasPageEntity)).toBe(true);
});

test('失败隔离：一条分支抛错，其余分支跑完，errors 恰 1 条，pendingFixes 未被污染', async () => {
    const goodUrls: string[] = [];
    const scout: NodeFn = async (_s, config) => {
        const url = (config!.configurable!.target as { url: string }).url;
        if (url === 'http://x/b') throw new Error('故意失败');
        goodUrls.push(url);
        return { scoutData: { [url]: '/tmp/x.dom.json' } };
    };
    const { graph } = setup({ explore_sitemap: exploreOk, scout, mine_page: mineSeen([]) });

    const out = (await graph.invoke({ goal: 'http://x', sitemap: PAGES })) as {
        errors: { url: string; message: string }[];
        generatedPages: unknown[];
        pendingFixes: { type: string }[];
    };

    expect(goodUrls.sort()).toEqual(['http://x/a', 'http://x/c']);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0].url).toBe('http://x/b');
    expect(out.generatedPages).toHaveLength(2);
    expect(out.pendingFixes).toHaveLength(1); // 只剩 finalize 那一条 step，不含任何分支污染
    expect(out.pendingFixes[0].type).toBe('step');
});

test('finalize：本轮无新增页面 → 不写 pendingFixes', async () => {
    const none: NodeFn = async () => ({});
    const { graph } = setup({ explore_sitemap: async () => ({ sitemap: [] }), scout: none, mine_page: none });
    const out = (await graph.invoke({ goal: 'http://x', sitemap: [] })) as { pendingFixes: unknown[] };
    expect(out.pendingFixes).toHaveLength(0);
});

test('Review Focus #3：扇出后 sharedState 同步到新值（同 turn 的 plan 阶段可见）', async () => {
    const { sharedState, graph } = setup({ explore_sitemap: exploreOk, scout: scoutFor([]), mine_page: mineSeen([]) });
    await graph.invoke({ goal: 'http://x', sitemap: PAGES });
    expect(sharedState.generatedPages).toHaveLength(3);
    expect(sharedState.sitemap.every((p) => p.hasPageEntity)).toBe(true);
});

test('C3 修复：StructuredTool 形态的 scout/mine 覆盖经 invoke config 收到 fanOut 与 target', async () => {
    // 生产接线形态：能力工具是 StructuredTool（make() 产物），runNode 必须经 invoke 的 config
    // 透传 fanOut=true，否则并发分支禁浏览器回退的闸门形同虚设（spec §4.3 约束②）。
    const seen: { url?: string; fanOut?: unknown }[] = [];
    const stubTool = (name: string) =>
        ({
            name,
            description: `stub ${name}`,
            schema: zStub(),
            async invoke(args: unknown, config?: unknown) {
                const conf = (config as { configurable?: Record<string, unknown> })?.configurable ?? {};
                seen.push({ url: (args as { url?: string }).url, fanOut: conf.fanOut });
                return `${name} ok`;
            },
        }) as never;
    const sharedState = { goal: 'http://x', sitemap: PAGES, generatedPages: [], pendingFixes: [] } as never as AgentState;
    const graph = buildExploreAgent({
        stateSchema: ChatStateAnnotation,
        sharedState,
        page: { current: {} as never },
        model: new MockChatModel(''),
        logger: silentLogger,
        nodeOverrides: { scout: stubTool('scout'), mine_page: stubTool('mine_page') },
    });
    await graph.invoke({ messages: [], goal: 'http://x', sitemap: PAGES }, { configurable: { thread_id: 'c3-1' } });
    // 3 个未挖页 → 3 条分支，每条都带 fanOut=true（并发禁浏览器回退）
    expect(seen.filter((s) => s.fanOut === true)).toHaveLength(6); // scout×3 + mine×3
    expect(new Set(seen.map((s) => s.url))).toEqual(new Set(['http://x/a', 'http://x/b', 'http://x/c']));
});

test('I2 修复：第二回合零新增页面时 finalize 不再重复写 step 型 pendingFix', async () => {
    // 第一回合挖 1 页 → finalize 写 1 条；第二回合 mine 零新增 → 不得再写（历史累积量 ≠ 本轮增量）。
    const sharedState = { goal: 'http://x', sitemap: PAGES, generatedPages: [], pendingFixes: [] } as never as AgentState;
    const graph = buildExploreAgent({
        stateSchema: ChatStateAnnotation,
        sharedState,
        page: { current: {} as never },
        model: new MockChatModel(''),
        logger: silentLogger,
        nodeOverrides: {
            explore_sitemap: exploreOk,
            scout: async () => ({}),
            mine_page: async (_s, config) => {
                const url = (config!.configurable!.target as { url: string }).url;
                // 仅第一回合对第一页产出；第二回合（hasPageEntity 已为 true）零新增
                if (url === 'http://x/a' && !(sharedState.generatedPages ?? []).length) {
                    return mineFor(url)(_s, config);
                }
                return {};
            },
        },
    });
    const config = { configurable: { thread_id: 'i2-1' } };
    await graph.invoke({ messages: [], goal: 'http://x', sitemap: PAGES }, config as never);
    expect((sharedState.pendingFixes ?? []).length).toBe(1); // 第一回合挖 1 页 → finalize 恰写 1 条
    // 第二回合前模拟 debugger 独占写入 pendingFixes（replace 语义，spec §6.2 理由 4）；
    // 零新增时 finalize 若误写会把这条冲掉——正确行为是一条不动。
    (sharedState.pendingFixes as unknown[]).length = 0;
    (sharedState.pendingFixes as unknown[]).push({ type: 'debugger', description: 'debugger 的修复项' } as never);
    await graph.invoke({ messages: [], goal: 'http://x' }, config as never);
    expect(sharedState.pendingFixes).toHaveLength(1);
    expect((sharedState.pendingFixes ?? [])[0]).toMatchObject({ type: 'debugger' });
});

// ── 分支任务事件（spec 2026-10-21 §4.1）──

test('事件流：每分支发 task_started/task_progress/task_finished 三件套，进度带 n/总数', async () => {
    const events: import('../events').UiEvent[] = [];
    const sharedState = { goal: 'http://x', sitemap: PAGES, generatedPages: [], pendingFixes: [] } as never as AgentState;
    const graph = buildExploreAgent({
        stateSchema: ChatStateAnnotation,
        sharedState,
        page: { current: {} as never },
        model: new MockChatModel(''),
        logger: silentLogger,
        nodeOverrides: { explore_sitemap: exploreOk, scout: scoutFor([]), mine_page: mineSeen([]) },
        onEvent: (e) => events.push(e),
    });

    await graph.invoke({ goal: 'http://x', sitemap: PAGES }, { configurable: { thread_id: 'ev-1' } } as never);

    const started = events.filter((e) => e.kind === 'task_started');
    const finished = events.filter((e) => e.kind === 'task_finished');
    const progress = events.filter((e) => e.kind === 'task_progress');
    expect(started.map((e) => (e as { taskId: string }).taskId).sort()).toEqual(['http://x/a', 'http://x/b', 'http://x/c']);
    expect(finished).toHaveLength(3);
    expect(finished.every((e) => (e as { ok: boolean }).ok)).toBe(true);
    // 每个分支 started 与 finished 按 taskId 配对
    for (const s of started) {
        expect(finished.some((f) => (f as { taskId: string }).taskId === (s as { taskId: string }).taskId)).toBe(true);
    }
    // 进度标签带 n/总数 格式
    expect(progress.length).toBe(3);
    for (const p of progress) {
        expect((p as { label: string }).label).toMatch(/（\d\/3）$/);
    }
});

test('事件流：onEvent 抛错被隔离，分支照常跑完', async () => {
    let calls = 0;
    const sharedState = { goal: 'http://x', sitemap: PAGES, generatedPages: [], pendingFixes: [] } as never as AgentState;
    const graph = buildExploreAgent({
        stateSchema: ChatStateAnnotation,
        sharedState,
        page: { current: {} as never },
        model: new MockChatModel(''),
        logger: silentLogger,
        nodeOverrides: { explore_sitemap: exploreOk, scout: scoutFor([]), mine_page: mineSeen([]) },
        onEvent: () => {
            calls += 1;
            throw new Error('观测通道爆炸');
        },
    });

    await expect(
        graph.invoke({ goal: 'http://x', sitemap: PAGES }, { configurable: { thread_id: 'ev-2' } } as never)
    ).resolves.toBeDefined();
    expect(calls).toBeGreaterThan(0);
    expect(sharedState.generatedPages).toHaveLength(3);
});
