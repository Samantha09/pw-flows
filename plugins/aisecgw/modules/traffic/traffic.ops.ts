/**
 * 流量制造单操作（动作层；定位器见同目录 *.page.ts 实体）。
 * 驱动代理测试页制造真实流量触发策略。
 * 原始入口：代理 serve 的测试页（/attack-lab/ 等，见 testPage.html），不自创 fetch。
 *
 * 注：具体的请求发送逻辑已迁移到 `./send-traffic.ts`。
 * 本文件保留旧版函数名作为薄包装，方便现有调用方逐步迁移，
 * 同时保留 `discoverAppInterfaces` 这类编排型操作。
 */
import * as fs from 'fs';
import * as path from 'path';
import type { Page } from '@playwright/test';
import { openAppProxyPage, openLLMApplicationDetailByName } from '../application/app.ops';
import { LLMApplicationDetailPage } from '../_shared/pages/llm-application-detail.page';
import { ProxyTestPageEntity } from './proxy-test.page';
import {
    sendTraffic,
    type TrafficConfig,
    type TrafficResult,
    type HttpTrafficResult,
    type BrowserPageTrafficResult,
    type AttackLabTrafficResult,
    type AccessRateTrafficResult,
    type DifyChatTrafficResult,
    expectProxyTestPageLoaded,
    settleForRecording,
    ASSERT_TIMEOUT,
    ACTION_TIMEOUT,
} from '../../utils/send-traffic';

export {
    sendTraffic,
    type TrafficConfig,
    type TrafficResult,
    type HttpTrafficResult,
    type BrowserPageTrafficResult,
    type AttackLabTrafficResult,
    type AccessRateTrafficResult,
    type DifyChatTrafficResult,
};

/** 经应用代理打开 /attack-lab/ 并发起指定攻击流量（SQL/XSS/LFI/SSRF），返回响应状态与发送时间。 */
export async function triggerAttackLabTraffic(
    page: Page,
    proxyBaseUrl: string,
    kind: import('../../data/basic-protection.mock').BasicProtectionAttackKind
) {
    return sendTraffic(page, {
        type: 'attackLab',
        proxyBaseUrl,
        kind,
    }) as Promise<AttackLabTrafficResult>;
}

/** 经应用代理发一条 Dify 仿真对话流量，返回发送时间与回复文本。 */
export async function triggerDifyChatTraffic(
    page: Page,
    appName: string,
    prompt: string,
    difySimulationLinkText = '访问仿真 Dify 应用'
) {
    return sendTraffic(page, {
        type: 'difyChat',
        appName,
        prompt,
        difySimulationLinkText,
    }) as Promise<DifyChatTrafficResult>;
}

/** 经应用代理「访问速率测试」页发突发流量，返回发送时间、是否点击按钮、页面结果摘要。 */
export async function triggerAccessRateTest(page: Page, appName: string) {
    return sendTraffic(page, {
        type: 'accessRateTest',
        appName,
    }) as Promise<AccessRateTrafficResult>;
}

/** 经应用代理对根路径发一条普通浏览器请求，返回响应状态码与发送时间。 */
export async function triggerProxyRootRequest(page: Page, proxyBaseUrl: string) {
    return sendTraffic(page, {
        type: 'browserPage',
        proxyBaseUrl,
    }) as Promise<BrowserPageTrafficResult>;
}

/** 经应用代理发送自定义 HTTP 请求（Node.js fetch），返回响应状态码与发送时间。 */
export async function triggerProxyRequest(
    page: Page,
    proxyBaseUrl: string,
    options: {
        method?: string;
        path?: string;
        headers?: Record<string, string>;
        body?: string;
    }
) {
    return sendTraffic(page, {
        type: 'proxyRequest',
        proxyBaseUrl,
        ...options,
    }) as Promise<HttpTrafficResult>;
}

/** 经应用代理发送可强制设置 Host 请求头的 HTTP 请求，返回响应状态码与发送时间。 */
export async function triggerProxyHostRequest(
    page: Page,
    proxyBaseUrl: string,
    options: {
        host: string;
        path?: string;
    }
) {
    return sendTraffic(page, {
        type: 'proxyHostRequest',
        proxyBaseUrl,
        ...options,
    }) as Promise<HttpTrafficResult>;
}

/**
 * 应用接口发现：先经应用代理点击若干入口产生流量，触发网关自动发现接口；
 * 再进入应用详情「接口」Tab 读取已发现接口列表，保存到 .agent-output/app-interfaces.json。
 */
/** 已发现接口产物路径：隐藏运行时目录（会话级产物，不进仓库）。 */
export function resolveAppInterfacesPath(root: string = process.cwd()): string {
    return path.join(root, '.agent-output', 'app-interfaces.json');
}

export async function discoverAppInterfaces(page: Page, appName: string) {
    // 1. 产生流量，触发网关自动发现
    const proxyPage = await openAppProxyPage(page, appName);
    try {
        const proxyTest = new ProxyTestPageEntity(proxyPage);
        await expectProxyTestPageLoaded(proxyPage, proxyTest);

        const difyLink = proxyTest.difySimulationLink('访问仿真 Dify 应用');
        if (await difyLink.isVisible({ timeout: ASSERT_TIMEOUT }).catch(() => false)) {
            await difyLink.click({ timeout: ACTION_TIMEOUT });
            await proxyPage.waitForLoadState('domcontentloaded').catch(() => undefined);
            await proxyPage.waitForTimeout(2_000);
        }

        await proxyPage.goto(proxyPage.url().replace(/\/ai-dify.*$/, '/'), {
            waitUntil: 'domcontentloaded',
            timeout: 30_000,
        }).catch(() => undefined);
        await expectProxyTestPageLoaded(proxyPage, proxyTest);
        if (await proxyTest.accessRateTestLink.isVisible({ timeout: ASSERT_TIMEOUT }).catch(() => false)) {
            await proxyTest.accessRateTestLink.click({ timeout: ACTION_TIMEOUT });
            await proxyPage.waitForLoadState('domcontentloaded').catch(() => undefined);
            await proxyPage.waitForTimeout(2_000);
        }

        await settleForRecording(proxyPage);
    } finally {
        await proxyPage.close().catch(() => undefined);
    }

    // 2. 进入应用详情「接口」Tab，读取已发现接口
    await openLLMApplicationDetailByName(page, appName);
    const detailPage = new LLMApplicationDetailPage(page);
    await detailPage.expectLoaded();
    const interfaces = await detailPage.readInterfaceList();

    // 3. 保存到隐藏运行时目录（.agent-output 已 gitignore）
    const configPath = resolveAppInterfacesPath();
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    const config = {
        _docs: {
            description: '应用自动发现的接口列表，由 pre-test 路线生成；测试用例可从中挑选真实接口',
            appName,
            generatedAt: new Date().toISOString(),
        },
        interfaces,
    };
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    console.log(`[discoverAppInterfaces] 已保存 ${interfaces.length} 个接口到 ${configPath}`);
}
