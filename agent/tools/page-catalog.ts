/**
 * 已知 page entity 目录。
 * 从 agent.config.json 中读取已有人工编写的 page 类，供 Agent 在生成计划时复用。
 */
import { loadAgentConfig, type AgentConfig } from '../config/agent-config';
import type { PageCatalogEntry } from '../state';

/**
 * 构建页面目录。
 * 若传入配置则直接使用；否则从 agent.config.json 加载。
 */
export function buildPageCatalog(config?: AgentConfig): PageCatalogEntry[] {
    const cfg = config ?? loadAgentConfig();
    return (cfg.pageCatalog ?? []).map((entry) => ({
        ...entry,
        urlPattern: new RegExp(entry.urlPattern),
    }));
}
