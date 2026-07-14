/**
 * 基础访问控制流量触发子路线的残留清理（单独运行壳）。
 */
import { test } from '../../../fixtures';
import { runBasicAccessControlTrafficCleanupRoute } from './basic-access-control-cleanup.route';

test('流量触发子路线收尾：关闭基础访问控制规则（保留不删）', async ({ page }) => {
    test.setTimeout(120_000);
    await runBasicAccessControlTrafficCleanupRoute(page);
});
