/**
 * 流量控制子路线（纯函数，可组合）：策略为「延迟节流」（限流类型=延迟，请求间隔 10）。
 * 确认已登录 → 添加延迟节流规则（建好先关闭）
 * → 测试时才开启：确保模板启用 + 开规则 → 启停/告警验证
 * → 测试完毕（try/finally 强制）：关闭规则，规则保留不删。
 * 模板统一用主路线测试前准备创建的「AI安全网关自动化测试模板」，子路线不自建模板
 * （单跑本路线需先跑 pre-test-setup）。
 * 为什么只关不删：限流规则启用即对绑定应用生效，留「开启」残留会毒化代理流量；
 * 关闭后保留，既安全又便于人工查看。彻底删除由 network-traffic-cleanup.route.ts 成对承担。
 * 注意：模板为共享准备模板，本路线不关模板（后续流量触发路线还要用）。
 * 被 network-traffic.spec.ts（单独跑）与 access-control.spec.ts（总路线引用）共用。
 * 约定：子路线只确认登录态（未登录才补登录）。
 * 注意：本文件不含 test() 声明，故不被收集执行；引用方必须是 .spec.ts。
 */
import type { Page } from '@playwright/test';
import { test } from '../../fixtures';
import { ensureLoggedIn } from '../../modules/_shared/auth';
import { setTemplateEnabled } from '../../modules/strategy-template/template.ops';
import {
    addNetworkTrafficRule,
    openNetworkTrafficTab,
    setNetworkTrafficRuleAlarm,
    setNetworkTrafficRuleEnabled,
} from '../../modules/access-control/access-control.ops';
import { PREPARED_TEMPLATE_NAME } from '../pre-test/pre-test-setup.route';

/** 子路线固定资源（统一在主路线准备模板内完成，规则名固定便于清理路线定位） */
export const NETWORK_TRAFFIC_ROUTE_TEMPLATE = PREPARED_TEMPLATE_NAME;
export const NETWORK_TRAFFIC_ROUTE_RULE = {
    name: 'e2e_route_flow_rule',
    remark: '流量控制子路线规则（延迟节流）',
} as const;

export async function runNetworkTrafficRoute(page: Page) {
    await test.step('确认已登录', async () => {
        await ensureLoggedIn(page);
    });

    await test.step(`添加延迟节流规则「${NETWORK_TRAFFIC_ROUTE_RULE.name}」（建好先关闭）`, async () => {
        const acPage = await addNetworkTrafficRule(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, NETWORK_TRAFFIC_ROUTE_RULE);
        await acPage.expectRuleInTable(NETWORK_TRAFFIC_ROUTE_RULE.name);
        // 建好即关：策略只在测试窗口内开启
        await setNetworkTrafficRuleEnabled(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, NETWORK_TRAFFIC_ROUTE_RULE.name, false);
    });

    await test.step('开启模板+策略 → 验证启停/告警 → 完毕关闭策略', async () => {
        // 测试时才开启：先确保模板启用，再开规则
        await setTemplateEnabled(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, true);
        await setNetworkTrafficRuleEnabled(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, NETWORK_TRAFFIC_ROUTE_RULE.name, true);
        try {
            await setNetworkTrafficRuleEnabled(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, NETWORK_TRAFFIC_ROUTE_RULE.name, false);
            await setNetworkTrafficRuleEnabled(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, NETWORK_TRAFFIC_ROUTE_RULE.name, true);
            await setNetworkTrafficRuleAlarm(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, NETWORK_TRAFFIC_ROUTE_RULE.name, true);
            await setNetworkTrafficRuleAlarm(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, NETWORK_TRAFFIC_ROUTE_RULE.name, false);
        } finally {
            // 测试完毕必须关闭规则：即使中途断言失败，也不留「开启」的限流规则。
            // 注意：模板为共享准备模板，不关（后续流量触发路线还要用）。
            await setNetworkTrafficRuleEnabled(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE, NETWORK_TRAFFIC_ROUTE_RULE.name, false).catch((e) => {
                console.warn(`[network-traffic] 收尾关闭规则失败：${String(e).slice(0, 120)}`);
            });
        }
    });

    await test.step(`确认规则「${NETWORK_TRAFFIC_ROUTE_RULE.name}」保留（关闭状态，不删除）`, async () => {
        const acPage = await openNetworkTrafficTab(page, NETWORK_TRAFFIC_ROUTE_TEMPLATE);
        await acPage.expectRuleInTable(NETWORK_TRAFFIC_ROUTE_RULE.name);
    });
}
