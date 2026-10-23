import type { DomInfo } from '../../utils/dom-extractor';

/** 生成站点地图探索 prompt，用于识别首页主导航菜单或可进入的页面入口。 */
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
