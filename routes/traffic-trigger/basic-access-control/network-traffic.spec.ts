/**
 * 流量控制流量触发子路线（单独运行壳）：逻辑在 network-traffic.route.ts，
 * 主路线 main.route.ts 引用同一函数，顺序只维护一份。
 * 前置：需先跑过 pre-test-setup（建应用+模板）；本路线自愈模板/绑定/启用。
 */
import { test } from '../../../fixtures';
import { runNetworkTrafficTrafficRoute } from './network-traffic.route';

test('流量控制流量触发子路线：延迟节流 → 突发限流 → 审计记录 → 关规则', async ({ page }) => {
    test.setTimeout(420_000);
    await runNetworkTrafficTrafficRoute(page);
});
