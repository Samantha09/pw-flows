/**
 * 流量控制子路线（单独运行壳）：逻辑在 network-traffic.route.ts，
 * 总路线 access-control.spec.ts 引用同一函数，顺序只维护一份。
 */
import { test } from '../../fixtures';
import { runNetworkTrafficRoute } from './network-traffic.route';

test('流量控制子路线：延迟节流策略（测试时开启 → 完毕关闭规则，保留不删）', async ({ page }) => {
    test.setTimeout(300_000);
    await runNetworkTrafficRoute(page);
});
