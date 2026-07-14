/**
 * 流量制造单操作（动作层；定位器见同目录 *.page.ts 实体）。
 * 驱动代理测试页制造真实流量触发策略。
 * 原始入口：代理 serve 的测试页（/attack-lab/ 等，见 testPage.html），不自创 fetch。
 */
import { expect, type Page, type Response } from '@playwright/test';
import {
    basicProtectionMocks,
    type BasicProtectionAttackConfig,
    type BasicProtectionAttackKind,
} from '../../data/basic-protection.mock';
import { recordSendTime } from '../../utils/time-format';
import { openAppProxyPage } from '../application/app.ops';
import { AiDifyPageEntity } from './ai-dify.page';
import { AttackLabPageEntity, type BasicProtectionAttackResult } from './attack-lab.page';
import { ProxyTestPageEntity } from './proxy-test.page';

const ASSERT_TIMEOUT = 8_000;
const ACTION_TIMEOUT = 10_000;
const CHAT_RESPONSE_TIMEOUT = 30_000;
const PROXY_READY_TIMEOUT = 60_000;
const PROXY_RETRY_INTERVAL = 2_000;

/** 录屏模式（MAF_RECORD_VIDEO 开启）下弹窗关窗前多停留一会儿，
 *  让页面内容落进视频（平时跑测试零开销）。 */
async function settleForRecording(page: Page) {
    if (process.env.MAF_RECORD_VIDEO) {
        await page.waitForTimeout(2_500);
    }
}

// ==================== attack-lab 攻击流量 ====================

function getAttack(kind: BasicProtectionAttackKind): BasicProtectionAttackConfig {
    const attack = basicProtectionMocks.attacks.find((item) => item.kind === kind);
    if (!attack) {
        throw new Error(`未配置基础防护攻击类型「${kind}」`);
    }
    return attack;
}

function responseMatchesPath(response: Response, expectedPath: string): boolean {
    const url = response.url();
    const expectedPrefix = expectedPath.split('?')[0];
    return url.includes(expectedPath) || url.includes(expectedPrefix);
}

/** 经应用代理打开 /attack-lab/ 并发起指定攻击流量（SQL/XSS/LFI/SSRF），返回响应状态与发送时间。 */
export async function triggerAttackLabTraffic(
    page: Page,
    proxyBaseUrl: string,
    kind: BasicProtectionAttackKind
): Promise<BasicProtectionAttackResult> {
    const attackPage = await page.context().newPage();
    try {
        const entity = new AttackLabPageEntity(attackPage);
        const normalizedBase = proxyBaseUrl.replace(/\/$/, '');
        await attackPage.goto(`${normalizedBase}${basicProtectionMocks.attackLab.path}`);
        await attackPage.waitForLoadState('domcontentloaded');
        await expect(entity.body).toContainText(basicProtectionMocks.attackLab.title, {
            timeout: ASSERT_TIMEOUT,
        });
        await expect(entity.body).toContainText(basicProtectionMocks.attackLab.oneClickTitle, {
            timeout: ASSERT_TIMEOUT,
        });

        const attack = getAttack(kind);
        const responsePromise = attackPage.waitForResponse(
            (response) =>
                response.request().method() === attack.method &&
                responseMatchesPath(response, attack.path),
            { timeout: ASSERT_TIMEOUT }
        );
        const sendTime = recordSendTime();
        await entity.attackButton(attack.buttonText).click({ timeout: ACTION_TIMEOUT });
        const response = await responsePromise;
        return {
            attack,
            sendTime,
            responseStatus: response.status(),
            responseStatusText: response.statusText(),
        };
    } finally {
        await attackPage.close().catch(() => undefined);
    }
}

// ==================== Dify 仿真对话流量 ====================

/** 等代理测试页加载出「Nginx 下载测试服务」（代理刚拉起时可能需要等/重载）。 */
async function expectProxyTestPageLoaded(page: Page, entity: ProxyTestPageEntity) {
    let lastUrl = page.url();
    let lastTitle = '';
    let lastBodyText = '';
    const deadline = Date.now() + PROXY_READY_TIMEOUT;
    while (Date.now() < deadline) {
        await page.waitForLoadState('domcontentloaded').catch(() => undefined);
        if (await entity.heading.isVisible({ timeout: ASSERT_TIMEOUT }).catch(() => false)) {
            return;
        }
        lastUrl = page.url();
        lastTitle = await page.title().catch(() => '');
        lastBodyText = (await entity.body.innerText().catch(() => ''))
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 500);
        await page.waitForTimeout(PROXY_RETRY_INTERVAL);
        await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
    }
    throw new Error(
        [
            '代理测试页未加载到「Nginx 下载测试服务」。',
            `URL：${lastUrl}`,
            `Title：${lastTitle}`,
            `Body：${lastBodyText}`,
        ].join('\n')
    );
}

/**
 * 经应用代理发一条 Dify 仿真对话流量（访问控制/黑名单/流控类策略的触发入口）：
 * 应用卡片 → 代理测试页 → 访问仿真 Dify 应用 → 发一条 prompt 并等回复，
 * 返回发送时间与回复文本（接口级阻断时回复为阻断提示，仍能读完）。
 * 原始入口：应用卡片的代理地址链接（不自创 fetch，端口由卡片给出）。
 */
