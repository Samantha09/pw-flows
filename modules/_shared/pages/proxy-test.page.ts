import type { Page } from '@playwright/test';

const E2E_ASSERT_TIMEOUT = 8_000;
const E2E_ACTION_TIMEOUT = 10_000;
const E2E_PROXY_READY_TIMEOUT = 60_000;
const E2E_PROXY_RETRY_INTERVAL = 2_000;

/**
 * 代理目标静态页（e2e/testPage.html，Nginx 下载测试服务）
 */
export class ProxyTestPage {
    constructor(private readonly page: Page) {}

    async expectLoaded() {
        const heading = this.page.getByRole('heading', { name: 'Nginx 下载测试服务' });
        let lastUrl = this.page.url();
        let lastTitle = '';
        let lastBodyText = '';

        const deadline = Date.now() + E2E_PROXY_READY_TIMEOUT;
        while (Date.now() < deadline) {
            await this.page.waitForLoadState('domcontentloaded').catch(() => undefined);
            if (await heading.isVisible({ timeout: E2E_ASSERT_TIMEOUT }).catch(() => false)) {
                return;
            }

            lastUrl = this.page.url();
            lastTitle = await this.page.title().catch(() => '');
            lastBodyText = (await this.page.locator('body').innerText().catch(() => ''))
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 500);

            await this.page.waitForTimeout(E2E_PROXY_RETRY_INTERVAL);
            await this.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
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

    /** 点击「访问仿真 Dify 应用」 */
    async openDifySimulation(linkText: string) {
        await this.page.getByRole('link', { name: linkText }).click({
            timeout: E2E_ACTION_TIMEOUT,
        });
        await this.page.waitForLoadState('domcontentloaded');
    }
}
