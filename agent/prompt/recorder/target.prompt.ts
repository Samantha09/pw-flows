import type { DomInfo } from '../../utils/dom-extractor';
import { loadMinimalTargetFromEnv, menuPathText } from '../../recorder/target-config';

/** 生成从 DOM 快照自动生成 target 配置 JSON 的 prompt。 */
export function buildTargetPrompt(
    dom: DomInfo,
    recordedScript: string,
    minimal: ReturnType<typeof loadMinimalTargetFromEnv>
): string {
    const { cfg } = minimal;
    return `你是一名资深的 Web 应用分析工程师。请根据下面的 DOM 快照和录制脚本，生成 target 配置 JSON。

已知基础信息：
- pageTitle: ${cfg.pageTitle}
- menuPath: ${JSON.stringify(cfg.menuPath)}
- featureSlug: ${cfg.featureSlug}
- pageSlug: ${cfg.pageSlug}

DOM 快照（URL: ${dom.url}，标题: ${dom.title}）：
\`\`\`json
${JSON.stringify(dom, null, 2)}
\`\`\`

录制脚本：
\`\`\`typescript
${recordedScript}
\`\`\`

请只输出 markdown \`\`\`json 代码块内的 JSON 对象，格式如下：
{
  "pageTitle": "${cfg.pageTitle}",
  "menuPath": ${JSON.stringify(cfg.menuPath)},
  "featureSlug": "${cfg.featureSlug}",
  "pageSlug": "${cfg.pageSlug}",
  "tabs": {
    "top": ["外层Tab1", "外层Tab2"],
    "inner": ["内层Tab1", "内层Tab2"]
  },
  "search": {
    "condition": "录制脚本中实际选择的检索条件"
  },
  "actions": ["动作1", "动作2"],
  "notes": "关于页面结构的补充说明，例如 Tab 层级关系、弹窗/抽屉触发方式"
}

要求：
1. tabs.top 和 tabs.inner 从 DOM 中的 .ant-tabs-tab 元素文本提取，区分外层和内层；
2. search.condition 从录制脚本中实际选择的下拉项/输入内容提取，没有则省略 search 字段；
3. actions 列出录制脚本中实际执行的主要业务动作（切换Tab、选择检索条件、导出、下载、删除等）；
4. notes 用中文简要说明页面结构特点，例如「内层 Tab 仅在外层 XX 选中时出现」；
5. 不要添加 JSON 以外的任何文字说明。`;
}
