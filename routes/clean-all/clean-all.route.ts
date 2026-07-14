/**
 * 全量清理路线（主路线，纯函数）：登录 → 删除全部应用 → 删除全部策略模板（保留默认模板）。
 * 用途：环境重置。独立运行，不并入主路线（破坏性操作，按需手动触发）。
 */
import type { Page } from '@playwright/test';
import { test } from '../../fixtures';
import { login } from '../../modules/_shared/auth';
import { deleteAllApps } from '../../modules/application/app.ops';
import { deleteAllTemplates } from '../../modules/strategy-template/template.ops';

export async function runCleanAllRoute(page: Page) {
    await test.step('登录', async () => {
        await login(page);
    });

    await test.step('删除全部应用', async () => {
        await deleteAllApps(page);
    });

    await test.step('删除全部策略模板（保留默认模板）', async () => {
        await deleteAllTemplates(page);
    });
}
