/**
 * 流量控制子路线的收尾路线（纯函数，可组合）：
 * 确认已登录 → 关闭子路线规则（如存在，保留不删，供人工审查）。
 * 与 network-traffic.route.ts 成对：删规则只在「新开始一个测试任务」时由
 * ops 层幂等删建承担；测试收尾一律只关不删。
 * 约定：子清理路线只确认登录态（未登录才补登录）。
 * 注意：本文件不含 test() 声明，故不被收集执行；引用方必须是 .spec.ts。
 */
import type { Page } from '@playwright/test';
import { test } from '../../fixtures';
import { ensureLoggedIn } from '../../modules/_shared/auth';
import { openNetworkTrafficTab } from '../../modules/access-control/access-control.ops';
import { NETWORK_TRAFFIC_ROUTE_RULE, NETWORK_TRAFFIC_ROUTE_TEMPLATE } from './network-traffic.route';

export async function runNetworkTrafficCleanupRoute(page: Page) {
    await test.step('确认已登录', async () => {
        await ensureLoggedIn(page);
    });

    await test.step(`关闭残留规则「${NETWORK_TRAFFIC_ROUTE_RULE.name}」（如存在，保留不删）`, async () => {
        const acPage = await openNetworkTrafficTab(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE);
        if (await acPage.ruleVisible(NETWORK_TRAFFIC_ROUTE_RULE.name)) {
            await acPage.setEnable(NETWORK_TRAFFIC_ROUTE_RULE.name, false);
        }
    });
}
