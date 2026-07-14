/**
 * 基础访问控制子路线的残留清理（单独运行壳）：
 * 逻辑在 basic-access-control-cleanup.route.ts，总清理路线 access-control-cleanup.spec.ts 引用同一函数。
 */
import { test } from '../../fixtures';
import { runBasicAccessControlCleanupRoute } from './basic-access-control-cleanup.route';

test('基础访问控制子路线收尾：关闭规则（保留不删）', async ({ page }) => {
    test.setTimeout(120_000);
    await runBasicAccessControlCleanupRoute(page);
});
