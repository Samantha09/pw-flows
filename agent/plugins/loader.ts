/**
 * 插件目录约定加载器（Task 5, A+1，spec §3.6）。
 *
 * 目录约定（对齐 OpenClaw 清单 + jiti 加载的思路，宿主为 tsx 运行时）：
 *   plugins/<dir>/pwflows.plugin.json   —— 清单 v1：{ id, enabledByDefault? }
 *   plugins/<dir>/index.ts | index.js   —— 默认导出 PwFlowsPluginEntry
 *
 * 启停优先级：AGENT_PLUGINS 名单（或 opts.enableEnv）> enabledByDefault（缺省 true）。
 * 名单语义是严格 allowlist：名单存在时仅名单内插件启用——既支持强制启用
 * enabledByDefault=false 的插件，也支持禁用默认开启的插件。
 *
 * 容错原则：单个插件目录非法（清单/形态/加载/注册异常）只记 warning 跳过，绝不让
 * 批量入口因一个坏插件整体失败。
 */
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import type { DynamicStructuredTool } from '@langchain/core/tools';
import { AgentLogger } from '../utils/logger';
import type { PluginToolFactory, PwFlowsPluginApi, PwFlowsPluginEntry } from './types';

/** pwflows.plugin.json 的 v1 形态。 */
export interface PluginManifest {
    id: string;
    enabledByDefault?: boolean;
}

/** 单个注册项：工厂或现成工具 + 可选声明名。 */
export interface PluginToolReg {
    name?: string;
    tool: PluginToolFactory | DynamicStructuredTool;
}

/** 每个插件捕获到的注册项。 */
export interface PluginToolRegs {
    pluginId: string;
    tools: PluginToolReg[];
}

/** loadPlugins 结果：插件入口 + 注册项 + 容错警告。 */
export interface LoadedPlugins {
    plugins: PwFlowsPluginEntry[];
    warnings: string[];
    /** register(api) 捕获的工具注册项（resolvePluginTools 的消费输入） */
    toolRegs: PluginToolRegs[];
}

export interface LoadPluginsOptions {
    /** 插件根目录；缺省 <cwd>/plugins */
    rootDir?: string;
    /**
     * 启用名单（最高优先级）；缺省读 process.env.AGENT_PLUGINS（逗号分隔）。
     * 传 [] 表示名单存在但为空 → 全部禁用；传 undefined 且无 env → 按 enabledByDefault。
     */
    enableEnv?: string[];
}

/** 解析 AGENT_PLUGINS：逗号分隔、去空白、去空项。 */
function parseEnableEnv(raw: string | undefined): string[] | undefined {
    if (raw === undefined) return undefined;
    return raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
}

/** 形态校验：id 非空字符串、register 为函数。 */
function isPluginEntry(value: unknown): value is PwFlowsPluginEntry {
    if (typeof value !== 'object' || value === null) return false;
    const entry = value as PwFlowsPluginEntry;
    return typeof entry.id === 'string' && entry.id.length > 0 && typeof entry.register === 'function';
}

/**
 * 解包默认导出：CJS/ESM 转译层次不同会出现多重 default 包裹
 * （实测 Playwright CJS 转译为 { default: { default: entry } }），有界逐层剥开。
 */
function unwrapEntry(mod: unknown): unknown {
    let value: unknown = (mod as { default?: unknown }).default ?? mod;
    for (let i = 0; i < 3; i++) {
        if (isPluginEntry(value)) return value;
        const nested = (value as { default?: unknown })?.default;
        if (nested === undefined || nested === null) break;
        value = nested;
    }
    return value;
}

function errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

