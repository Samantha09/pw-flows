import { test, expect } from '../../fixtures';
import { z } from 'zod';
import type { AgentState } from '../state';
import { buildCapabilityTools, isDestructiveTool, resolveCapabilityModel } from './capability-tools';
import { MockChatModel } from '../llm/mock-chat-model';
import type { PageHolder } from './browser-session';

const stubState = {} as AgentState;
const ctx = () => ({ state: stubState, page: { current: {} as never }, model: new MockChatModel('') });
const CAPABILITY_NAMES = [
    'explore_sitemap',
    'generate_code',
    'mine_page',
    'plan_tests',
    'repair_failures',
    'run_tests',
    'scout',
];

test('isDestructiveTool 命中写操作前缀，放行只读/能力工具', () => {
    expect(isDestructiveTool('deleteAllDrawerRulesExceptBuiltin')).toBe(true);
    expect(isDestructiveTool('addApp')).toBe(true);
    expect(isDestructiveTool('sendProxyRequest')).toBe(true);
    expect(isDestructiveTool('explore_sitemap')).toBe(false);
    expect(isDestructiveTool('generate_code')).toBe(false);
    expect(isDestructiveTool('restart_browser')).toBe(false);
});

test('isDestructiveTool 对写操作 ops fail-closed，只读 ops 放行', () => {
    expect(isDestructiveTool('enableBasicProtectionRisks')).toBe(true);
    expect(isDestructiveTool('ensureAppForTemplate')).toBe(true);
    expect(isDestructiveTool('setBasicAccessControlRuleAlarm')).toBe(true);
    expect(isDestructiveTool('setNetworkTrafficRuleAlarm')).toBe(true);
    expect(isDestructiveTool('appCardExists')).toBe(false);
    expect(isDestructiveTool('discoverAppInterfaces')).toBe(false);
});

test('buildCapabilityTools 暴露 7 个 StructuredTool，name/description/schema 齐备', () => {
    const tools = buildCapabilityTools(ctx());
    expect(tools.map((t) => t.name).sort()).toEqual([...CAPABILITY_NAMES].sort());
    for (const t of tools) {
        expect(typeof t.description).toBe('string');
        expect(t.description.length).toBeGreaterThan(0);
        expect(t.schema).toBeInstanceOf(z.ZodObject);
    }
});

test('能力工具执行对应节点、把 patch 合并进领域 state，返回中文摘要', async () => {
    const calls: string[] = [];
    const state = {} as AgentState;
    const tools = buildCapabilityTools(
        { state, page: { current: {} as never }, model: new MockChatModel('') },
        {
            explore_sitemap: async () => {
                calls.push('explore_sitemap');
                return { sitemap: [{ title: '首页', url: '/', hasPageEntity: false }] };
            },
        }
    );
    const explore = tools.find((t) => t.name === 'explore_sitemap')!;

    const result = await explore.invoke({});

    expect(calls).toEqual(['explore_sitemap']);
    expect(state.sitemap).toHaveLength(1);
    expect(String(result)).toContain('1');
});

test('mine_page 执行时给节点 8192 输出预算，不被会话模型的 4096 吃平', async () => {
    let seen: unknown;
    const injected = new MockChatModel('');
    const tools = buildCapabilityTools(
        { state: {} as AgentState, page: { current: {} as never }, model: injected },
        {
            mine_page: async (_state, config) => {
                seen = config?.configurable?.llm;
                return {};
            },
        }
    );

    await tools.find((t) => t.name === 'mine_page')!.invoke({});

    expect(seen).not.toBe(injected);
    expect((seen as { maxTokens?: number }).maxTokens).toBe(8192);
});

test('resolveCapabilityModel：登记预算的节点自建足额模型，其余沿用注入模型', () => {
    const injected = new MockChatModel('');
    const base = { model: injected };

    expect((resolveCapabilityModel('generate_code', base) as unknown as { maxTokens: number }).maxTokens).toBe(8192);
    expect(resolveCapabilityModel('plan_tests', base)).toBe(injected);
    expect(resolveCapabilityModel('explore_sitemap', base)).toBe(injected);
});

