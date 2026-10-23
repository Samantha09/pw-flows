import type { DomInfo } from '../../utils/dom-extractor';

/** 生成 page miner prompt，用于根据 DOM 摘要生成 TypeScript page entity 类。 */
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
  - 表格行操作相关：**必须**为每行的操作列生成方法，例如 \`editLinkFor(name: string)\`、\`deleteLinkFor(name: string)\`、\`toggleSwitchFor(name: string)\`、\`moreActionsFor(name: string)\`，返回可点击的 \`Locator\`。
  - 弹窗相关：\`addAppModal\`、\`modal\`、\`submitButton\`、\`deleteConfirmModal()\`。
  - Tab 相关：\`tabApp\`、\`activeListPane()\`、\`activeFormPane(modal: Locator)\`。

DOM 摘要（URL: ${dom.url}，标题: ${dom.title}）：
\`\`\`json
${JSON.stringify(dom, null, 2)}
\`\`\`
`;
}
