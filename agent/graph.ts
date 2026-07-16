/**
 * LangGraph 状态机组装。
 * Supervisor 负责路由：空站点地图 → SitemapExplorer；未知页面 → PageMiner；
 * 全部页面已知且无计划 → TestPlanner；有计划未生成代码 → RouteCoder。
 */
import { END, StateGraph } from '@langchain/langgraph';
import type { AgentState } from './state';
import { pageMinerNode } from './nodes/page-miner.node';
import { routeCoderNode } from './nodes/route-coder.node';
import { sitemapExplorerNode } from './nodes/sitemap-explorer.node';
import { supervisorNode, supervisorRouter } from './nodes/supervisor.node';
import { scoutRunnerNode } from './nodes/scout-runner.node';
import { testPlannerNode } from './nodes/test-planner.node';

const agentStateChannels = {
    goal: { value: (x: string, y?: string) => y ?? x },
    env: { value: (x: AgentState['env'], y?: AgentState['env']) => y ?? x },
    iteration: { value: (x: number, y?: number) => y ?? x, default: () => 0 },
    maxIterations: { value: (x: number, y?: number) => y ?? x, default: () => 3 },
    sitemap: { value: (x: AgentState['sitemap'], y?: AgentState['sitemap']) => y ?? x, default: () => [] },
    availablePages: { value: (x: AgentState['availablePages'], y?: AgentState['availablePages']) => y ?? x, default: () => [] },
    availableOps: { value: (x: AgentState['availableOps'], y?: AgentState['availableOps']) => y ?? x, default: () => [] },
    generatedPages: { value: (x: AgentState['generatedPages'], y?: AgentState['generatedPages']) => y ?? x, default: () => [] },
    generatedRoutes: { value: (x: AgentState['generatedRoutes'], y?: AgentState['generatedRoutes']) => y ?? x, default: () => [] },
    generatedSpecs: { value: (x: AgentState['generatedSpecs'], y?: AgentState['generatedSpecs']) => y ?? x, default: () => [] },
    testResults: { value: (x: AgentState['testResults'], y?: AgentState['testResults']) => y ?? x, default: () => [] },
    currentPlan: { value: (x: AgentState['currentPlan'], y?: AgentState['currentPlan']) => y ?? x, default: () => null },
    pendingFixes: { value: (x: AgentState['pendingFixes'], y?: AgentState['pendingFixes']) => y ?? x, default: () => [] },
    finalReport: { value: (x: string, y?: string) => y ?? x, default: () => '' },
    scoutRun: { value: (x: boolean | undefined, y?: boolean | undefined) => y ?? x, default: () => false },
    scoutData: { value: (x: Record<string, string> | undefined, y?: Record<string, string> | undefined) => y ?? x, default: () => ({}) },
};

export function buildAgentGraph() {
    return new StateGraph<AgentState>({ channels: agentStateChannels })
        .addNode('Supervisor', supervisorNode)
        .addNode('SitemapExplorer', sitemapExplorerNode)
        .addNode('ScoutRunner', scoutRunnerNode)
        .addNode('PageMiner', pageMinerNode)
        .addNode('TestPlanner', testPlannerNode)
        .addNode('RouteCoder', routeCoderNode)
        .addConditionalEdges('Supervisor', supervisorRouter, {
            SitemapExplorer: 'SitemapExplorer',
            ScoutRunner: 'ScoutRunner',
            PageMiner: 'PageMiner',
            TestPlanner: 'TestPlanner',
            RouteCoder: 'RouteCoder',
            [END]: END,
        })
        .addEdge('SitemapExplorer', 'Supervisor')
        .addEdge('ScoutRunner', 'Supervisor')
        .addEdge('PageMiner', 'Supervisor')
        .addEdge('TestPlanner', 'RouteCoder')
        .addEdge('RouteCoder', 'Supervisor')
        .setEntryPoint('Supervisor')
        .compile();
}
