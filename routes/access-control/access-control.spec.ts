/**
 * 访问控制总路线：按子 tab 顺序引用各子路线。
 * 当前：基础访问控制 → 流量控制；后续补 黑名单 子路线后加一个 step。
 * 子路线逻辑在各 *.route.ts 纯函数里，总路线只负责编排顺序。
 */
import { test } from '../../fixtures';
import { runBasicAccessControlRoute } from './basic-access-control.route';
import { runNetworkTrafficRoute } from './network-traffic.route';

test('访问控制总路线', async ({ page }) => {
    test.setTimeout(600_000);

    await test.step('基础访问控制子路线', async () => {
        await runBasicAccessControlRoute(page);
    });

    await test.step('流量控制子路线（延迟节流）', async () => {
        await runNetworkTrafficRoute(page);
    });

    // TODO: 黑名单子路线（raw/ops 补齐后接 runBlackRoute）
});
