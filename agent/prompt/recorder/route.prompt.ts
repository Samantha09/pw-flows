import { loadTargetConfig, menuPathText } from '../../recorder/target-config';

/** 生成从 page entity 和 config 生成 maf 风格 route 的 prompt。 */
export function buildRoutePrompt(
    entityCode: string,
    config: Record<string, unknown>,
    target: ReturnType<typeof loadTargetConfig>
): string {
    const { cfg, entityClassName, routeFunctionName } = target;
    const configJson = JSON.stringify(config, null, 2);
    return `你是一名资深的 Playwright E2E 工程师。请根据下面的 page entity 和 config JSON，生成一个 maf 风格的 route 文件。

要求：
- route 函数名必须是 \`${routeFunctionName}\`
- 导入 fixtures：\`import { test, expect } from '../../../../fixtures';\`
- 导入登录辅助：\`import { loadLoginEnv } from '../../../../agent/utils/env';\` 和 \`import { performLogin } from '../../../../agent/utils/login';\`
- 导入 page entity：\`import { ${entityClassName} } from '../../modules/${cfg.featureSlug}/${cfg.pageSlug}.page';\`
- 读取 config：\`path.resolve(__dirname, '../../config/${cfg.featureSlug}/${cfg.pageSlug}.config.json')\`
- 函数签名：\`export async function ${routeFunctionName}(page: Page): Promise<void>\`
- 必须包含步骤：登录 → 通过菜单进入「${menuPathText(cfg)}」→ expectLoaded → 主要业务动作
- 业务动作根据 page entity 中的方法和 config.actions 生成，用 test.step 包裹
- 对关键按钮/定位器用 expect(...).toBeVisible() 做冒烟断言
- 只输出 markdown \`\`\`typescript 代码块内的 TypeScript 代码

config JSON：
\`\`\`json
${configJson}
\`\`\`

page entity 源码：
\`\`\`typescript
${entityCode}
\`\`\`
`;
}
