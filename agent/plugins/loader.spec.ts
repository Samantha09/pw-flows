/**
 * 插件加载器测试（Task 5, A+1）。
 *
 * 夹具为 os.tmpdir() 下的临时插件目录（CJS .js，动态 import 可直接加载；
 * 生产宿主跑在 tsx 下，index.ts 同样可走通）。验证：
 * 目录约定发现、enabledByDefault/AGENT_PLUGINS 启停、非法清单容错、
 * register(api) 注册捕获、工厂 null 跳过、resolvePluginTools 注入 ctx 与名单过滤。
 */
import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { loadPlugins, resolvePluginTools } from './loader';
import type { LoadedPlugins } from './loader';
import type { PluginToolContext } from './types';

/** 仓库根（node_modules 绝对路径注入夹具，绕过 tmpdir 的模块解析） */
const REPO_ROOT = path.resolve(__dirname, '../..');

/** 夹具插件目录句柄 */
interface FixtureDir {
    root: string;
    cleanup: () => void;
}

function makeFixtureDir(): FixtureDir {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pwflows-plugins-'));
    return { root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** 写一个插件目录：清单 + index.js（CJS 默认导出插件定义） */
function writePlugin(root: string, dirName: string, manifest: object, indexBody: string): void {
    const dir = path.join(root, dirName);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'pwflows.plugin.json'), JSON.stringify(manifest));
    fs.writeFileSync(path.join(dir, 'index.js'), indexBody);
}

/** 标准插件 index.js：注册一个真工具 + 一个返回 null 的工厂 */
const ALPHA_INDEX = `
const { DynamicStructuredTool } = require(${JSON.stringify(path.join(REPO_ROOT, 'node_modules/@langchain/core/tools'))});
const { z } = require(${JSON.stringify(path.join(REPO_ROOT, 'node_modules/zod'))});
const toolA = new DynamicStructuredTool({
    name: 'alpha_hello',
    description: 'alpha 工具',
    schema: z.object({}),
    func: async () => 'ok',
});
module.exports = {
    id: 'alpha',
    description: 'alpha 插件',
    register(api) {
        api.registerTool(() => toolA);
        api.registerTool(() => null);
    },
};
`;

const BETA_INDEX = `
const { DynamicStructuredTool } = require(${JSON.stringify(path.join(REPO_ROOT, 'node_modules/@langchain/core/tools'))});
const { z } = require(${JSON.stringify(path.join(REPO_ROOT, 'node_modules/zod'))});
const toolB = new DynamicStructuredTool({
    name: 'beta_hello',
    description: 'beta 工具',
    schema: z.object({}),
    func: async () => 'ok',
});
module.exports = {
    id: 'beta',
    register(api) {
        api.registerTool(() => toolB);
    },
};
`;

test('loadPlugins：默认加载全部插件，register(api) 注册项被捕获，工厂返回 null 被跳过', async () => {
    const fx = makeFixtureDir();
    try {
        writePlugin(fx.root, 'alpha', { id: 'alpha' }, ALPHA_INDEX);
        writePlugin(fx.root, 'beta', { id: 'beta' }, BETA_INDEX);

        const loaded = await loadPlugins({ rootDir: fx.root });
        expect(loaded.plugins.map((p) => p.id).sort()).toEqual(['alpha', 'beta']);
        expect(loaded.warnings).toEqual([]);
        // 注册项捕获：alpha 2 条（含 null 工厂），beta 1 条
        const alpha = loaded.toolRegs.find((r) => r.pluginId === 'alpha')!;
        expect(alpha.tools).toHaveLength(2);

        const ctx = makeCtx();
        const tools = await resolvePluginTools(loaded, ctx);
        // null 工厂被跳过，只产出真工具
        expect(tools.map((t) => t.name).sort()).toEqual(['alpha_hello', 'beta_hello']);
    } finally {
        fx.cleanup();
    }
});

