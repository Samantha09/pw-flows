/**
 * 流量触发工具函数：供访问控制、流量控制策略等路线验证规则生效。
 * 只负责「发流量 + 断言安全审计记录」，不建规则、不关规则。
 */
import { expect, type Page } from '@playwright/test';
import { SecurityAuditPage } from '../_shared/pages/security-audit.page';
import { sendTraffic, type AccessRateTrafficResult } from './traffic.ops';
import { strategyTemplateAccessControlMocks } from '../../data/strategy-template-access-control.mock';
import { recordSendTime, type RecordedSendTime } from '../../utils/time-format';

/** 命中标记：限流类措施 + 风险等级 */
const FLOW_HIT_MARKERS = [
    ...strategyTemplateAccessControlMocks.rateLimitActions,
    '高风险',
    '中风险',
] as const;

/** 经应用代理发普通浏览器请求，断言被 405 阻断，并校验安全审计「全部」tab 有阻断记录。
 * 首请求可能因代理缓存未命中规则，会在同一代理页面上 reload 一次后再断言。
 * 返回命中行文本，便于调用方日志输出。 */
export async function verifyBasicAccessControlBlock(
    page: Page,
    proxyBaseUrl: string,
    appName: string
): Promise<string> {
    const trafficPage = await page.context().newPage();
    try {
        const normalizedBase = proxyBaseUrl.replace(/\/$/, '');
        const url = `${normalizedBase}/`;

        let sendTime: RecordedSendTime;
        let response = await trafficPage.goto(url, {
            waitUntil: 'domcontentloaded',
            timeout: 30_000,
        });
        sendTime = recordSendTime();

        if ((response?.status() ?? 0) !== 405) {
            console.log(`[traffic-verify] 首请求状态 ${response?.status() ?? 0}，刷新代理页面再试一次`);
            response = await trafficPage.reload({ waitUntil: 'domcontentloaded' });
            sendTime = recordSendTime();
        }

        const status = response?.status() ?? 0;
        expect(status, '访问控制阻断规则生效后请求应返回 405').toBe(405);

        const rowText = await new SecurityAuditPage(page).expectBlockedRecordInAllLogs(appName, sendTime);
        return rowText;
    } finally {
        await trafficPage.close().catch(() => undefined);
    }
}

/** 经应用代理「访问速率测试」页发突发流量，断言触发限流，并校验安全审计「全部」tab 有限流类记录。
 *  返回命中行文本，便于调用方日志输出。 */
export async function verifyRateLimitBlock(page: Page, appName: string): Promise<string> {
    const result = (await sendTraffic(page, {
        type: 'accessRateTest',
        appName,
    })) as AccessRateTrafficResult;
    console.log(`[traffic-verify] 速率测试结果：${result.resultText}`);

    const rowText = await new SecurityAuditPage(page).expectActionRecordInAllLogs(
        appName,
        result.sendTime,
        FLOW_HIT_MARKERS
    );
    expect(
        FLOW_HIT_MARKERS.some((a) => rowText.includes(a)),
        `命中行应含限流类措施或风险等级：${rowText}`
    ).toBe(true);
    return rowText;
}

export { FLOW_HIT_MARKERS };
