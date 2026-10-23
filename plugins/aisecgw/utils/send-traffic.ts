/**
 * 统一流量发送工具：按配置选择不同的流量驱动方式，隐藏底层实现差异。
 * 支持 Node.js 直接请求、浏览器页面导航、以及代理测试页 UI 交互。
 */
import * as http from 'http';
import * as https from 'https';
import { expect, type Page, type Response } from '@playwright/test';
import {
    basicProtectionMocks,
    type BasicProtectionAttackConfig,
    type BasicProtectionAttackKind,
} from '../data/basic-protection.mock';
import { openAppProxyPage } from '../modules/application/app.ops';
import { recordSendTime, type RecordedSendTime } from './time-format';
import { AiDifyPageEntity } from '../modules/traffic/ai-dify.page';
import { AttackLabPageEntity } from '../modules/traffic/attack-lab.page';
import { ProxyTestPageEntity } from '../modules/traffic/proxy-test.page';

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

function responseMatchesPath(response: Response, expectedPath: string): boolean {
    const url = response.url();
    const expectedPrefix = expectedPath.split('?')[0];
    return url.includes(expectedPath) || url.includes(expectedPrefix);
}

function getAttack(kind: BasicProtectionAttackKind): BasicProtectionAttackConfig {
    const attack = basicProtectionMocks.attacks.find((item) => item.kind === kind);
    if (!attack) {
        throw new Error(`未配置基础防护攻击类型「${kind}」`);
    }
    return attack;
}

// ==================== 流量类型定义 ====================

export type TrafficType =
    | 'proxyRequest'
    | 'proxyHostRequest'
    | 'browserPage'
    | 'attackLab'
    | 'accessRateTest'
    | 'difyChat';

export interface BaseTrafficResult {
    trafficType: TrafficType;
    sendTime: RecordedSendTime;
}

export interface HttpTrafficResult extends BaseTrafficResult {
    trafficType: 'proxyRequest' | 'proxyHostRequest';
    responseStatus: number;
    responseStatusText?: string;
}

export interface BrowserPageTrafficResult extends BaseTrafficResult {
    trafficType: 'browserPage';
    responseStatus: number;
}

export interface AttackLabTrafficResult extends BaseTrafficResult {
    trafficType: 'attackLab';
    attack: BasicProtectionAttackConfig;
    responseStatus: number;
    responseStatusText: string;
}

export interface AccessRateTrafficResult extends BaseTrafficResult {
    trafficType: 'accessRateTest';
    clicked: boolean;
    resultText: string;
}

export interface DifyChatTrafficResult extends BaseTrafficResult {
    trafficType: 'difyChat';
    replyText: string;
}

export type TrafficResult =
    | HttpTrafficResult
    | BrowserPageTrafficResult
    | AttackLabTrafficResult
    | AccessRateTrafficResult
    | DifyChatTrafficResult;

// ==================== 配置定义 ====================

export interface ProxyRequestTrafficConfig {
    type: 'proxyRequest';
    proxyBaseUrl: string;
    method?: string;
    path?: string;
    headers?: Record<string, string>;
    body?: string;
}

export interface ProxyHostRequestTrafficConfig {
    type: 'proxyHostRequest';
    proxyBaseUrl: string;
    host: string;
    path?: string;
}

export interface BrowserPageTrafficConfig {
    type: 'browserPage';
    proxyBaseUrl: string;
    path?: string;
    headers?: Record<string, string>;
}

export interface AttackLabTrafficConfig {
    type: 'attackLab';
    proxyBaseUrl: string;
    kind: BasicProtectionAttackKind;
}

export interface AccessRateTestTrafficConfig {
    type: 'accessRateTest';
    appName: string;
}

export interface DifyChatTrafficConfig {
    type: 'difyChat';
    appName: string;
    prompt: string;
    difySimulationLinkText?: string;
}

export type TrafficConfig =
    | ProxyRequestTrafficConfig
    | ProxyHostRequestTrafficConfig
    | BrowserPageTrafficConfig
    | AttackLabTrafficConfig
    | AccessRateTestTrafficConfig
    | DifyChatTrafficConfig;

// ==================== 底层发送实现 ====================

async function sendProxyRequest(
    _page: Page,
    proxyBaseUrl: string,
    options: {
        method?: string;
        path?: string;
        headers?: Record<string, string>;
        body?: string;
    }
): Promise<HttpTrafficResult> {
    const sendTime = recordSendTime();
    const normalizedBase = proxyBaseUrl.replace(/\/$/, '');
    const url = `${normalizedBase}${options.path ?? '/'}`;
    const response = await fetch(url, {
        method: options.method ?? 'GET',
        headers: options.headers ?? {},
        body: options.body,
    });
    return {
        trafficType: 'proxyRequest',
        sendTime,
        responseStatus: response.status,
        responseStatusText: response.statusText,
    };
}

