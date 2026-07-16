/**
 * Agent 公共入口：runAgent。
 * 负责加载 login.env、初始化 LLM、注册 ops 工具、组装图并启动。
 */
import * as path from 'path';
import type { Page } from '@playwright/test';
import type { LLMProvider } from './llm/provider';
import { ClaudeProvider } from './llm/claude.provider';
import { KimiProvider } from './llm/kimi.provider';
import { buildAgentGraph } from './graph';
import { buildPageCatalog } from './tools/page-catalog';
import { listTools, clearTools } from './tools/registry';
import { registerOpsTools } from './tools/ops.tools';
import { loadDotEnv, loadLoginEnv } from './utils/env';
import type { AgentState, LoginEnv, PageCatalogEntry } from './state';

export interface RunAgentOptions {
    goal: string;
    envPath?: string;
    env?: LoginEnv;
    page: Page;
    llm?: LLMProvider;
    /** 默认 'claude'；也可通过环境变量 AGENT_LLM_PROVIDER 覆盖 */
    llmProvider?: 'claude' | 'kimi';
    maxIterations?: number;
    availablePages?: PageCatalogEntry[];
    outputRoot?: string;
}

function createDefaultLLM(provider?: 'claude' | 'kimi'): LLMProvider {
    // 优先加载项目本地 LLM 配置文件 agent.env（不覆盖已有环境变量）
    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    const selected = provider ?? (process.env.AGENT_LLM_PROVIDER as 'claude' | 'kimi' | undefined) ?? 'kimi';
    if (selected === 'kimi') {
        return new KimiProvider();
    }
    return new ClaudeProvider();
}

export async function runAgent(options: RunAgentOptions): Promise<AgentState> {
    const env = options.envPath ? loadLoginEnv(options.envPath) : options.env;
    if (!env) {
        throw new Error('必须提供 envPath 或 env 之一');
    }
    const llm = options.llm ?? createDefaultLLM(options.llmProvider);
    clearTools();
    registerOpsTools();
    const availableOps = listTools().map((t) => ({ name: t.name, description: t.description }));

    const initialState: AgentState = {
        goal: options.goal,
        env,
        iteration: 0,
        maxIterations: options.maxIterations ?? 3,
        sitemap: [],
        availablePages: options.availablePages ?? buildPageCatalog(),
        availableOps,
        generatedPages: [],
        generatedRoutes: [],
        generatedSpecs: [],
        testResults: [],
        currentPlan: null,
        pendingFixes: [],
        finalReport: '',
    };

    const graph = buildAgentGraph();
    const finalState = await graph.invoke(initialState, {
        configurable: { page: options.page, llm, outputRoot: options.outputRoot },
    });
    return finalState as AgentState;
}
