/**
 * page-miner 节点「指定目标页 + fanOut 隔离」测试。
 * 用 Proxy 假 page（任何方法被调用都抛错）证明 fanOut 分支不碰共享浏览器。
 */
import { test, expect } from '../../fixtures';
import type { AgentState, PageInfo } from '../state';
import { MockChatModel } from '../llm/mock-chat-model';
import { pageMinerNode } from './page-miner.node';

const PAGE = (url: string, title: string): PageInfo => ({ title, url, hasPageEntity: false });

function makeState(sitemap: PageInfo[]): AgentState {
    return {
        // goal 取 'http://x'：命中全部 stub 页 url（relevanceScore=100），
        // 否则 >0 过滤会先拦掉页面、走不到浏览器回退（与改造前行为一致）。
        goal: 'http://x',
        env: { baseUrl: 'http://x', testServiceUrl: 'http://x', username: 'u', password: 'p', ignoreHttpsErrors: true },
        iteration: 0,
        maxIterations: 3,
        hopCount: 0,
        maxHops: 25,
        sitemap,
        availablePages: [],
        availableOps: [],
        generatedPages: [],
        generatedRoutes: [],
        generatedSpecs: [],
        testResults: [],
        currentPlan: null,
        pendingFixes: [],
        finalReport: '',
    } as AgentState;
}

/** 假 page：任何属性被当函数调用都抛错，用来证明 fanOut 分支没碰浏览器。 */
const forbiddenPage = new Proxy(
    {},
    { get: () => () => { throw new Error('并发模式下禁止访问共享 page'); } }
) as never;

test('mine_page 消费 target 入参：按指定 url 处理，不再自选首个未知页', async () => {
    const state = makeState([PAGE('http://x/a', '甲'), PAGE('http://x/b', '乙')]);
    const patch = await pageMinerNode(state, {
        configurable: {
            page: forbiddenPage,
            llm: new MockChatModel([{ text: '' }]),
            target: { url: 'http://x/b', title: '乙' },
            fanOut: true, // 无 scout JSON 时拦截浏览器回退，errors 里可见被选中的目标
        },
    } as never);
    expect(patch.errors?.[0]?.url).toBe('http://x/b');
});

test('mine_page fanOut：无 scout JSON 时记 errors、不碰 page、不写 pendingFixes', async () => {
    const state = makeState([PAGE('http://x/a', '甲')]);
    const patch = await pageMinerNode(state, {
        configurable: {
            page: forbiddenPage,
            llm: new MockChatModel([{ text: '' }]),
            target: { url: 'http://x/a' },
            fanOut: true,
        },
    } as never);
    expect(patch.errors).toHaveLength(1);
    expect(patch.generatedPages).toBeUndefined();
    expect(patch.pendingFixes).toBeUndefined();
});

test('mine_page 非 fanOut：无 target 时保持自选首个未知页（回归）', async () => {
    const state = makeState([PAGE('http://x/a', '甲')]);
    // 不给 target：走自选分支 + 无 scout JSON → 需要浏览器 → 假 page 立即抛错即为「走到了回退路径」
    await expect(
        pageMinerNode(state, {
            configurable: { page: forbiddenPage, llm: new MockChatModel([{ text: '' }]) },
        } as never)
    ).rejects.toThrow('并发模式下禁止访问共享 page');
});
