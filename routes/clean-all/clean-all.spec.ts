/**
 * 全量清理路线（单独运行壳）：删除全部应用 + 全部策略模板（保留默认模板）。
 * ⚠️ 破坏性操作，按需手动触发：
 * BASE_URL=https://YOUR_HOST_IP:YOUR_PORT npx playwright test \
 *   -c recordings/playwright.recordings.config.ts -g "全量清理" --headed
 */
import { test } from '../../fixtures';
import { runCleanAllRoute } from './clean-all.route';

test('全量清理路线：删全部应用 + 删全部策略模板', async ({ page }) => {
    test.setTimeout(600_000);
    await runCleanAllRoute(page);
});
