/**
 * 测试前准备路线的收尾路线（主清理路线，纯函数）：
 * 登录 → 关闭应用「AI安全网关自动化测试应用」防护 → 关闭策略模板「AI安全网关自动化测试模板」。
 * 与 pre-test-setup.route.ts 成对：测试收尾只关不删，应用/模板保留供人工审查
 * （删应用会搞死 53.199 代理端口；删除只在新开始一个测试任务时由准备路线按需承担）。
 */
import type { Page } from '@playwright/test';
import { test } from '../../fixtures';
import { login } from '../../modules/_shared/auth';
import { appCardExists, setAppProtectionEnabled } from '../../modules/application/app.ops';
import {
    gotoTemplateList,
    searchTemplateByName,
    setTemplateEnabled,
    templateHasRow,
} from '../../modules/strategy-template/template.ops';
import { PREPARED_APP_NAME, PREPARED_TEMPLATE_NAME } from './pre-test-setup.route';

export async function runPreTestSetupCleanupRoute(page: Page) {
    await test.step('登录', async () => {
        await login(page);
    });

    await test.step(`关闭应用「${PREPARED_APP_NAME}」防护（如存在，保留不删）`, async () => {
        if (await appCardExists(page, PREPARED_APP_NAME)) {
            await setAppProtectionEnabled(page, PREPARED_APP_NAME, false);
        }
    });

    await test.step(`关闭策略模板「${PREPARED_TEMPLATE_NAME}」（如存在，保留不删）`, async () => {
        await gotoTemplateList(page);
        await searchTemplateByName(page, PREPARED_TEMPLATE_NAME);
        if (await templateHasRow(page, PREPARED_TEMPLATE_NAME)) {
            await setTemplateEnabled(page, PREPARED_TEMPLATE_NAME, false);
        }
    });
}
