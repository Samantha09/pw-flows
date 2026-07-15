import { END } from '@langchain/langgraph';
import type { AgentState } from '../state';

export function supervisorNode(state: AgentState): Partial<AgentState> {
    return { iteration: state.iteration + 1 };
}

export function supervisorRouter(
    state: AgentState
): 'SitemapExplorer' | 'PageMiner' | typeof END {
    if (state.iteration > state.maxIterations) {
        return END;
    }
    if (!state.sitemap || state.sitemap.length === 0) {
        return 'SitemapExplorer';
    }
    if (state.sitemap.some((p) => !p.hasPageEntity)) {
        return 'PageMiner';
    }
    return END;
}
