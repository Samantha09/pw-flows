/**
 * 主路线的收尾路线（纯函数，可组合）：
 * 登录 → 各模块子收尾（关规则）→ 测试前准备收尾（关应用防护 → 关模板）。
 * 与 main.route.ts 成对：测试收尾只关不删，规则/应用/模板保留供人工审查；
 * 删除只在「新开始一个测试任务」时由 ops 层幂等删建承担。
 */
import type { Page } from '@playwright/test';
import { test } from '../fixtures';
import { login } from '../modules/_shared/auth';
import { runPreTestSetupCleanupRoute } from './pre-test/pre-test-setup-cleanup.route';
import { runBasicAccessControlCleanupRoute } from './access-control/basic-access-control-cleanup.route';
import { runNetworkTrafficCleanupRoute } from './access-control/network-traffic-cleanup.route';
import { runBasicAccessControlTrafficCleanupRoute } from './traffic-trigger/basic-access-control/basic-access-control-cleanup.route';
import { runNetworkTrafficTrafficCleanupRoute } from './traffic-trigger/basic-access-control/network-traffic-cleanup.route';

export async function runMainCleanupRoute(page: Page) {
    await test.step('登录', async () => {
        await login(page);
    });

    await test.step('流量触发：关闭基础访问控制规则', async () => {
        await runBasicAccessControlTrafficCleanupRoute(page);
    });

    await test.step('流量触发：关闭流量控制规则', async () => {
        await runNetworkTrafficTrafficCleanupRoute(page);
    });

    await test.step('访问控制：关闭基础访问控制子路线规则', async () => {
        await runBasicAccessControlCleanupRoute(page);
    });

    await test.step('访问控制：关闭流量控制子路线规则', async () => {
        await runNetworkTrafficCleanupRoute(page);
    });

    await test.step('测试前准备收尾（关应用防护 → 关模板，保留不删）', async () => {
        await runPreTestSetupCleanupRoute(page);
    });
}
