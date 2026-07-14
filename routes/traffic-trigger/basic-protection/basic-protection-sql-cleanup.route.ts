/**
 * 基础防护 SQL 注入流量触发子路线的残留清理（纯函数）：
 * 确认已登录 → 关闭准备模板的基础防护总开关。与 basic-protection-sql.route.ts 成对。
 */
import type { Page } from '@playwright/test';
import { test } from '../../../fixtures';
import { ensureLoggedIn } from '../../../modules/_shared/auth';
import { disableBasicProtection } from '../../../modules/strategy-template/basic-protection.ops';
import { PREPARED_TEMPLATE_NAME } from '../../pre-test/pre-test-setup.route';

export async function runBasicProtectionSqlCleanupRoute(page: Page) {
    await test.step('确认已登录', async () => {
        await ensureLoggedIn(page);
    });

    await test.step(`关闭模板「${PREPARED_TEMPLATE_NAME}」基础防护总开关`, async () => {
        await disableBasicProtection(page, PREPARED_TEMPLATE_NAME);
    });
}
