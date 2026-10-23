/**
 * 对话图入口：组装 supervisor 顶层图（supervisor + explore/plan/run 三个子 Agent）。
 * 保留 buildChatGraph 函数名，REPL / runner 接线不动；实现位于 agents/supervisor.ts。
 */
export { buildAgentGraph as buildChatGraph } from './agents/supervisor';
export type { BuildAgentGraphDeps as BuildChatGraphOptions } from './agents/supervisor';
