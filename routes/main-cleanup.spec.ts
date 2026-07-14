/**
 * 主路线的收尾（单独运行壳）：逻辑在 main-cleanup.route.ts，只关不删。
 */
import { test } from '../fixtures';
import { runMainCleanupRoute } from './main-cleanup.route';

test('主路线收尾（只关不删）', async ({ page }) => {
    test.setTimeout(600_000);
    await runMainCleanupRoute(page);
});
