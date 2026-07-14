/**
 * 基础访问控制流量触发子路线的收尾路线（纯函数）：
 * 确认已登录 → 关闭本路线固定规则（如存在，保留不删，供人工审查）。
 * 与 basic-access-control.route.ts 成对：删规则只在「新开始一个测试任务」时由
 * ops 层幂等删建承担；测试收尾一律只关不删。
 */
import type { Page } from '@playwright/test';
import { test } from '../../../fixtures';
import { ensureLoggedIn } from '../../../modules/_shared/auth';
import { openBasicAccessControlTab } from '../../../modules/access-control/access-control.ops';
import { PREPARED_TEMPLATE_NAME } from '../../pre-test/pre-test-setup.route';
import { AC_TRAFFIC_RULE } from './basic-access-control.route';

export async function runBasicAccessControlTrafficCleanupRoute(page: Page) {
    await test.step('确认已登录', async () => {
        await ensureLoggedIn(page);
    });

    await test.step(`关闭规则「${AC_TRAFFIC_RULE.name}」（如存在，保留不删）`, async () => {
        const acPage = await openBasicAccessControlTab(page, PREPARED_TEMPLATE_NAME);
        if (await acPage.ruleVisible(AC_TRAFFIC_RULE.name)) {
            await acPage.setEnable(AC_TRAFFIC_RULE.name, false);
        }
    });
}
