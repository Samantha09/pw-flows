import type { DomInfo } from './dom-extractor';
import type { AgentState } from '../state';

export function buildPageMinerPrompt(dom: DomInfo): string {
    return `你是一名资深的 Playwright E2E 工程师。请根据下面的 DOM 摘要生成一个 TypeScript page entity 类。

要求：
- 导入：\`import { expect, type Page, type Locator } from '@playwright/test';\`
- 类名应具有描述性并以 \`Page\` 结尾。
- 构造函数：\`constructor(private readonly page: Page) {}\`
- 使用 getter 方法定义定位器，例如 \`get submitButton() { return this.page.locator(...); }\`
- 使用方法定义操作，例如 \`fillXxx\`、\`clickXxx\`、\`expectLoaded\`。
- 选择器优先级：id > data-testid > aria-label > role+文本 > class，避免使用 XPath。
- 提供 \`expectLoaded()\` 方法，等待页面根定位器可见。
- 只输出 markdown \`\`\`typescript 代码块内的 TypeScript 代码。
- **只关注当前页面特有的内容区元素；不要包含全局侧边栏/导航菜单（DOM 中 \`isGlobalNav: true\` 的元素）**。
- 如果 DOM 中提供了 \`tabs\` 数组，请为每个 Tab 生成独立的 getter/方法，使用 \`.ant-tabs-tabpane-active\` 作为当前激活面板的根，并为每个 Tab 下的按钮、输入框、表格、下拉框生成定位器。
- 参考成熟 page entity 的风格：
  - 用 \`pageRoot\` 定位页面根容器（如 \`.page-xxx\`）。
  - 表格相关：\`appDataTable\`、\`tableBody\`、\`rowByName(name: string)\`、\`appCardByName(name: string)\`。
  - 弹窗相关：\`addAppModal\`、\`modal\`、\`submitButton\`、\`deleteConfirmModal()\`。
  - Tab 相关：\`tabApp\`、\`activeListPane()\`、\`activeFormPane(modal: Locator)\`。

DOM 摘要（URL: ${dom.url}，标题: ${dom.title}）：
\`\`\`json
${JSON.stringify(dom, null, 2)}
\`\`\`
`;
}

function resourceList(items: { name: string; description: string }[]): string {
    return items.length === 0
        ? '（无）'
        : items.map((i) => `- ${i.name}: ${i.description}`).join('\n');
}

export function buildTestPlannerPrompt(state: AgentState): string {
    return `你是一名资深的 Playwright E2E 测试架构师。请根据用户目标和可用 page/ops 资源，生成一份结构化的测试计划（JSON）。

用户目标：${state.goal}

已知 page 实体（已有 page entity，需要在操作 UI 元素时优先使用）：
${resourceList(state.availablePages.map((p) => ({ name: p.className, description: `文件: ${p.filePath}${p.urlPattern ? ', URL 模式: ' + p.urlPattern.source : ''}` })))}

可用 ops（高阶业务操作，优先于 page 方法）：
${resourceList(state.availableOps)}

已探索站点地图（标题 -> URL，是否已有 page entity）：
${state.sitemap.map((p) => `- ${p.title}: ${p.url} (hasPageEntity=${p.hasPageEntity})`).join('\n') || '（无）'}

请返回符合以下 Schema 的 JSON 对象（不要 markdown，直接返回原始 JSON）：
{
  "steps": [
    {
      "actor": "ops" | "page" | "assertion" | "traffic",
      "target": "函数或类名，例如 addApp 或 LoginPage",
      "action": "函数或方法名，例如 handler 或 login",
      "args": { "key": "value" },
      "reason": "一句话说明为什么需要这一步"
    }
  ]
}

规则：
- actor='ops'：调用可用 op 函数；target 为 op 名称，action 通常为 'handler'（或实际导出的函数名），args 为函数参数。
- actor='page'：调用已知 page entity 的方法；target 为类名，action 为方法名，args 中不包含隐式的 page 构造函数参数。
- actor='assertion'：添加 expect 断言；target 为 'expect'，action 为 matcher 名称，args 包含实际值和期望值。
- actor='traffic'：调用 sendTraffic；target 为 'sendTraffic'，action 为 'handler'，args 包含流量类型和必要参数。
- 计划应最小但完整。
- 不要发明未在上面的资源列表中出现的资源。
`;
}

export function extractJson<T>(text: string): T {
    const trimmed = text.trim();
    const codeBlock = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    const jsonText = codeBlock ? codeBlock[1].trim() : trimmed;
    return JSON.parse(jsonText) as T;
}

export function extractCodeBlock(text: string): string {
    const trimmed = text.trim();
    const match = trimmed.match(/```(?:typescript|ts)?\s*([\s\S]*?)\s*```/);
    return match ? match[1].trim() : trimmed;
}

export function buildSitemapExplorerPrompt(dom: DomInfo): string {
    return `你正在探索一个 Web 应用的首页。请根据下面的 DOM 摘要，识别出主导航菜单或可进入的页面入口。

要求：
- 只返回 JSON 数组，格式：\`[{ "title": "菜单标题", "url": "链接地址" }]\`
- 如果某个入口没有链接地址，\`url\` 填空字符串。
- 忽略按钮、下拉选项、表格行等暂时不需要的交互元素。
- 不要 markdown 代码块，只返回原始 JSON。

DOM 摘要（URL: ${dom.url}, 标题: ${dom.title}）：
\`\`\`json
${JSON.stringify(dom, null, 2)}
\`\`\`
`;
}

export interface RouteCoderResourceMap {
    pages: { className: string; importPath: string }[];
    ops: { name: string; importPath: string }[];
}

export function buildRouteCoderPrompt(state: AgentState, routeName: string, resources: RouteCoderResourceMap): string {
    return `你是一名资深的 Playwright E2E 工程师。请根据下面的测试计划，生成一条可运行的 TypeScript route 文件和对应的 spec 文件。

测试目标：${state.goal}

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
`;
}