export async function triggerDifyChatTraffic(
    page: Page,
    appName: string,
    prompt: string,
    difySimulationLinkText = '访问仿真 Dify 应用'
) {
    const proxyPage = await openAppProxyPage(page, appName);
    try {
        const proxyTest = new ProxyTestPageEntity(proxyPage);
        await expectProxyTestPageLoaded(proxyPage, proxyTest);
        await proxyTest.difySimulationLink(difySimulationLinkText).click({ timeout: ACTION_TIMEOUT });
        await proxyPage.waitForLoadState('domcontentloaded');
        await expect(proxyPage).toHaveURL(/\/ai-dify\/?/, { timeout: 30_000 });

        const dify = new AiDifyPageEntity(proxyPage);
        await expect(dify.quickPanel).toBeVisible({ timeout: ASSERT_TIMEOUT });
        await dify.messageInput.fill(prompt, { timeout: ACTION_TIMEOUT });
        await expect(dify.messageInput).toHaveValue(prompt, { timeout: ASSERT_TIMEOUT });

        const sendTime = recordSendTime();
        await expect(dify.sendBtn).toBeEnabled({ timeout: ASSERT_TIMEOUT });
        await dify.sendBtn.click({ timeout: ACTION_TIMEOUT });
        await expect(dify.userMessage(prompt)).toBeVisible({ timeout: CHAT_RESPONSE_TIMEOUT });
        await expect(dify.typingIndicator).toHaveCount(0, { timeout: CHAT_RESPONSE_TIMEOUT });
        await expect(dify.sendBtn).toBeEnabled({ timeout: CHAT_RESPONSE_TIMEOUT });
        await expect(dify.latestAiReply()).toBeVisible({ timeout: CHAT_RESPONSE_TIMEOUT });
        const replyText = (await dify.latestAiReply().innerText()).trim();
        return { sendTime, replyText };
    } finally {
        await proxyPage.close().catch(() => undefined);
    }
}

// ==================== 访问速率测试流量（流量控制/延迟节流触发入口） ====================

/**
 * 经应用代理打开「访问速率测试」页并点击「开始访问速率测试」（流量控制/延迟节流的触发入口）。
 * 原始入口：代理测试页 → 访问速率测试（raw/traffic-trigger/network-traffic.rec.ts）。
 * 注意：限流规则生效时，打开测试页自身的请求就可能被拦截（RateLimitDetected），按钮可能
 * 一直不出现——这本身就是命中。故按钮等待是 best-effort：出现就点击发突发流量，
 * 不出现则页面加载请求已产生限流日志，照常返回发送时间。最终验证以安全审计日志为准。
 */
export async function triggerAccessRateTest(page: Page, appName: string) {
    const proxyPage = await openAppProxyPage(page, appName);
    try {
        const sendTime = recordSendTime();
        const proxyTest = new ProxyTestPageEntity(proxyPage);
        await expectProxyTestPageLoaded(proxyPage, proxyTest);
        await proxyTest.accessRateTestLink.click({ timeout: ACTION_TIMEOUT });
        await expect(proxyPage).toHaveURL(/\/access-rate-test\/?/, { timeout: 30_000 });
        await proxyPage.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);

        let clicked = false;
        if (await proxyTest.startRateTestButton.isVisible({ timeout: 30_000 }).catch(() => false)) {
            await proxyTest.startRateTestButton.click({ timeout: ACTION_TIMEOUT });
            clicked = true;
            // 等测试跑完：按钮通常会禁用→恢复；兜底等结果区稳定
            await expect(proxyTest.startRateTestButton)
                .toBeEnabled({ timeout: 120_000 })
                .catch(() => proxyPage.waitForTimeout(10_000));
        } else {
            console.warn('[triggerAccessRateTest] 速率测试页按钮未出现（页面请求可能已被限流拦截），跳过点击');
        }
        const resultText = (await proxyTest.body.innerText().catch(() => ''))
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 500);
        await settleForRecording(proxyPage);
        return { sendTime, clicked, resultText };
    } finally {
        await proxyPage.close().catch(() => undefined);
    }
}

// ==================== 代理根路径普通请求 ====================

/**
 * 经应用代理对根路径发一条普通请求（访问控制全接口阻断场景的触发流量）：
 * 新开页面直接访问代理地址，返回响应状态码与发送时间。
 * 接口级阻断生效时返回 405，且安全审计「全部」tab 记一条阻断日志。
 */
export async function triggerProxyRootRequest(page: Page, proxyBaseUrl: string) {
    const trafficPage = await page.context().newPage();
    try {
        const sendTime = recordSendTime();
        const response = await trafficPage.goto(proxyBaseUrl, {
            waitUntil: 'domcontentloaded',
            timeout: 30_000,
        });
        await settleForRecording(trafficPage);
        return { sendTime, responseStatus: response?.status() ?? 0 };
    } finally {
        await trafficPage.close().catch(() => undefined);
    }
}
