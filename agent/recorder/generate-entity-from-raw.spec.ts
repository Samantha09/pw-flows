/**
 * 从 raw 录制产物生成 page entity。
 * 读取上一步生成的 .dom.json 和 .rec.ts，调用 LLM 输出 TypeScript page entity。
 */
import * as fs from 'fs';
import * as path from 'path';
import { test } from '../../fixtures';
import { loadDotEnv } from '../utils/env';
import { KimiProvider } from '../llm/kimi.provider';
import { extractCodeBlock } from '../utils/prompts';
import type { DomInfo } from '../utils/dom-extractor';

function buildEntityPrompt(dom: DomInfo, recordedScript: string): string {
    return `你是一名资深的 Playwright E2E 工程师。请根据下面的 DOM 快照和录制脚本，生成一个 TypeScript page entity 类。

要求：
- 导入：\`import { expect, type Page, type Locator } from '@playwright/test';\` 以及 \`import { clickMenuItemByText } from '../../../../../agent/utils/menu';\`
- 类名应具有描述性并以 \`Page\` 结尾，例如 \`RealtimeProtectionRiskWarningPage\`。
- 构造函数：\`constructor(private readonly page: Page) {}\`
- 使用 getter 方法定义定位器，例如 \`get submitButton() { return this.page.locator(...); }\`
- 使用方法定义操作，例如 \`fillXxx\`、\`clickXxx\`、\`expectLoaded\`。
- **不允许使用 \`page.goto\` 直接跳转到目标页面**。必须提供 \`async navigateViaMenu(): Promise<void>\`，使用 \`clickMenuItemByText(this.page, '风险告警', ['实时防护'])\` 进入页面。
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

test('从 raw 录制生成风险告警 page entity', async () => {
    test.setTimeout(300_000);

    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    const llm = new KimiProvider();

    const rawDir = path.resolve(
        __dirname,
        '../../demo-apps/aisecgw-demo/generated/raw/realtime-protection'
    );
    const outputDir = path.resolve(
        __dirname,
        '../../demo-apps/aisecgw-demo/generated/pages/realtime-protection'
    );
    fs.mkdirSync(outputDir, { recursive: true });

    const domPath = path.join(rawDir, 'risk-warning.dom.json');
    const scriptPath = path.join(rawDir, 'risk-warning.rec.ts');
    if (!fs.existsSync(domPath) || !fs.existsSync(scriptPath)) {
        throw new Error('请先运行 explore-risk-warning.spec.ts 生成 raw 录制产物');
    }

    const dom = JSON.parse(fs.readFileSync(domPath, 'utf-8')) as DomInfo;
    const recordedScript = fs.readFileSync(scriptPath, 'utf-8');

    console.log('开始生成 page entity，DOM 元素数：', dom.elements.length);
    const prompt = buildEntityPrompt(dom, recordedScript);
    const rawCode = await llm.chat([{ role: 'user', content: prompt }], { maxTokens: 8192 });
    const code = extractCodeBlock(rawCode);

    const filePath = path.join(outputDir, 'risk-warning.page.ts');
    fs.writeFileSync(filePath, code);

    console.log('已生成 page entity：', filePath);
});