test('resolveCapabilityModel：显式覆盖优先于自建与会话模型', () => {
    const injected = new MockChatModel('');
    const pinned = new MockChatModel('');

    expect(resolveCapabilityModel('mine_page', { model: injected, models: { mine_page: pinned } })).toBe(pinned);
});

test('能力工具在执行时读 page 持有者：改 holder.current 后下一次调用即用新 page', async () => {
    const seen: unknown[] = [];
    const p1 = { tag: 'p1' } as never;
    const p2 = { tag: 'p2' } as never;
    const holder: PageHolder = { current: p1 };
    const tools = buildCapabilityTools(
        { state: {} as AgentState, page: holder, model: new MockChatModel('') },
        {
            mine_page: async (_state, config) => {
                seen.push((config?.configurable as { page?: unknown } | undefined)?.page);
                return {};
            },
        }
    );
    const mine = tools.find((t) => t.name === 'mine_page')!;

    await mine.invoke({});
    holder.current = p2; // 模拟 restart：只换盒子内容，不重装工具
    await mine.invoke({});

    // 若 page 在构造期被捕获，两次记录会相同，本断言即失败
    expect(seen).toEqual([p1, p2]);
});

test('mine_page 工具把 url/title 入参透传给节点 config.target', async () => {
    let seen: unknown;
    const tools = buildCapabilityTools(ctx(), {
        mine_page: async (_state, config) => {
            seen = config?.configurable?.target;
            return {};
        },
    });
    const mine = tools.find((t) => t.name === 'mine_page')!;
    await mine.invoke({ url: 'http://x/a', title: '甲' });
    expect(seen).toEqual({ url: 'http://x/a', title: '甲' });
});

test('scout 工具带 {url} 入参并透传给节点 config.target', async () => {
    let seen: unknown;
    const tools = buildCapabilityTools(ctx(), {
        scout: async (_state, config) => {
            seen = config?.configurable?.target;
            return {};
        },
    });
    const scout = tools.find((t) => t.name === 'scout')!;
    await scout.invoke({ url: 'http://x/a' });
    expect(seen).toEqual({ url: 'http://x/a' });
});

// ---- 会话级目标站点（spec 2026-10-20 session-target-url §3.2 入口③）----

test('explore_sitemap 带 url 入参：节点执行前写回 state.targetUrl 并透传 config.target', async () => {
    let seen: unknown;
    const state = {} as AgentState;
    const tools = buildCapabilityTools(
        { state, page: { current: {} as never }, model: new MockChatModel('') },
        {
            explore_sitemap: async (_s, config) => {
                seen = config?.configurable?.target;
                return {};
            },
        }
    );
    const explore = tools.find((t) => t.name === 'explore_sitemap')!;

    await explore.invoke({ url: 'http://127.0.0.1:8000' });

    expect(state.targetUrl).toBe('http://127.0.0.1:8000');
    expect(seen).toEqual({ url: 'http://127.0.0.1:8000' });
});

test('explore_sitemap 带 url 入参且页面未连接：写回先于懒连接，ensureBrowser 执行时目标已生效（终审 C-1）', async () => {
    const state = {} as AgentState;
    let targetAtEnsure: string | undefined;
    const tools = buildCapabilityTools(
        {
            state,
            page: { current: null } as never as PageHolder,
            model: new MockChatModel(''),
            ensureBrowser: async () => {
                targetAtEnsure = state.targetUrl;
                return {} as never;
            },
        },
        {
            explore_sitemap: async () => ({}),
        }
    );
    const explore = tools.find((t) => t.name === 'explore_sitemap')!;

    await explore.invoke({ url: 'http://127.0.0.1:8000' });

    expect(targetAtEnsure).toBe('http://127.0.0.1:8000');
});

