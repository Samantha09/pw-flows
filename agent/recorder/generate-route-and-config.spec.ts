/**
 * 从已生成的 page entity 生成 maf 风格的 config module、route 和 spec。
 * 产物放在 AGENT_DEMO_ROOT/{config,routes}/<featureSlug>/ 下。
 */
import * as fs from 'fs';
import * as path from 'path';
import { test } from '../../fixtures';
import { loadDotEnv } from '../utils/env';
import { HumanMessage } from '@langchain/core/messages';
import { createChatModel } from '../llm/chat-model';
import { extractCodeBlock } from '../utils/prompts';
import { buildRoutePrompt } from '../prompt/recorder/route.prompt';
import { loadTargetConfig, menuPathText } from './target-config';

// buildRoutePrompt 已迁移到 agent/prompt/recorder/route.prompt.ts

test('生成目标页面的 config module 和 route', async () => {
    test.setTimeout(300_000);

    loadDotEnv(path.resolve(process.cwd(), 'agent.env'));
    const llm = createChatModel(undefined, 100000);
    const target = loadTargetConfig();
    const { cfg, paths, routeFunctionName } = target;

    if (!fs.existsSync(paths.entityFile)) {
        throw new Error(`请先生成 ${paths.entityFile}`);
    }

    const entityCode = fs.readFileSync(paths.entityFile, 'utf-8');

    fs.mkdirSync(paths.configDir, { recursive: true });
    fs.mkdirSync(paths.routesDir, { recursive: true });

    // 1. 生成 config JSON
    const config = {
        pageTitle: cfg.pageTitle,
        menuPath: cfg.menuPath,
        tabs: cfg.tabs,
        search: cfg.search,
        actions: cfg.actions,
    };
    fs.writeFileSync(paths.configFile, JSON.stringify(config, null, 2));

    // 2. 生成 route（LLM 驱动）
    console.log('开始生成 route，route 函数名：', routeFunctionName);
    const routePrompt = buildRoutePrompt(entityCode, config, target);
    const rawRouteCode = String((await llm.invoke([new HumanMessage(routePrompt)])).text);
    const routeCode = extractCodeBlock(rawRouteCode);
    fs.writeFileSync(paths.routeFile, routeCode);

    // 3. 生成 spec wrapper（确定性模板）
    const specCode = `import { test } from '../../../../fixtures';
import { ${routeFunctionName} } from './${cfg.pageSlug}.route';

test('${cfg.pageTitle} route 冒烟测试', async ({ page }) => {
    test.setTimeout(120_000);
    await ${routeFunctionName}(page);
});
`;
    fs.writeFileSync(paths.routeSpecFile, specCode);

    console.log('已生成 config：', paths.configFile);
    console.log('已生成 route：', paths.routeFile);
    console.log('已生成 spec：', paths.routeSpecFile);
});
