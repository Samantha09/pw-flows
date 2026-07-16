import { END } from '@langchain/langgraph';
import type { AgentState } from '../state';

export function supervisorNode(state: AgentState): Partial<AgentState> {
    return { iteration: state.iteration + 1 };
}

export function supervisorRouter(
    state: AgentState
): 'SitemapExplorer' | 'ScoutRunner' | 'PageMiner' | 'TestPlanner' | 'RouteCoder' | typeof END {
    if (state.iteration > state.maxIterations) {
        return END;
    }
    if (!state.sitemap || state.sitemap.length === 0) {
        return 'SitemapExplorer';
    }
    // 有未生成 page entity 的页面时，先执行一次 ScoutRunner 批量侦察，再交给 PageMiner。
    if (!state.scoutRun && state.sitemap.some((p) => !p.hasPageEntity)) {
        return 'ScoutRunner';
    }
    if (state.sitemap.some((p) => !p.hasPageEntity)) {
        return 'PageMiner';
    }
    if (!state.currentPlan) {
        return 'TestPlanner';
    }
    if (state.generatedRoutes.length === 0) {
        return 'RouteCoder';
    }
    return END;
}