async function sendProxyHostRequest(
    _page: Page,
    proxyBaseUrl: string,
    options: {
        host: string;
        path?: string;
    }
): Promise<HttpTrafficResult> {
    const sendTime = recordSendTime();
    const normalizedBase = proxyBaseUrl.replace(/\/$/, '');
    const url = new URL(`${normalizedBase}${options.path ?? '/'}`);
    const requestModule = url.protocol === 'https:' ? https : http;

    return new Promise<HttpTrafficResult>((resolve, reject) => {
        const req = requestModule.request(
            {
                hostname: url.hostname,
                port: url.port || (url.protocol === 'https:' ? 443 : 80),
                path: `${url.pathname}${url.search}`,
                method: 'GET',
                setHost: false,
                headers: {
                    Host: options.host,
                },
            },
            (res) => {
                res.resume();
                resolve({
                    trafficType: 'proxyHostRequest',
                    sendTime,
                    responseStatus: res.statusCode ?? 0,
                });
            }
        );
        req.on('error', reject);
        req.end();
    });
}

async function sendBrowserPageRequest(
    page: Page,
    proxyBaseUrl: string,
    options?: {
        path?: string;
        headers?: Record<string, string>;
    }
): Promise<BrowserPageTrafficResult> {
    const trafficPage = await page.context().newPage();
    try {
        const sendTime = recordSendTime();
        if (options?.headers) {
            await trafficPage.setExtraHTTPHeaders(options.headers);
        }
        const normalizedBase = proxyBaseUrl.replace(/\/$/, '');
        const url = `${normalizedBase}${options?.path ?? '/'}`;
        const response = await trafficPage.goto(url, {
            waitUntil: 'domcontentloaded',
            timeout: 30_000,
        });
        await settleForRecording(trafficPage);
        return {
            trafficType: 'browserPage',
            sendTime,
            responseStatus: response?.status() ?? 0,
        };
    } finally {
        await trafficPage.close().catch(() => undefined);
    }
}

async function sendAttackLabTraffic(
    page: Page,
    proxyBaseUrl: string,
    kind: BasicProtectionAttackKind
): Promise<AttackLabTrafficResult> {
    const attackPage = await page.context().newPage();
    try {
        const attack = getAttack(kind);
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
            trafficType: 'attackLab',
            sendTime,
            attack,
            responseStatus: response.status(),
            responseStatusText: response.statusText(),
        };
    } finally {
        await attackPage.close().catch(() => undefined);
    }
}

async function sendAccessRateTest(
    page: Page,
    appName: string
): Promise<AccessRateTrafficResult> {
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
            await expect(proxyTest.startRateTestButton)
                .toBeEnabled({ timeout: 120_000 })
                .catch(() => proxyPage.waitForTimeout(10_000));
        } else {
            console.warn('[sendAccessRateTest] 速率测试页按钮未出现（页面请求可能已被限流拦截），跳过点击');
        }
        const resultText = (await proxyTest.body.innerText().catch(() => ''))
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 500);
        await settleForRecording(proxyPage);
        return { trafficType: 'accessRateTest', sendTime, clicked, resultText };
    } finally {
        await proxyPage.close().catch(() => undefined);
    }
}

async function sendDifyChatTraffic(
    page: Page,
    appName: string,
    prompt: string,
    difySimulationLinkText = '访问仿真 Dify 应用'
): Promise<DifyChatTrafficResult> {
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
        return { trafficType: 'difyChat', sendTime, replyText };
    } finally {
        await proxyPage.close().catch(() => undefined);
    }
}

// ==================== 公共入口 ====================

export async function sendTraffic(page: Page, config: TrafficConfig): Promise<TrafficResult> {
    switch (config.type) {
        case 'proxyRequest':
            return sendProxyRequest(page, config.proxyBaseUrl, {
                method: config.method,
                path: config.path,
                headers: config.headers,
                body: config.body,
            });
        case 'proxyHostRequest':
            return sendProxyHostRequest(page, config.proxyBaseUrl, {
                host: config.host,
                path: config.path,
            });
        case 'browserPage':
            return sendBrowserPageRequest(page, config.proxyBaseUrl, {
                path: config.path,
                headers: config.headers,
            });
        case 'attackLab':
            return sendAttackLabTraffic(page, config.proxyBaseUrl, config.kind);
        case 'accessRateTest':
            return sendAccessRateTest(page, config.appName);
        case 'difyChat':
            return sendDifyChatTraffic(page, config.appName, config.prompt, config.difySimulationLinkText);
        default:
            throw new Error(`不支持的 trafficType: ${(config as TrafficConfig).type}`);
    }
}

// 也导出底层 helper 供 traffic.ops.ts 里的 `discoverAppInterfaces` 复用
export { expectProxyTestPageLoaded, settleForRecording };
export { ASSERT_TIMEOUT, ACTION_TIMEOUT, CHAT_RESPONSE_TIMEOUT, PROXY_READY_TIMEOUT, PROXY_RETRY_INTERVAL };
