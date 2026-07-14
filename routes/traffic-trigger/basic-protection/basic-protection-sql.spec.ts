/**
 * 基础防护 SQL 注入流量触发子路线（单独运行壳）。
 * 前置：pre-test 路线已建应用/模板（未建先跑 routes/pre-test/pre-test-setup.spec.ts）。
 */
import { test } from '../../../fixtures';
import { runBasicProtectionSqlRoute } from './basic-protection-sql.route';

test('流量触发子路线：基础防护 SQL 注入', async ({ page }) => {
    test.setTimeout(300_000);
    await runBasicProtectionSqlRoute(page);
});
