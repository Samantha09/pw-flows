import { loadTargetConfig, menuPathText } from '../../recorder/target-config';

/** 生成从 page entity 生成 spec 的 prompt。 */
export function buildSpecPrompt(
    pageEntityCode: string,
    target: ReturnType<typeof loadTargetConfig>
): string {
    const { cfg, entityClassName } = target;
    const tabsDesc = cfg.tabs
        ? `页面存在嵌套 Tab，外层为「${cfg.tabs.top?.join('」「') ?? ''}」；内层「${cfg.tabs.inner?.join('」「') ?? ''}」只在外层选中时出现。生成代码时要注意这一层级关系。`
        : '如页面存在 Tab，生成代码时要注意 Tab 层级关系。';
    const searchDesc = cfg.search
        ? `检索操作：调用与检索条件「${JSON.stringify(cfg.search)}」相关的方法。`
        : '检索操作：根据 page entity 中的检索/输入方法生成调用。';
    const actionsDesc = cfg.actions && cfg.actions.length > 0
        ? `主要业务动作包括：${cfg.actions.join('、')}。`
        : '根据 page entity 中的方法生成主要业务动作调用。';
    const notes = cfg.notes ? `补充说明：${cfg.notes}` : '';

    return `你是一名资深的 Playwright E2E 测试工程师。请根据下面的 page entity 生成一个可运行的 Playwright Test spec 文件。

目标：对「${menuPathText(cfg)}」页面做冒烟测试，验证页面加载、Tab 切换、检索条件、按钮存在等。

文件路径上下文：
- spec 文件将位于 \`${target.paths.entitySpecFile}\`
- 因此导入 fixtures：\`import { test, expect } from '../../../../fixtures';\`
- 导入 page entity：\`import { ${entityClassName} } from './${cfg.pageSlug}.page';\`
- 导入登录辅助：\`import { loadLoginEnv } from '../../../../agent/utils/env';\` 和 \`import { performLogin } from '../../../../agent/utils/login';\`

生成要求：
1. 使用 \`test('${cfg.pageTitle}页面冒烟测试', async ({ page }) => { ... })\`。
2. 用 \`test.setTimeout(120_000);\` 设置用例超时。
3. 用 \`test.step\` 包裹主要步骤：登录、进入${cfg.pageTitle}页、切换 Tab、使用检索、验证按钮。
4. 登录逻辑：\`const env = loadLoginEnv(path.resolve(process.cwd(), 'login.env')); await page.goto(env.baseUrl); await performLogin(page, env);\`
5. 进入页面：\`const pageObj = new ${entityClassName}(page); await pageObj.navigateViaMenu(); await pageObj.expectLoaded();\`（**不要调用 goto()**，必须通过菜单点击进入）。
6. ${tabsDesc}
7. ${searchDesc}
8. ${actionsDesc}
9. 不需要断言表格数据，只需验证关键定位器可见或操作可点击。
10. 只输出 markdown \`\`\`typescript 代码块内的 TypeScript 代码。
${notes}

page entity 源码：
\`\`\`typescript
${pageEntityCode}
\`\`\`
`;
}
