/**
 * 基础访问控制子路线（单独运行壳）：逻辑在 basic-access-control.route.ts，
 * 总路线 access-control.spec.ts 引用同一函数，顺序只维护一份。
 */
import { test } from '../../fixtures';
import { runBasicAccessControlRoute } from './basic-access-control.route';

test('基础访问控制子路线：添加 → 启停 → 告警 → 关闭（保留不删）', async ({ page }) => {
    test.setTimeout(300_000);
    await runBasicAccessControlRoute(page);
});
