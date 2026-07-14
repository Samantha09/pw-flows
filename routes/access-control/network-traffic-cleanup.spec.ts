/**
 * 流量控制子路线的残留清理（单独运行壳）：
 * 逻辑在 network-traffic-cleanup.route.ts，总清理路线 access-control-cleanup.spec.ts 引用同一函数。
 */
import { test } from '../../fixtures';
import { runNetworkTrafficCleanupRoute } from './network-traffic-cleanup.route';

test('流量控制子路线收尾：关闭规则（保留不删）', async ({ page }) => {
    test.setTimeout(120_000);
    await runNetworkTrafficCleanupRoute(page);
});
