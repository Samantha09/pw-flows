/**
 * 测试前准备路线的收尾（单独运行壳）：逻辑在 pre-test-setup-cleanup.route.ts，只关不删。
 */
import { test } from '../../fixtures';
import { runPreTestSetupCleanupRoute } from './pre-test-setup-cleanup.route';

test('测试前准备路线收尾：关应用防护 → 关模板（保留不删）', async ({ page }) => {
    test.setTimeout(300_000);
    await runPreTestSetupCleanupRoute(page);
});
