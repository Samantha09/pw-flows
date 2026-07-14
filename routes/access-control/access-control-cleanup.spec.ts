/**
 * 访问控制总收尾路线（主路线）：登录 → 按子 tab 顺序引用各子收尾路线（只关不删）。
 * 与 access-control.spec.ts 成对。
 * 当前：基础访问控制 → 流量控制；后续补 黑名单 后加一个 step。
 */
import { test } from '../../fixtures';
import { login } from '../../modules/_shared/auth';
import { runBasicAccessControlCleanupRoute } from './basic-access-control-cleanup.route';
import { runNetworkTrafficCleanupRoute } from './network-traffic-cleanup.route';

test('访问控制总收尾路线', async ({ page }) => {
    test.setTimeout(300_000);

    await test.step('登录', async () => {
        await login(page);
    });

    await test.step('基础访问控制子路线收尾（关闭规则）', async () => {
        await runBasicAccessControlCleanupRoute(page);
    });

    await test.step('流量控制子路线收尾（关闭规则）', async () => {
        await runNetworkTrafficCleanupRoute(page);
    });

    // TODO: 黑名单子路线收尾
});