test('loadPlugins：enabledByDefault=false 的插件被跳过；AGENT_PLUGINS 名单可强制启用/禁用', async () => {
    const fx = makeFixtureDir();
    try {
        writePlugin(fx.root, 'alpha', { id: 'alpha' }, ALPHA_INDEX);
        writePlugin(fx.root, 'beta', { id: 'beta', enabledByDefault: false }, BETA_INDEX);

        // 无名单：beta 默认关闭
        const defaultLoaded = await loadPlugins({ rootDir: fx.root });
        expect(defaultLoaded.plugins.map((p) => p.id)).toEqual(['alpha']);

        // 名单含 beta：强制启用（不受 enabledByDefault=false 影响）
        const withBeta = await loadPlugins({ rootDir: fx.root, enableEnv: ['alpha', 'beta'] });
        expect(withBeta.plugins.map((p) => p.id).sort()).toEqual(['alpha', 'beta']);

        // 名单不含 alpha：名单优先，默认开启的 alpha 也被禁用
        const onlyBeta = await loadPlugins({ rootDir: fx.root, enableEnv: ['beta'] });
        expect(onlyBeta.plugins.map((p) => p.id)).toEqual(['beta']);
    } finally {
        fx.cleanup();
    }
});

test('loadPlugins：清单非法的目录记 warning 跳过，不 crash', async () => {
    const fx = makeFixtureDir();
    try {
        // 清单缺 id
        writePlugin(fx.root, 'gamma', { name: 'no-id' }, BETA_INDEX);
        // 清单不是合法 JSON
        const badDir = path.join(fx.root, 'delta');
        fs.mkdirSync(badDir);
        fs.writeFileSync(path.join(badDir, 'pwflows.plugin.json'), '{ not json');

        const loaded = await loadPlugins({ rootDir: fx.root });
        expect(loaded.plugins).toEqual([]);
        expect(loaded.warnings).toHaveLength(2);
        expect(loaded.warnings.join('\n')).toContain('gamma');
        expect(loaded.warnings.join('\n')).toContain('delta');
    } finally {
        fx.cleanup();
    }
});

test('resolvePluginTools：工厂收到 ctx，产出 DynamicStructuredTool；allowlist/denylist 过滤', async () => {
    const fx = makeFixtureDir();
    try {
        writePlugin(fx.root, 'alpha', { id: 'alpha' }, ALPHA_INDEX);
        writePlugin(fx.root, 'beta', { id: 'beta' }, BETA_INDEX);
        const loaded: LoadedPlugins = await loadPlugins({ rootDir: fx.root });

        const seenCtxs: unknown[] = [];
        // 包一层：把 ctx 记录下来再调原工厂
        for (const reg of loaded.toolRegs) {
            reg.tools = reg.tools.map((r) => {
                if (typeof r.tool !== 'function') return r;
                const factory = r.tool;
                return {
                    name: r.name,
                    tool: (ctx: PluginToolContext) => (seenCtxs.push(ctx), factory(ctx)),
                };
            });
        }
        const ctx = makeCtx();
        const all = await resolvePluginTools(loaded, ctx);
        expect(all.map((t) => t.name).sort()).toEqual(['alpha_hello', 'beta_hello']);
        // 非 null 工厂（3 个注册项里 1 个返回 null 仍会收到 ctx）都收到了同一 ctx 引用
        expect(seenCtxs.length).toBe(3);
        expect(seenCtxs[0]).toBe(ctx);
        expect(typeof (ctx as { runDir: string }).runDir).toBe('string');

        const allow = await resolvePluginTools(loaded, ctx, { allowlist: ['beta_hello'] });
        expect(allow.map((t) => t.name)).toEqual(['beta_hello']);

        const deny = await resolvePluginTools(loaded, ctx, { denylist: ['alpha_hello', 'beta_hello'] });
        expect(deny).toEqual([]);
    } finally {
        fx.cleanup();
    }
});

/** 最小 PluginToolContext 夹具 */
function makeCtx(): PluginToolContext {
    return {
        browser: {
            ensureBrowser: async () => ({} as never),
            getPage: async () => ({} as never),
        },
        state: {} as never,
        sessionId: 'test-session',
        runDir: '/tmp/test-run',
        config: undefined,
    };
}

// 防误用：确认 pathToFileURL 可用（loader 内部依赖动态 import）
void pathToFileURL;
