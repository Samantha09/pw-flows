/**
 * 从已生成的 page entity 生成可运行的 Playwright spec。
 * 这条 spec 用于冒烟测试「实时防护 → 风险告警」页面。
 */
import * as fs from 'fs';
import * as path from 'path';
import { test } from '../../fixtures';
import { loadDotEnv } from '../utils/env';
import { KimiProvider } from '../llm/kimi.provider';
import { extractCodeBlock } from '../utils/prompts';

function buildSpecPrompt(pageEntityCode: string, entityClassName: string): string {
    return `你是一名资深的 Playwright E2E 测试工程师。请根据下面的 page entity 生成一个可运行的 Playwright Test spec 文件。

目标：对「实时防护 → 风险告警」页面做冒烟测试，验证页面加载、Tab 切换、检索条件、按钮存在等。

文件路径上下文：
- spec 文件将位于 \`demo-apps/aisecgw-demo/generated/specs/realtime-protection/risk-warning.spec.ts\`
- 因此导入 fixtures：\`import { test, expect } from '../../../../../fixtures';\`
- 导入 page entity：\`import { ${entityClassName} } from '../../pages/realtime-protection/risk-warning.page';\`（注意不带 .ts 扩展名）
- 导入登录辅助：\`import { loadLoginEnv } from '../../../../../agent/utils/env';\` 和 \`import { performLogin } from '../../../../../agent/utils/login';\`

生成要求：
1. 使用 \`test('风险告警页面冒烟测试', async ({ page }) => { ... })\`。
2. 用 \`test.setTimeout(120_000);\` 设置用例超时。
3. 用 \`test.step\` 包裹主要步骤：登录、进入风险告警页、切换 Tab、使用检索、验证按钮。
4. 登录逻辑：\`const env = loadLoginEnv(path.resolve(process.cwd(), 'login.env')); await page.goto(env.baseUrl); await performLogin(page, env);\`
5. 进入页面：\`const pageObj = new ${entityClassName}(page); await pageObj.navigateViaMenu(); await pageObj.expectLoaded();\`（**不要调用 goto()**，必须通过菜单点击进入）。
6. 切换 Tab：页面存在嵌套 Tab，外层为「异常行为告警」「API合规性告警」；内层「告警列表」「忽略记录」「威胁IP」只在外层「异常行为告警」选中时出现。生成代码时要注意这一层级关系，不要直接在所有外层状态下去点内层 Tab。
7. 检索操作：调用 \`fillKeyword('test')\` 和 \`clickQuery()\`。
8. 额外点击：调用 \`clickAdvancedSearch()\` 或 \`clickCommonSearchConditions()\`。
9. 不需要断言表格数据，只需验证关键定位器可见或操作可点击。
10. 只输出 markdown \`\`\`typescript 代码块内的 TypeScript 代码。

page entity 源码：
\`\`\`typescript
${pageEntityCode}
\`\`\`
`;
}

test('从 page entity 生成风险告警 spec', async () => {
    test.setTimeout(300_000);

    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    const llm = new KimiProvider();

    const pagesDir = path.resolve(
        __dirname,
        '../../demo-apps/aisecgw-demo/generated/pages/realtime-protection'
    );
    const outputDir = path.resolve(
        __dirname,
        '../../demo-apps/aisecgw-demo/generated/specs/realtime-protection'
    );
    fs.mkdirSync(outputDir, { recursive: true });

    const entityPath = path.join(pagesDir, 'risk-warning.page.ts');
    if (!fs.existsSync(entityPath)) {
        throw new Error('请先生成 risk-warning.page.ts');
    }

    const pageEntityCode = fs.readFileSync(entityPath, 'utf-8');
    const entityClassNameMatch = pageEntityCode.match(/export class (\w+)/);
    const entityClassName = entityClassNameMatch?.[1] ?? 'RealtimeProtectionRiskWarningPage';

    console.log('开始生成 spec，page entity 类名：', entityClassName);
    const prompt = buildSpecPrompt(pageEntityCode, entityClassName);
    const rawCode = await llm.chat([{ role: 'user', content: prompt }], { maxTokens: 8192 });
    const code = extractCodeBlock(rawCode);

    const filePath = path.join(outputDir, 'risk-warning.spec.ts');
    fs.writeFileSync(filePath, code);

    console.log('已生成 spec：', filePath);
});
