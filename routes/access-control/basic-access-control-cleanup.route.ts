/**
 * 基础访问控制子路线的收尾路线（纯函数，可组合）：
 * 确认已登录 → 关闭子路线规则（如存在，保留不删，供人工审查）。
 * 与 basic-access-control.route.ts 成对：删规则只在「新开始一个测试任务」时由
 * ops 层幂等删建承担；测试收尾一律只关不删。
 * 约定：子清理路线只确认登录态（未登录才补登录）。
 * 注意：本文件不含 test() 声明，故不被收集执行；引用方必须是 .spec.ts。
 */
import type { Page } from '@playwright/test';
import { test } from '../../fixtures';
import { ensureLoggedIn } from '../../modules/_shared/auth';
import { openBasicAccessControlTab } from '../../modules/access-control/access-control.ops';
import { BASIC_AC_ROUTE_RULE, BASIC_AC_ROUTE_TEMPLATE } from './basic-access-control.route';

export async function runBasicAccessControlCleanupRoute(page: Page) {
    await test.step('确认已登录', async () => {
        await ensureLoggedIn(page);
    });

    await test.step(`关闭残留规则「${BASIC_AC_ROUTE_RULE.name}」（如存在，保留不删）`, async () => {
        const acPage = await openBasicAccessControlTab(page, BASIC_AC_ROUTE_TEMPLATE);
        if (await acPage.ruleVisible(BASIC_AC_ROUTE_RULE.name)) {
            await acPage.setEnable(BASIC_AC_ROUTE_RULE.name, false);
        }
    });
}
