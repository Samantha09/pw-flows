import type { AgentState } from '../../state';

/** route coder 可用资源映射。 */
export interface RouteCoderResourceMap {
    pages: { className: string; importPath: string }[];
    ops: { name: string; importPath: string }[];
}

/** 生成 route coder prompt，用于根据测试计划生成 route 和 spec 文件。 */
export function buildRouteCoderPrompt(
    state: AgentState,
    routeName: string,
    resources: RouteCoderResourceMap,
    repairContext?: string
): string {
    return `你是一名资深的 Playwright E2E 工程师。请根据下面的测试计划，生成一条可运行的 TypeScript route 文件和对应的 spec 文件。

测试目标：${state.goal}
${repairContext ? `\n${repairContext}\n` : ''}
测试计划（JSON）：
\`\`\`json
${JSON.stringify(state.currentPlan, null, 2)}
\`\`\`

可用 page 实体及其导入路径：
${resources.pages.map((p) => `- ${p.className}: \`${p.importPath}\``).join('\n') || '（无）'}

可用 ops 及其导入路径：
${resources.ops.map((o) => `- ${o.name}: \`${o.importPath}\``).join('\n') || '（无）'}

生成要求：
1. route 文件导出函数 \`export async function ${routeName}(page: Page)\`，内部用 \`test.step\` 包裹每个业务步骤。
2. route 文件顶部导入：\`import { test } from '../../../fixtures';\` 以及所有需要的 ops/page。
3. spec 文件使用同一个 fixtures 导入，并调用 \`${routeName}(page)\`。
4. 对 actor='ops' 的步骤，调用对应 op 函数：\`await opName(page, ...args)\`。
5. 对 actor='page' 的步骤，先 \`const pageObj = new ClassName(page);\` 再 \`await pageObj.action(...args)\`（如果同一 class 已实例化可复用）。
6. 对 actor='assertion' 的步骤，使用 \`expect(actual).matcher(expected)\`。
7. 对 actor='traffic' 的步骤，调用 \`sendTraffic(page, { type, ...args })\`，需从 \`../../modules/traffic/traffic.ops\` 导入。
8. 不要生成未在可用资源列表中出现的导入或调用。
9. 输出纯 JSON（不要 markdown 代码块），格式如下：
{
  "routeCode": "route 文件完整 TypeScript 代码",
  "specCode": "spec 文件完整 TypeScript 代码"
}
${repairContext ? '10. 这是「修复重生成」：必须整文件重生成并覆盖同名文件，不要只给 diff，不要改动导出函数名。\n' : ''}`;
}
