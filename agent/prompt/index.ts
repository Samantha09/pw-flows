// 节点 prompt
export { buildPageMinerPrompt } from './nodes/page-miner.prompt';
export { buildTestPlannerPrompt } from './nodes/test-planner.prompt';
export { buildSitemapExplorerPrompt } from './nodes/sitemap-explorer.prompt';
export { buildRouteCoderPrompt, type RouteCoderResourceMap } from './nodes/route-coder.prompt';

// Recorder prompt
export { buildEntityPrompt } from './recorder/entity.prompt';
export { buildSpecPrompt } from './recorder/spec.prompt';
export { buildRoutePrompt } from './recorder/route.prompt';
export { buildTargetPrompt } from './recorder/target.prompt';

// Action prompt
export { buildActionPrompt } from './action/action.prompt';
export { buildPlanPrompt } from './action/plan.prompt';

// 测试数据 prompt
export { buildInputValuePrompt, type InputContext } from './input-value.prompt';

// scan-ops prompt
export { buildScanOpsPrompt } from './scan-ops/scan-ops.prompt';

// diagnose prompt
export { DIAGNOSE_SYSTEM_PROMPT } from './diagnose/diagnose.prompt';