/** 按目录约定加载插件（逐个目录容错，warning 汇总不中断）。 */
export async function loadPlugins(opts: LoadPluginsOptions = {}): Promise<LoadedPlugins> {
    const rootDir = opts.rootDir ?? path.resolve(process.cwd(), 'plugins');
    const enableList = opts.enableEnv ?? parseEnableEnv(process.env.AGENT_PLUGINS);
    const result: LoadedPlugins = { plugins: [], warnings: [], toolRegs: [] };

    if (!fs.existsSync(rootDir)) return result;

    for (const dirent of fs.readdirSync(rootDir, { withFileTypes: true })) {
        if (!dirent.isDirectory()) continue;
        const pluginDir = path.join(rootDir, dirent.name);
        const manifestPath = path.join(pluginDir, 'pwflows.plugin.json');
        if (!fs.existsSync(manifestPath)) continue; // 无清单的目录不是插件，静默跳过

        // ① 清单解析与校验
        let manifest: PluginManifest;
        try {
            manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as PluginManifest;
        } catch (err) {
            result.warnings.push(`插件目录 ${dirent.name} 的清单不是合法 JSON，已跳过：${errorMessage(err)}`);
            continue;
        }
        if (typeof manifest.id !== 'string' || manifest.id.length === 0) {
            result.warnings.push(`插件目录 ${dirent.name} 的清单缺少 id，已跳过`);
            continue;
        }

        // ② 启停判定：名单 > enabledByDefault（缺省 true）
        const enabledByDefault = manifest.enabledByDefault ?? true;
        const enabled = enableList ? enableList.includes(manifest.id) : enabledByDefault;
        if (!enabled) continue;

        // ③ 入口文件：index.ts 优先（tsx 宿主可加载），其次 index.js
        const indexPath = ['index.ts', 'index.js']
            .map((file) => path.join(pluginDir, file))
            .find((candidate) => fs.existsSync(candidate));
        if (!indexPath) {
            result.warnings.push(`插件 ${manifest.id} 缺少 index.ts/index.js，已跳过`);
            continue;
        }

        // ④ 动态加载 + 默认导出解包
        let entry: unknown;
        try {
            const mod = (await import(pathToFileURL(indexPath).href)) as { default?: unknown };
            entry = unwrapEntry(mod);
        } catch (err) {
            result.warnings.push(`插件 ${manifest.id} 加载失败，已跳过：${errorMessage(err)}`);
            continue;
        }
        if (!isPluginEntry(entry)) {
            result.warnings.push(`插件 ${manifest.id} 定义形态非法（需非空 id 与 register 函数），已跳过`);
            continue;
        }

        // ⑤ register(api)：捕获工具注册项；插件抛错只记 warning
        const regs: PluginToolRegs = { pluginId: manifest.id, tools: [] };
        const api: PwFlowsPluginApi = {
            registerTool: (tool, regOpts) => {
                regs.tools.push({ name: regOpts?.name, tool });
            },
            logger: new AgentLogger(pluginDir),
            pluginConfig: undefined,
        };
        try {
            entry.register(api);
        } catch (err) {
            result.warnings.push(`插件 ${manifest.id} register 执行失败，已跳过：${errorMessage(err)}`);
            continue;
        }

        result.plugins.push(entry);
        result.toolRegs.push(regs);
    }

    return result;
}

/**
 * 执行注册项产出 LangChain 工具（零转换，直接可挂进 supervisor 工具表）。
 * 工厂异常 → 记 warning 跳过；allowlist/denylist 按工具名过滤（两者同给时先 allow 后 deny）。
 */
export async function resolvePluginTools(
    loaded: LoadedPlugins,
    ctx: Parameters<PluginToolFactory>[0],
    filter?: { allowlist?: string[]; denylist?: string[] }
): Promise<DynamicStructuredTool[]> {
    const tools: DynamicStructuredTool[] = [];
    for (const regs of loaded.toolRegs) {
        for (const reg of regs.tools) {
            try {
                const produced = typeof reg.tool === 'function' ? await reg.tool(ctx) : reg.tool;
                if (!produced) continue; // 工厂返回 null/undefined：本环境不提供该工具
                const name = produced.name ?? reg.name;
                if (name && filter?.allowlist && !filter.allowlist.includes(name)) continue;
                if (name && filter?.denylist?.includes(name)) continue;
                tools.push(produced);
            } catch (err) {
                loaded.warnings.push(`插件 ${regs.pluginId} 工具工厂执行失败，已跳过：${errorMessage(err)}`);
            }
        }
    }
    return tools;
}
