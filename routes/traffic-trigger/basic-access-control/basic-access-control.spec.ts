/**
 * 基础访问控制流量触发子路线（单独运行壳）。
 * 建规则（全接口阻断）→经代理发请求被 405→安全审计「全部」tab 断言阻断记录。
 * 收尾跑 basic-access-control-cleanup.spec.ts 删规则。
 */
import { test } from '../../../fixtures';
import { runBasicAccessControlTrafficRoute } from './basic-access-control.route';

test('流量触发子路线：基础访问控制（405 阻断→全部 tab 记录）', async ({ page }) => {
    test.setTimeout(300_000);
    await runBasicAccessControlTrafficRoute(page);
});
