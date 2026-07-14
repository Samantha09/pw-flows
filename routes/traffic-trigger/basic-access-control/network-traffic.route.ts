/**
 * 流量触发子路线：流量控制（延迟节流，纯函数，可组合）。
 * 确认已登录 → 确保准备模板/应用绑定且模板启用 → 添加延迟节流规则 + 启用 + 告警开
 * → 经应用代理「访问速率测试」页发一批突发流量（实测触发入口，见 raw/traffic-trigger/network-traffic.rec.ts）
 * → 安全审计「全部」tab 断言限流类记录 → finally 关闭规则（保留不删；共享准备模板不能关）。
 * 延迟节流（限流类型=延迟，请求间隔=10）生效时，突发请求被限流，
 * 命中记录按措施（限流/阻断/拒绝/拦截）或风险等级（高/中风险）判定（FLOW_HIT_MARKERS）。
 * 成对清理：network-traffic-cleanup.route.ts（删本路线规则）。
 */
import { expect, type Page } from '@playwright/test';
import { test } from '../../../fixtures';
import { strategyTemplateAccessControlMocks } from '../../../data/strategy-template-access-control.mock';
import { SecurityAuditPage } from '../../../modules/_shared/pages/security-audit.page';
import { ensureLoggedIn } from '../../../modules/_shared/auth';
import {
    addNetworkTrafficRule,
    setNetworkTrafficRuleAlarm,
    setNetworkTrafficRuleEnabled,
} from '../../../modules/access-control/access-control.ops';
import { addTemplate, bindAppToTemplate, setTemplateEnabled } from '../../../modules/strategy-template/template.ops';
import { triggerAccessRateTest } from '../../../modules/traffic/traffic.ops';
import {
    PREPARED_APP_NAME,
    PREPARED_TEMPLATE_NAME,
} from '../../pre-test/pre-test-setup.route';

/** 本路线固定规则（延迟节流+告警；成对清理按此名定位） */
export const FLOW_TRAFFIC_RULE = {
    name: 'e2e_route_flow_traffic_rule',
    remark: '流量控制流量触发子路线规则（延迟节流）',
} as const;

const FLOW_TRAFFIC_TEMPLATE_DESC = 'AI安全网关自动化测试模板（测试前准备路线创建）';
/** 命中标记：限流类措施 + 风险等级（命中行含其一即认，时间窗由 sendTime 兜底） */
const FLOW_HIT_MARKERS = [
    ...strategyTemplateAccessControlMocks.rateLimitActions,
    '高风险',
    '中风险',
] as const;

export async function runNetworkTrafficTrafficRoute(page: Page) {
    await test.step('确认已登录', async () => {
        await ensureLoggedIn(page);
    });

    await test.step(`确保模板「${PREPARED_TEMPLATE_NAME}」存在、启用并绑定应用「${PREPARED_APP_NAME}」`, async () => {
        await addTemplate(page, PREPARED_TEMPLATE_NAME, FLOW_TRAFFIC_TEMPLATE_DESC);
        await bindAppToTemplate(page, PREPARED_TEMPLATE_NAME, PREPARED_APP_NAME);
        await setTemplateEnabled(page, PREPARED_TEMPLATE_NAME, true);
    });

    await test.step(`添加延迟节流规则「${FLOW_TRAFFIC_RULE.name}」+ 启用 + 告警开`, async () => {
        await addNetworkTrafficRule(page, PREPARED_TEMPLATE_NAME, FLOW_TRAFFIC_RULE);
        await setNetworkTrafficRuleEnabled(page, PREPARED_TEMPLATE_NAME, FLOW_TRAFFIC_RULE.name, true);
        await setNetworkTrafficRuleAlarm(page, PREPARED_TEMPLATE_NAME, FLOW_TRAFFIC_RULE.name, true);
    });

    let sendTime: Awaited<ReturnType<typeof triggerAccessRateTest>>['sendTime'];
    try {
        await test.step('经应用代理「访问速率测试」发突发流量（应触发延迟节流限流）', async () => {
            const result = await triggerAccessRateTest(page, PREPARED_APP_NAME);
            sendTime = result.sendTime;
            console.log(`[network-traffic] 速率测试结果：${result.resultText}`);
        });

        await test.step('安全审计「全部」tab 记录限流类日志（措施或风险等级命中）', async () => {
            const rowText = await new SecurityAuditPage(page).expectActionRecordInAllLogs(
                PREPARED_APP_NAME,
                sendTime!,
                FLOW_HIT_MARKERS
            );
            expect(
                FLOW_HIT_MARKERS.some((a) => rowText.includes(a)),
                `命中行应含限流类措施或风险等级：${rowText}`
            ).toBe(true);
            console.log(`[flow-traffic] 命中记录：${rowText}`);
        });
    } finally {
        // 测试完毕关闭规则（保留不删；模板为共享准备模板，不关）
        await test.step(`关闭规则「${FLOW_TRAFFIC_RULE.name}」（保留）`, async () => {
            await setNetworkTrafficRuleEnabled(page, PREPARED_TEMPLATE_NAME, FLOW_TRAFFIC_RULE.name, false);
        });
    }
}
