/**
 * 主路线（单独运行壳）：逻辑在 main.route.ts。
 * 重跑前先跑 main-cleanup.spec.ts 清掉固定名资源。
 */
import { test } from '../fixtures';
import { runMainRoute } from './main.route';

test('主路线：登录 → 测试前准备 → 各模块子路线', async ({ page }) => {
    test.setTimeout(600_000);
    await runMainRoute(page);
});
