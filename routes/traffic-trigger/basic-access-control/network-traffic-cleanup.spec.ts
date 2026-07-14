/**
 * 流量控制流量触发子路线的残留清理（单独运行壳）：
 * 逻辑在 network-traffic-cleanup.route.ts，主清理路线 main-cleanup.route.ts 引用同一函数。
 */
import { test } from '../../../fixtures';
import { runNetworkTrafficTrafficCleanupRoute } from './network-traffic-cleanup.route';

test('流量控制流量触发子路线收尾：关闭规则（保留不删）', async ({ page }) => {
    test.setTimeout(120_000);
    await runNetworkTrafficTrafficCleanupRoute(page);
});
