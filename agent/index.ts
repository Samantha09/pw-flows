import type { Page } from '@playwright/test';
import type { LLMProvider } from './llm/provider';
import { ClaudeProvider } from './llm/claude.provider';
import { buildAgentGraph } from './graph';
import { buildPageCatalog } from './tools/page-catalog';
import { listTools, clearTools } from './tools/registry';
import { registerOpsTools } from './tools/ops.tools';
import { loadLoginEnv } from './utils/env';
import type { AgentState, LoginEnv, PageCatalogEntry } from './state';

export interface RunAgentOptions {
    goal: string;
    envPath?: string;
    env?: LoginEnv;
    page: Page;
    llm?: LLMProvider;
    maxIterations?: number;
    availablePages?: PageCatalogEntry[];
}

export async function runAgent(options: RunAgentOptions): Promise<AgentState> {
    const env = options.envPath ? loadLoginEnv(options.envPath) : options.env;
    if (!env) {
        throw new Error('Either envPath or env must be provided');
    }
    const llm = options.llm ?? new ClaudeProvider();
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
        configurable: { page: options.page, llm },
    });
    return finalState as AgentState;
}
