/**
 * 测试前准备路线（单独运行壳）：逻辑在 pre-test-setup.route.ts。
 * 重跑前如需先删同名资源，跑 pre-test-setup-cleanup.spec.ts。
 */
import { test } from '../../fixtures';
import { runPreTestSetupRoute } from './pre-test-setup.route';

test('测试前准备路线：登录 → 建应用 → 建模板', async ({ page }) => {
    test.setTimeout(300_000);
    await runPreTestSetupRoute(page);
});
