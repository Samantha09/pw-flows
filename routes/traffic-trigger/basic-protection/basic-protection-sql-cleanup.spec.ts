/**
 * 基础防护 SQL 注入流量触发子路线的残留清理（单独运行壳）。
 */
import { test } from '../../../fixtures';
import { runBasicProtectionSqlCleanupRoute } from './basic-protection-sql-cleanup.route';

test('流量触发子路线残留清理：关基础防护总开关', async ({ page }) => {
    test.setTimeout(120_000);
    await runBasicProtectionSqlCleanupRoute(page);
});
