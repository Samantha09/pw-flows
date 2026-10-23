import type { DomInfo } from '../../utils/dom-extractor';
import { loadTargetConfig, menuTitle, menuParents } from '../../recorder/target-config';

/** 生成从 raw 录制产物生成 page entity 的 prompt。 */
export function buildEntityPrompt(
    dom: DomInfo,
    recordedScript: string,
    target: ReturnType<typeof loadTargetConfig>
): string {
    const { cfg, entityClassName } = target;
    const parents = menuParents(cfg);
    const parentsText = parents.length > 0 ? JSON.stringify(parents) : '[]';
    return `你是一名资深的 Playwright E2E 工程师。请根据下面的 DOM 快照和录制脚本，生成一个 TypeScript page entity 类。

要求：
- 导入：\`import { expect, type Page, type Locator } from '@playwright/test';\` 以及 \`import { clickMenuItemByText } from '../../../../agent/utils/menu';\`
- 类名应具有描述性并以 \`Page\` 结尾，例如 \`${entityClassName}\`。
- 构造函数：\`constructor(private readonly page: Page) {}\`
- 使用 getter 方法定义定位器，例如 \`get submitButton() { return this.page.locator(...); }\`
- 使用方法定义操作，例如 \`fillXxx\`、\`clickXxx\`、\`expectLoaded\`。
- **不允许使用 \`page.goto\` 直接跳转到目标页面**。必须提供 \`async navigateViaMenu(): Promise<void>\`，使用 \`clickMenuItemByText(this.page, '${menuTitle(cfg)}', ${parentsText})\` 进入页面。
- 选择器优先级：id > data-testid > aria-label > role+文本 > class，避免使用 XPath。
- 提供 \`expectLoaded()\` 方法，等待页面根定位器可见。
- 只输出 markdown \`\`\`typescript 代码块内的 TypeScript 代码。
- 只关注当前页面特有的内容区元素；不要包含全局侧边栏/导航菜单（DOM 中 \`isGlobalNav: true\` 的元素）。
- 如果 DOM 中提供了 \`tabs\` 数组，请为每个 Tab 生成独立的 getter/方法，使用 \`.ant-tabs-tabpane-active\` 作为当前激活面板的根。
- 录制脚本中实际执行过的点击/输入操作，对应元素必须生成方法（例如 \`clickAdvancedSearch()\`、\`fillKeyword(value)\`）。

DOM 快照（URL: ${dom.url}，标题: ${dom.title}）：
\`\`\`json
${JSON.stringify(dom, null, 2)}
\`\`\`

录制脚本（由 Agent 自动生成）：
\`\`\`typescript
${recordedScript}
\`\`\`
`;
}
