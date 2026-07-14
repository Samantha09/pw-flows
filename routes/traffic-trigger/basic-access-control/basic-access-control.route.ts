/**
 * 流量触发子路线：基础访问控制（纯函数，可组合）。
 * 确认已登录 → 确保准备模板/应用绑定 → 添加规则（默认全接口阻断）+ 启用 + 告警开
 * → 经应用代理发一条普通请求（被 405 阻断）→ 安全审计「全部」tab 断言阻断记录
 * → finally 关闭规则（保留不删；全接口阻断不关会毒化后续经代理的路线）。
 * 53.199 实测：访问控制规则默认全接口阻断，GET / 即 405，日志记「风险告警/高风险/阻断」；
 * 被拦请求本身就是命中流量（规则生效时代理测试页也打不开，无需进 Dify 仿真）。
 * 成对清理：basic-access-control-cleanup.route.ts（删本路线规则）。
 */
import { expect, type Page } from '@playwright/test';
import { test } from '../../../fixtures';
import { SecurityAuditPage } from '../../../modules/_shared/pages/security-audit.page';
import { ensureLoggedIn } from '../../../modules/_shared/auth';
import {
    addBasicAccessControlRule,
    setBasicAccessControlRuleAlarm,
    setBasicAccessControlRuleEnabled,
} from '../../../modules/access-control/access-control.ops';
import { addTemplate, bindAppToTemplate } from '../../../modules/strategy-template/template.ops';
import { triggerProxyRootRequest } from '../../../modules/traffic/traffic.ops';
import {
    PREPARED_APP_NAME,
    PREPARED_PROXY_BASE_URL,
    PREPARED_TEMPLATE_NAME,
} from '../../pre-test/pre-test-setup.route';

/** 本路线固定规则（阻断+告警；成对清理按此名定位） */
export const AC_TRAFFIC_RULE = {
    name: 'e2e_route_ac_traffic_rule',
    remark: '基础访问控制流量触发子路线规则',
} as const;

const AC_TRAFFIC_TEMPLATE_DESC = 'AI安全网关自动化测试模板（测试前准备路线创建）';

export async function runBasicAccessControlTrafficRoute(page: Page) {
    await test.step('确认已登录', async () => {
        await ensureLoggedIn(page);
    });

    await test.step(`确保模板「${PREPARED_TEMPLATE_NAME}」存在并绑定应用「${PREPARED_APP_NAME}」`, async () => {
        await addTemplate(page, PREPARED_TEMPLATE_NAME, AC_TRAFFIC_TEMPLATE_DESC);
        await bindAppToTemplate(page, PREPARED_TEMPLATE_NAME, PREPARED_APP_NAME);
    });

    await test.step(`添加规则「${AC_TRAFFIC_RULE.name}」（默认全接口阻断）+ 启用 + 告警开`, async () => {
        await addBasicAccessControlRule(page, PREPARED_TEMPLATE_NAME, AC_TRAFFIC_RULE);
        await setBasicAccessControlRuleEnabled(page, PREPARED_TEMPLATE_NAME, AC_TRAFFIC_RULE.name, true);
        await setBasicAccessControlRuleAlarm(page, PREPARED_TEMPLATE_NAME, AC_TRAFFIC_RULE.name, true);
    });

    let sendTime: Awaited<ReturnType<typeof triggerProxyRootRequest>>['sendTime'];
    try {
        await test.step('经应用代理发普通请求（应被访问控制 405 阻断）', async () => {
            const result = await triggerProxyRootRequest(page, PREPARED_PROXY_BASE_URL);
            sendTime = result.sendTime;
            expect(result.responseStatus, '访问控制阻断规则生效后请求应返回 405').toBe(405);
        });

        await test.step('安全审计「全部」tab 记录阻断日志', async () => {
            const rowText = await new SecurityAuditPage(page).expectBlockedRecordInAllLogs(
                PREPARED_APP_NAME,
                sendTime!
            );
            console.log(`[ac-traffic] 命中记录：${rowText}`);
        });
    } finally {
        // 测试完毕关闭规则（保留不删）：全接口阻断规则不关会毒化后续所有经代理的路线
        await test.step(`关闭规则「${AC_TRAFFIC_RULE.name}」（保留）`, async () => {
            await setBasicAccessControlRuleEnabled(page, PREPARED_TEMPLATE_NAME, AC_TRAFFIC_RULE.name, false);
        });
    }
}
