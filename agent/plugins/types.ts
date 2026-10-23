/**
 * 插件契约类型（Task 5, A+1，spec §3.6）。
 *
 * 设计参考 OpenClaw 插件体系（definePluginEntry / OpenClawPluginToolFactory）：
 * - definePwFlowsPlugin：入口定义帮助函数（编译期类型约束，运行期恒等）；
 * - registerTool 直接接收 LangChain DynamicStructuredTool 或工厂函数——
 *   工具产出零转换合并进 supervisor 工具表（agent-core design.md:182 对齐）；
 * - 工厂收到受信上下文（PluginToolContext）：浏览器访问、会话/产物目录、插件配置。
 * 分歧记录（spec D8）：配置 schema 用 zod（OpenClaw 用 TypeBox）。
 */
import type { Page } from '@playwright/test';
import type { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import type { AgentLogger } from '../utils/logger';
import type { AgentState } from '../state';

/** 浏览器访问抽象：形状对齐 chat 的 BrowserSession/gate 最小面。 */
export interface BrowserAccess {
    /** 懒连接：拉起浏览器（若未启动）并返回当前页 */
    ensureBrowser(): Promise<Page>;
    /** 当前页（假定已连接） */
    getPage(): Promise<Page>;
}

/** 工厂执行期注入的受信上下文（对齐 OpenClaw trusted-context）。 */
export interface PluginToolContext {
    browser: BrowserAccess;
    /** 领域状态引用：装配期占位回填（工具 invoke 时才读取，故可先构造后赋值） */
    state: AgentState;
    /** 会话标识（运行产物隔离） */
    sessionId: string;
    /** 运行产物目录 */
    runDir: string;
    /** 插件配置（经 configSchema 校验后的值；当前加载器恒为 undefined，预留） */
    config: unknown;
}

/**
 * 插件工具来源：工厂（按会话惰性产出，可返回 null 表示本环境不提供）或现成工具。
 * 对齐 OpenClawPluginToolFactory——工厂能拿到浏览器/目录等受信资源，纯 JSON 参数无法表达。
 */
export type PluginToolFactory = (ctx: PluginToolContext) => DynamicStructuredTool | null | undefined;

/** register(api) 阶段可用的宿主能力。 */
export interface PwFlowsPluginApi {
    /**
     * 注册工具：传 DynamicStructuredTool 立即生效，传工厂则每个会话惰性产出。
     * opts.name 可声明工厂产出名（过滤/排重用）；现成工具以 tool.name 为准。
     */
    registerTool(tool: PluginToolFactory | DynamicStructuredTool, opts?: { name?: string }): void;
    /** 宿主日志器 */
    readonly logger: AgentLogger;
    /** 插件配置（当前恒 undefined，configSchema 落地后填充） */
    readonly pluginConfig: unknown;
}

/** 插件入口定义（对齐 OpenClawPluginDefinition 的 register 钩子）。 */
export interface PwFlowsPluginEntry {
    /** 全局唯一 id；与 pwflows.plugin.json 的 id 一致 */
    id: string;
    description?: string;
    version?: string;
    /** 插件配置校验 schema（zod；D8：OpenClaw 用 TypeBox） */
    configSchema?: z.ZodTypeAny;
    /** 注册钩子：经 api 向宿主登记工具 */
    register(api: PwFlowsPluginApi): void;
}

/** 入口定义帮助函数：运行期恒等，仅做编译期类型约束（对齐 definePluginEntry）。 */
export function definePwFlowsPlugin(entry: PwFlowsPluginEntry): PwFlowsPluginEntry {
    return entry;
}
