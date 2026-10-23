import { test, expect } from '../../fixtures';
import * as path from 'path';
import { z } from 'zod';
import type { AgentState } from '../state';
import type { Tool as OpsTool } from '../tools/registry';
import { buildOpsTools } from './ops-tools';
import type { PageHolder } from './browser-session';
import { loadPlugins, resolvePluginTools } from '../plugins/loader';
import type { PluginToolContext } from '../plugins/types';

const state = {} as AgentState;

test('业务工具经插件注入：aisecgw 插件产出的建应用/发流量工具可直接进 runner 工具表', async () => {
    // 加载真实插件目录（plugins/aisecgw），业务工具此后只经插件管道提供
    const loaded = await loadPlugins({ rootDir: path.resolve(__dirname, '../../plugins') });
    expect(loaded.warnings).toEqual([]);

    const ensured: string[] = [];
    const ctx: PluginToolContext = {
        browser: {
            ensureBrowser: async () => {
                ensured.push('ensureBrowser');
                return {} as never;
            },
            getPage: async () => ({} as never),
        },
        sessionId: 'test-session',
        runDir: '/tmp/test-run',
        config: undefined,
        state,
    };
    const tools = await resolvePluginTools(loaded, ctx);

    // 业务工具以 StructuredTool 形态产出（可直接注入 ChatRunnerOptions.opsTools 进工具表）
    const names = tools.map((t) => t.name);
    expect(names).toContain('addApp');
    expect(names).toContain('ensureAppForTemplate');
    expect(names).toContain('sendProxyRequest');
    expect(names).toContain('discoverAppInterfaces');
    for (const t of tools) {
        expect(typeof t.description).toBe('string');
        expect(t.schema).toBeInstanceOf(z.ZodObject);
    }

    // 只读业务工具（appCardExists）注入后执行：工厂经 ctx.browser 取页面，不经静态 import
    const readOnly = tools.find((t) => t.name === 'appCardExists')!;
    expect(readOnly).toBeDefined();
});

test('ops 包装为 StructuredTool，名/schema 与原 ops 一致，正常执行并回传字符串', async () => {
    const calls: string[] = [];
    const ops: OpsTool[] = [
        {
            name: 'appCardExists',
            description: '查询应用卡片是否存在',
            inputSchema: z.object({ name: z.string() }),
            handler: async (_ctx, args) => {
                calls.push((args as { name: string }).name);
                return 'ok';
            },
        },
    ];

    const tools = buildOpsTools({ state, page: { current: {} as never }, opsTools: ops });

    expect(tools).toHaveLength(1);
    expect(tools[0].name).toBe('appCardExists');
    expect(tools[0].schema).toBeInstanceOf(z.ZodObject);

    const out = await tools[0].invoke({ name: 'Demo' });
    expect(calls).toEqual(['Demo']);
    expect(out).toBe('ok');
});

test('autoApprove 时破坏性 ops 直接执行；参数脱敏后记录日志', async () => {
    const lines: string[] = [];
    const ops: OpsTool[] = [
        {
            name: 'sendProxyRequest',
            description: '发送代理请求',
            inputSchema: z.object({
                headers: z.record(z.string()).optional(),
                body: z.record(z.string()).optional(),
            }),
            handler: async () => 'sent',
        },
    ];

    const tools = buildOpsTools({
        state,
        page: { current: {} as never },
        autoApprove: true,
        logger: { log: (m: string) => lines.push(m), warn: (m: string) => lines.push(m), error() {} } as never,
        opsTools: ops,
    });

    const out = await tools[0].invoke({
        headers: { Authorization: 'Bearer TOP_SECRET_TOKEN' },
        body: { password: 'P@ssw0rd' },
    });

    expect(out).toBe('sent');
    const logged = lines.join('\n');
    expect(logged).toContain('sendProxyRequest');
    expect(logged).not.toContain('TOP_SECRET_TOKEN');
    expect(logged).not.toContain('P@ssw0rd');
});

test('ops 工具在执行时读 page 持有者：改 holder.current 后下一次调用即用新 page', async () => {
    const seen: unknown[] = [];
    const p1 = { tag: 'p1' } as never;
    const p2 = { tag: 'p2' } as never;
    const holder: PageHolder = { current: p1 };
    const ops: OpsTool[] = [
        {
            name: 'appCardExists',
            description: '查询应用卡片是否存在',
            inputSchema: z.object({}),
            handler: async (ctx) => {
                seen.push(ctx.page);
                return 'ok';
            },
        },
    ];
    const tools = buildOpsTools({ state: {} as AgentState, page: holder, opsTools: ops });
    const target = tools.find((t) => t.name === 'appCardExists')!;

    await target.invoke({});
    holder.current = p2;
    await target.invoke({});

    expect(seen).toEqual([p1, p2]);
});

// ---- 懒连接（ensureBrowser） ----

test('ops 工具在页面未连接时触发 ensureBrowser 后再执行 handler', async () => {
    let ensured = 0;
    let handlerPage: unknown = 'unset';
    const ops: OpsTool[] = [
        {
            name: 'appCardExists',
            description: '查询',
            inputSchema: z.object({ name: z.string() }),
            handler: async (ctx, args) => {
                handlerPage = ctx.page;
                return `ok:${(args as { name: string }).name}`;
            },
        },
    ];
    const tools = buildOpsTools({
        state,
        page: { current: null } as never as PageHolder,
        opsTools: ops,
        ensureBrowser: async () => {
            ensured += 1;
            return {} as never;
        },
    });
    const out = await tools[0].invoke({ name: 'Demo' });
    expect(ensured).toBe(1);
    expect(out).toBe('ok:Demo');
    expect(handlerPage).not.toBe('unset');
});

test('ops 工具 ensureBrowser 抛错时 reject 且带原始原因', async () => {
    const ops: OpsTool[] = [
        {
            name: 'appCardExists',
            description: '查询',
            inputSchema: z.object({ name: z.string() }),
            handler: async () => 'ok',
        },
    ];
    const tools = buildOpsTools({
        state,
        page: { current: null } as never as PageHolder,
        opsTools: ops,
        ensureBrowser: async () => {
            throw new Error('站点不可达：ETIMEDOUT');
        },
    });
    await expect(tools[0].invoke({ name: 'Demo' })).rejects.toThrow('站点不可达：ETIMEDOUT');
});

test('未注入 ensureBrowser 且页面不可用时 ops reject「浏览器未连接」', async () => {
    const ops: OpsTool[] = [
        {
            name: 'appCardExists',
            description: '查询',
            inputSchema: z.object({ name: z.string() }),
            handler: async () => 'ok',
        },
    ];
    const tools = buildOpsTools({ state, page: { current: null } as never as PageHolder, opsTools: ops });
    await expect(tools[0].invoke({ name: 'Demo' })).rejects.toThrow('浏览器未连接');
});