// ---- 懒连接（ensureBrowser） ----

test('explore_sitemap 在页面未连接时触发 ensureBrowser 并继续执行', async () => {
    let ensured = 0;
    let nodePage: unknown = 'unset';
    const tools = buildCapabilityTools(
        {
            state: {} as AgentState,
            page: { current: null } as never as PageHolder,
            model: new MockChatModel(''),
            ensureBrowser: async () => {
                ensured += 1;
                return {} as never;
            },
        },
        {
            explore_sitemap: async (_s, config) => {
                nodePage = (config?.configurable as { page?: unknown } | undefined)?.page;
                return {};
            },
        }
    );
    await tools.find((t) => t.name === 'explore_sitemap')!.invoke({});
    expect(ensured).toBe(1);
    expect(nodePage).not.toBe('unset');
});

test('plan_tests 不触发 ensureBrowser（纯 LLM 节点，浏览器未连接也可用）', async () => {
    let ensured = 0;
    const tools = buildCapabilityTools(
        {
            state: {} as AgentState,
            page: { current: null } as never as PageHolder,
            model: new MockChatModel(''),
            ensureBrowser: async () => {
                ensured += 1;
                return {} as never;
            },
        },
        { plan_tests: async () => ({}) }
    );
    await tools.find((t) => t.name === 'plan_tests')!.invoke({});
    expect(ensured).toBe(0);
});

test('plan_tests：schema 不再收 goal 参数（state.goal 为唯一来源，batch 播种已保证）', async () => {
    const calls: string[] = [];
    const tools = buildCapabilityTools(
        { state: {} as AgentState, page: { current: {} as never }, model: new MockChatModel('') },
        {
            plan_tests: async () => {
                calls.push('plan_tests');
                return { currentPlan: { steps: [] } };
            },
        }
    );
    const plan = tools.find((t) => t.name === 'plan_tests')!;

    // schema 无 goal 键（唯一来源是会话 state.goal，工具签名不重复声明）
    expect((plan.schema as z.ZodObject<z.ZodRawShape>).shape).not.toHaveProperty('goal');

    // 无 goal 入参时 handler 照常执行，不因缺参报错
    await plan.invoke({});
    expect(calls).toEqual(['plan_tests']);
});

test('ensureBrowser 抛错时工具 reject 且 message 带原始中文原因', async () => {
    const tools = buildCapabilityTools(
        {
            state: {} as AgentState,
            page: { current: null } as never as PageHolder,
            model: new MockChatModel(''),
            ensureBrowser: async () => {
                throw new Error('登录失败：密码错误');
            },
        },
        { mine_page: async () => ({}) }
    );
    await expect(tools.find((t) => t.name === 'mine_page')!.invoke({ url: 'http://x' })).rejects.toThrow('登录失败：密码错误');
});

test('未注入 ensureBrowser 且页面不可用时 reject「浏览器未连接」', async () => {
    const tools = buildCapabilityTools(
        { state: {} as AgentState, page: { current: null } as never as PageHolder, model: new MockChatModel('') },
        { scout: async () => ({}) }
    );
    await expect(tools.find((t) => t.name === 'scout')!.invoke({ url: 'http://x' })).rejects.toThrow('浏览器未连接');
});

test('page.current 已关闭（isClosed=true）时同样触发 ensureBrowser', async () => {
    let ensured = 0;
    const closedPage = { isClosed: () => true };
    const tools = buildCapabilityTools(
        {
            state: {} as AgentState,
            page: { current: closedPage as never },
            model: new MockChatModel(''),
            ensureBrowser: async () => {
                ensured += 1;
                return {} as never;
            },
        },
        { explore_sitemap: async () => ({}) }
    );
    await tools.find((t) => t.name === 'explore_sitemap')!.invoke({});
    expect(ensured).toBe(1);
});
